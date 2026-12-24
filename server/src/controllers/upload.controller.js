import crypto from 'node:crypto'
import path from 'node:path'
import { env } from '../config/env.js'
import { Application } from '../models/Application.js'
import { Job, JOB_STATUSES } from '../models/Job.js'
import { UploadSession } from '../models/UploadSession.js'
import { storageService } from '../services/storage.service.js'
import { ApiError } from '../utils/ApiError.js'
import { asyncHandler } from '../utils/asyncHandler.js'

export function createUploadController(storage = storageService, config = env) {
  const createResumeUploadSession = asyncHandler(async (req, res) => {
    const { jobId, fileName, mimeType, size } = req.body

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

    if (storage.provider !== 's3') {
      return res.status(200).json({
        success: true,
        data: {
          mode: 'direct_multipart',
          sessionId: null,
          uploadUrl: null,
          expiresIn: null,
        },
      })
    }

    const safeOriginalName = path.basename(fileName)
    const ext = path.extname(safeOriginalName).toLowerCase()
    const sessionId = crypto.randomBytes(32).toString('hex')
    const objectKey =
      typeof storage.generatePendingObjectKey === 'function'
        ? storage.generatePendingObjectKey(ext)
        : storage.generateObjectKey(ext)
    const storedFilename = path.basename(objectKey)
    const expiresIn = config.S3_UPLOAD_URL_EXPIRES_SECONDS || 300
    const expiresAt = new Date(Date.now() + expiresIn * 1000)

    const presigned = await storage.createPresignedUploadUrl({
      objectKey,
      mimeType,
      size,
      expiresIn,
    })

    await UploadSession.create({
      sessionId,
      applicant: req.user._id,
      job: job._id,
      objectKey,
      filename: storedFilename,
      originalName: safeOriginalName,
      mimeType,
      extension: ext,
      size,
      storageProvider: 's3',
      status: 'pending',
      expiresAt,
    })

    return res.status(201).json({
      success: true,
      data: {
        mode: 'presigned',
        sessionId,
        uploadUrl: presigned.uploadUrl,
        expiresIn: presigned.expiresIn,
        expiresAt: expiresAt.toISOString(),
        requiredHeaders: presigned.requiredHeaders,
      },
    })
  })

  return { createResumeUploadSession }
}

const defaultController = createUploadController()
export const { createResumeUploadSession } = defaultController
