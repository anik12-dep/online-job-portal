import path from 'node:path'
import mongoose from 'mongoose'
import { z } from 'zod'
import { ALLOWED_RESUME_TYPES, MAX_RESUME_SIZE_BYTES } from '../utils/fileSecurity.js'

const objectIdString = z
  .string({ required_error: 'Job ID is required' })
  .refine((val) => mongoose.isValidObjectId(val), 'Invalid job ID format')

export const createUploadSessionSchema = z
  .object({
    jobId: objectIdString,
    fileName: z
      .string({ required_error: 'File name is required' })
      .trim()
      .min(1, 'File name is required')
      .max(255, 'File name cannot exceed 255 characters'),
    mimeType: z
      .string({ required_error: 'MIME type is required' })
      .trim()
      .toLowerCase()
      .min(1, 'MIME type is required'),
    size: z.coerce
      .number({ required_error: 'File size is required' })
      .int('File size must be an integer')
      .positive('File size must be greater than 0')
      .max(MAX_RESUME_SIZE_BYTES, 'Resume file size cannot exceed 5 MB'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.fileName.includes('/') || data.fileName.includes('\\') || data.fileName.includes('..')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fileName'],
        message: 'Invalid file name',
      })
      return
    }

    const baseName = path.basename(data.fileName)
    const ext = path.extname(baseName).toLowerCase()
    const allowed = ALLOWED_RESUME_TYPES[ext]

    if (!allowed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fileName'],
        message: 'Only PDF, DOC, and DOCX resume files are allowed',
      })
      return
    }

    if (!allowed.mimeTypes.includes(data.mimeType)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mimeType'],
        message: `MIME type ${data.mimeType} does not match ${allowed.label} extension`,
      })
    }
  })
