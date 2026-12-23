import crypto from 'node:crypto'
import path from 'node:path'
import multer from 'multer'
import { ApiError } from '../utils/ApiError.js'
import {
  ALLOWED_RESUME_TYPES,
  MAX_RESUME_SIZE_BYTES,
  verifyResumeBufferSignature,
} from '../utils/fileSecurity.js'

const storage = multer.memoryStorage()

function resumeFileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase()
  const rule = ALLOWED_RESUME_TYPES[ext]

  if (!rule || !rule.mimeTypes.includes(file.mimetype)) {
    return cb(new ApiError(400, 'Only PDF, DOC, and DOCX resume files are allowed'))
  }

  return cb(null, true)
}

export const uploadResume = multer({
  storage,
  fileFilter: resumeFileFilter,
  limits: {
    fileSize: MAX_RESUME_SIZE_BYTES,
    files: 1,
  },
}).single('resume')

export function validateUploadedResume(req, _res, next) {
  if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
    return next(new ApiError(400, 'Resume file is required'))
  }

  const ext = path.extname(req.file.originalname || '').toLowerCase()

  try {
    const isAuthentic = verifyResumeBufferSignature(req.file.buffer, ext)
    if (!isAuthentic) {
      return next(
        new ApiError(400, 'Uploaded resume failed file signature or document structure validation')
      )
    }

    req.file.generatedFilename = `${crypto.randomUUID()}${ext}`
    return next()
  } catch (error) {
    return next(error)
  }
}
