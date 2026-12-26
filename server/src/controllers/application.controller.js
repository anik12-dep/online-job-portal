import path from 'node:path'
import { Readable } from 'node:stream'
import { Application } from '../models/Application.js'
import { Job, JOB_STATUSES } from '../models/Job.js'
import { UploadSession } from '../models/UploadSession.js'
import { USER_ROLES } from '../models/User.js'
import { storageService } from '../services/storage.service.js'
import { ApiError } from '../utils/ApiError.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import { sanitizeDownloadFilename } from '../utils/fileSecurity.js'

export function createApplicationController(storage = storageService) {
  const cleanupRejectedPendingSession = async (uploadSessionId, applicantId, jobId) => {
    if (!uploadSessionId || storage.provider !== 's3') return
    const pendingSession = await UploadSession.findOneAndUpdate(
      {
        sessionId: uploadSessionId,
        applicant: applicantId,
        job: jobId,
        status: 'pending',
      },
      { $set: { status: 'failed', cleanedAt: new Date() } },
      { returnDocument: 'after' }
    ).catch(() => null)

    if (pendingSession?.objectKey && pendingSession.objectKey.startsWith('uploads-pending/')) {
      await storage.deleteResume({
        storageProvider: 's3',
        objectKey: pendingSession.objectKey,
      })
    }
  }

  const applyToJob = asyncHandler(async (req, res) => {
    const { jobId } = req.validatedParams
    const { name, email, phone, coverLetter, uploadSessionId } = req.body

    const job = await Job.findById(jobId).select('status').lean()
    if (!job) {
      throw new ApiError(404, 'Job not found')
    }

    if (job.status === JOB_STATUSES.CLOSED || job.status === JOB_STATUSES.ARCHIVED) {
      await cleanupRejectedPendingSession(uploadSessionId, req.user._id, job._id)
      throw new ApiError(400, `Cannot apply to a ${job.status} job`)
    }

    const existingApplication = await Application.findOne({
      job: job._id,
      applicant: req.user._id,
    }).lean()

    if (existingApplication) {
      await cleanupRejectedPendingSession(uploadSessionId, req.user._id, job._id)
      throw new ApiError(409, 'You have already applied for this job')
    }

    let storedFilename
    let originalName
    let mimeType
    let size
    let storedLocation
    let claimedSession = null

    if (req.file) {
      storedFilename = req.file.generatedFilename || req.file.filename
      originalName = req.file.originalname
      mimeType = req.file.mimetype
      size = req.file.size
      storedLocation = await storage.saveResume({
        buffer: req.file.buffer,
        filename: storedFilename,
        mimeType,
      })
    } else if (uploadSessionId) {
      const session = await UploadSession.findOne({ sessionId: uploadSessionId })
      if (!session) {
        throw new ApiError(404, 'Upload session not found')
      }

      if (!session.applicant.equals(req.user._id)) {
        throw new ApiError(403, 'You do not have permission to use this upload session')
      }

      if (!session.job.equals(job._id)) {
        throw new ApiError(400, 'Upload session does not match the target job')
      }

      if (session.status === 'consumed') {
        throw new ApiError(409, 'Upload session has already been used')
      }

      if (session.status === 'expired') {
        throw new ApiError(400, 'Upload session has expired. Please upload your resume again.')
      }

      if (session.status !== 'pending') {
        throw new ApiError(400, 'Upload session is no longer valid')
      }

      if (session.expiresAt <= new Date()) {
        await UploadSession.updateOne(
          { _id: session._id, status: 'pending' },
          { $set: { status: 'expired', cleanedAt: new Date() } }
        )
        await storage.deleteResume({
          storageProvider: 's3',
          objectKey: session.objectKey,
        })
        throw new ApiError(400, 'Upload session has expired. Please upload your resume again.')
      }

      claimedSession = await UploadSession.findOneAndUpdate(
        {
          _id: session._id,
          applicant: req.user._id,
          job: job._id,
          status: 'pending',
          expiresAt: { $gt: new Date() },
        },
        {
          $set: {
            status: 'consumed',
            consumedAt: new Date(),
          },
        },
        { returnDocument: 'after' }
      )

      if (!claimedSession) {
        throw new ApiError(409, 'Upload session has already been used or expired')
      }

      let verification
      try {
        verification = await storage.verifyUploadedObject({
          objectKey: claimedSession.objectKey,
          expectedSize: claimedSession.size,
          expectedMimeType: claimedSession.mimeType,
          extension: claimedSession.extension,
        })
      } catch {
        // Release claim on transient S3 outage so applicant can retry without re-uploading
        await UploadSession.updateOne(
          {
            _id: claimedSession._id,
            status: 'consumed',
            expiresAt: { $gt: new Date() },
          },
          { $set: { status: 'pending', consumedAt: null } }
        ).catch(() => {})
        throw new ApiError(
          503,
          'Resume verification service is temporarily unavailable. Please try submitting again.'
        )
      }

      if (!verification.valid) {
        await UploadSession.updateOne(
          { _id: claimedSession._id },
          { $set: { status: 'failed', cleanedAt: new Date() } }
        )
        throw new ApiError(verification.statusCode || 400, verification.message)
      }

      const finalObjectKey = claimedSession.objectKey.startsWith('uploads-pending/')
        ? `resumes/${claimedSession.filename}`
        : claimedSession.objectKey

      if (
        finalObjectKey !== claimedSession.objectKey &&
        typeof storage.promoteUploadedObject === 'function'
      ) {
        try {
          storedLocation = await storage.promoteUploadedObject({
            sourceKey: claimedSession.objectKey,
            destinationKey: finalObjectKey,
            mimeType: claimedSession.mimeType,
          })
        } catch {
          await UploadSession.updateOne(
            {
              _id: claimedSession._id,
              status: 'consumed',
              expiresAt: { $gt: new Date() },
            },
            { $set: { status: 'pending', consumedAt: null } }
          ).catch(() => {})
          throw new ApiError(
            503,
            'Resume storage service is temporarily unavailable. Please try submitting again.'
          )
        }
      } else {
        storedLocation = {
          storageProvider: 's3',
          objectKey: claimedSession.objectKey,
          path: null,
        }
      }

      storedFilename = claimedSession.filename
      originalName = claimedSession.originalName
      mimeType = claimedSession.mimeType
      size = claimedSession.size
    } else {
      throw new ApiError(400, 'Resume upload is required')
    }

    try {
      const application = await Application.create({
        job: job._id,
        applicant: req.user._id,
        name,
        email,
        phone,
        coverLetter,
        resume: {
          filename: storedFilename,
          originalName,
          mimeType,
          size,
          path: storedLocation.path,
          storageProvider: storedLocation.storageProvider,
          objectKey: storedLocation.objectKey,
        },
      })

      res.status(201).json({
        success: true,
        message: 'Application submitted successfully',
        data: { application },
      })
    } catch (error) {
      await storage.deleteResume(storedLocation)
      if (claimedSession) {
        await UploadSession.updateOne(
          { _id: claimedSession._id },
          { $set: { status: 'failed' } }
        ).catch(() => {})
      }
      throw error
    }
  })

  const downloadApplicationResume = asyncHandler(async (req, res) => {
    const { id } = req.validatedParams

    const application = await Application.findById(id).populate('job', 'employer')
    if (!application) {
      throw new ApiError(404, 'Application not found')
    }

    const isApplicantOwner = application.applicant.equals(req.user._id)
    const isEmployerOwner = Boolean(application.job && application.job.employer.equals(req.user._id))
    const isAdmin = req.user.role === USER_ROLES.ADMIN

    if (!isApplicantOwner && !isEmployerOwner && !isAdmin) {
      throw new ApiError(403, 'You do not have permission to download this resume')
    }

    const ext = path.extname(application.resume.filename) || '.pdf'
    const downloadName = sanitizeDownloadFilename(application.resume.originalName, ext)

    const mode =
      req.validatedQuery?.mode ||
      (req.query?.mode === 'signed-url' ? 'signed-url' : 'stream')

    if (mode === 'signed-url') {
      const targetProvider =
        application.resume?.storageProvider || (application.resume?.objectKey ? 's3' : 'local')
      if (targetProvider !== 's3') {
        throw new ApiError(400, 'Signed download URLs are only supported for object storage resumes')
      }
      const signed = await storage.createPresignedDownloadUrl({
        objectKey: application.resume.objectKey,
        downloadFilename: downloadName,
        mimeType: application.resume.mimeType,
      })
      if (!signed) {
        throw new ApiError(404, 'Resume file is unavailable')
      }
      res.setHeader('Cache-Control', 'no-store')
      return res.status(200).json({
        success: true,
        data: {
          downloadUrl: signed.downloadUrl,
          expiresIn: signed.expiresIn,
        },
      })
    }

    const resource = await storage.getResumeDownload(application.resume)
    if (!resource) {
      throw new ApiError(404, 'Resume file is unavailable')
    }

    res.setHeader('Content-Type', application.resume.mimeType || 'application/octet-stream')
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')

    if (resource.type === 'stream') {
      if (resource.contentLength) {
        res.setHeader('Content-Length', String(resource.contentLength))
      }
      let nodeStream
      if (typeof resource.stream.pipe === 'function') {
        nodeStream = resource.stream
      } else if (typeof resource.stream.getReader === 'function') {
        nodeStream = Readable.fromWeb(resource.stream)
      } else {
        nodeStream = Readable.from(resource.stream)
      }
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).json({ success: false, message: 'Failed to stream resume file' })
        } else {
          res.end()
        }
      })
      return nodeStream.pipe(res)
    }

    return res.sendFile(resource.filePath)
  })

  return { applyToJob, downloadApplicationResume }
}

