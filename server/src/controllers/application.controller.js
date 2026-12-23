import fs from 'node:fs/promises'
import path from 'node:path'
import { Application } from '../models/Application.js'
import { Job, JOB_STATUSES } from '../models/Job.js'
import { USER_ROLES } from '../models/User.js'
import { ApiError } from '../utils/ApiError.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import {
  resolveSafeResumePath,
  safeUnlink,
  sanitizeDownloadFilename,
} from '../utils/fileSecurity.js'

export const applyToJob = asyncHandler(async (req, res) => {
  const uploadedFilePath = req.file?.path

  try {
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

    const application = await Application.create({
      job: job._id,
      applicant: req.user._id,
      name,
      email,
      phone,
      coverLetter,
      resume: {
        filename: req.file.filename,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
        path: uploadedFilePath,
      },
    })

    res.status(201).json({
      success: true,
      message: 'Application submitted successfully',
      data: { application },
    })
  } catch (error) {
    await safeUnlink(uploadedFilePath)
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
      .select('-resume.path -__v')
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
      .select('-resume.path -__v')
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

  const safePath = resolveSafeResumePath(application.resume?.filename)
  if (!safePath) {
    throw new ApiError(404, 'Resume file not found')
  }

  try {
    await fs.access(safePath)
  } catch {
    throw new ApiError(404, 'Resume file is unavailable on disk')
  }

  const ext = path.extname(application.resume.filename) || '.pdf'
  const downloadName = sanitizeDownloadFilename(application.resume.originalName, ext)

  res.setHeader('Content-Type', application.resume.mimeType || 'application/octet-stream')
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')

  res.sendFile(safePath)
})
