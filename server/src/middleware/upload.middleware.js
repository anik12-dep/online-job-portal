import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import multer from 'multer'
import { ApiError } from '../utils/ApiError.js'
import {
  ALLOWED_RESUME_TYPES,
  MAX_RESUME_SIZE_BYTES,
  RESUME_UPLOAD_ROOT,
  safeUnlink,
  verifyResumeFileSignature,
} from '../utils/fileSecurity.js'

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    fs.mkdir(RESUME_UPLOAD_ROOT, { recursive: true }, (err) => {
      if (err) {
        return cb(err)
      }
      return cb(null, RESUME_UPLOAD_ROOT)
    })
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase()
    const randomName = `${crypto.randomUUID()}${ext}`
    cb(null, randomName)
  },
})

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

export async function validateUploadedResume(req, _res, next) {
  if (!req.file) {
    return next(new ApiError(400, 'Resume file is required'))
  }

  const ext = path.extname(req.file.filename).toLowerCase()

  try {
    const isAuthentic = await verifyResumeFileSignature(req.file.path, ext)
    if (!isAuthentic) {
      await safeUnlink(req.file.path)
      return next(
        new ApiError(400, 'Uploaded resume failed file signature or document structure validation')
      )
    }

    return next()
  } catch (error) {
    await safeUnlink(req.file.path)
    return next(error)
  }
}
