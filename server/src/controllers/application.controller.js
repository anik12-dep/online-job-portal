import path from 'node:path'
import { Readable } from 'node:stream'
import { Application } from '../models/Application.js'
import { Job, JOB_STATUSES } from '../models/Job.js'
import { USER_ROLES } from '../models/User.js'
import { storageService } from '../services/storage.service.js'
import { ApiError } from '../utils/ApiError.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import { sanitizeDownloadFilename } from '../utils/fileSecurity.js'

export const applyToJob = asyncHandler(async (req, res) => {
  const { jobId } = req.validatedParams
  const { name, email, phone, coverLetter } = req.body

  const job = await Job.findById(jobId).select('status').lean()
  if (!job) {
    throw new ApiError(404, 'Job not found')
  }

  if (job.status === JOB_STATUSES.CLOSED || job.status === JOB_STATUSES.ARCHIVED) {
    throw new ApiError(400, `Cannot apply to a ${job.status} job`)
  }

  const existingApplication = await Application.findOne({
    job: job._id,
    applicant: req.user._id,
  }).lean()

  if (existingApplication) {
    throw new ApiError(409, 'You have already applied for this job')
  }

  const storedFilename = req.file.generatedFilename || req.file.filename
  const storedLocation = await storageService.saveResume({
    buffer: req.file.buffer,
    filename: storedFilename,
    mimeType: req.file.mimetype,
  })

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
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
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
    await storageService.deleteResume(storedLocation)
    throw error
  }
})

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

export const downloadApplicationResume = asyncHandler(async (req, res) => {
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

  const resource = await storageService.getResumeDownload(application.resume)
  if (!resource) {
    throw new ApiError(404, 'Resume file is unavailable')
  }

  const ext = path.extname(application.resume.filename) || '.pdf'
  const downloadName = sanitizeDownloadFilename(application.resume.originalName, ext)

  res.setHeader('Content-Type', application.resume.mimeType || 'application/octet-stream')
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')

  if (resource.type === 'stream') {
    if (resource.contentLength) {
      res.setHeader('Content-Length', String(resource.contentLength))
    }
    const nodeStream =
      typeof resource.stream.pipe === 'function'
        ? resource.stream
        : Readable.fromWeb(resource.stream)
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