const defaultApplicationController = createApplicationController()
export const { applyToJob, downloadApplicationResume } = defaultApplicationController

export const listMyApplications = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.validatedQuery
  const skip = (page - 1) * limit

  const filter = { applicant: req.user._id }
  if (status) {
    filter.status = status
  }

  const [applications, total] = await Promise.all([
    Application.find(filter)
      .select('-resume.path -resume.objectKey -__v')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('job', 'title company location type salary status')
      .lean(),
    Application.countDocuments(filter),
  ])

  const totalPages = Math.ceil(total / limit) || 1

  res.status(200).json({
    success: true,
    message: 'Applications fetched successfully',
    data: {
      applications,
      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    },
  })
})

export const listJobApplications = asyncHandler(async (req, res) => {
  const { jobId } = req.validatedParams
  const { page, limit, status } = req.validatedQuery

  const job = await Job.findById(jobId).select('employer').lean()
  if (!job) {
    throw new ApiError(404, 'Job not found')
  }

  const isOwner = String(job.employer) === String(req.user._id)
  const isAdmin = req.user.role === USER_ROLES.ADMIN
  if (!isOwner && !isAdmin) {
    throw new ApiError(403, 'You do not have permission to view applications for this job')
  }

  const filter = { job: job._id }
  if (status) {
    filter.status = status
  }

  const skip = (page - 1) * limit

  const [applications, total] = await Promise.all([
    Application.find(filter)
      .select('-resume.path -resume.objectKey -__v')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('applicant', 'name email profile')
      .lean(),
    Application.countDocuments(filter),
  ])

  const totalPages = Math.ceil(total / limit) || 1

  res.status(200).json({
    success: true,
    message: 'Job applications fetched successfully',
    data: {
      applications,
      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    },
  })
})

export const updateApplicationStatus = asyncHandler(async (req, res) => {
  const { id } = req.validatedParams
  const { status } = req.body

  const application = await Application.findById(id).populate('job', 'employer title')
  if (!application) {
    throw new ApiError(404, 'Application not found')
  }

  if (!application.job) {
    throw new ApiError(404, 'Associated job no longer exists')
  }

  const isJobOwner = application.job.employer.equals(req.user._id)
  const isAdmin = req.user.role === USER_ROLES.ADMIN
  if (!isJobOwner && !isAdmin) {
    throw new ApiError(403, 'You do not have permission to update this application status')
  }

  application.status = status
  await application.save()

  res.status(200).json({
    success: true,
    message: 'Application status updated successfully',
    data: { application },
  })
})
