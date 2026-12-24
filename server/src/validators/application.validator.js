import mongoose from 'mongoose'
import { z } from 'zod'
import { APPLICATION_STATUSES } from '../models/Application.js'

const objectIdString = z
  .string()
  .refine((val) => mongoose.isValidObjectId(val), 'Invalid ID format')

export const applyJobParamSchema = z.object({
  jobId: objectIdString,
})

export const applicationIdParamSchema = z.object({
  id: objectIdString,
})

export const applyJobSchema = z
  .object({
    name: z
      .string({ required_error: 'Full name is required' })
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(100, 'Name cannot exceed 100 characters'),
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Please provide a valid email address'),
    phone: z
      .string({ required_error: 'Phone number is required' })
      .trim()
      .min(5, 'Phone number must be at least 5 characters')
      .max(30, 'Phone number cannot exceed 30 characters'),
    coverLetter: z
      .string({ required_error: 'Cover letter is required' })
      .trim()
      .min(10, 'Cover letter must be at least 10 characters')
      .max(5000, 'Cover letter cannot exceed 5000 characters'),
  })
  .strict()

export const applyJobWithSessionSchema = applyJobSchema
  .extend({
    uploadSessionId: z
      .string({ required_error: 'Upload session ID is required' })
      .trim()
      .regex(/^[a-f0-9]{64}$/i, 'Invalid upload session ID format'),
  })
  .strict()

export const updateApplicationStatusSchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES, {
      message: `Status must be one of: ${APPLICATION_STATUSES.join(', ')}`,
    }),
  })
  .strict()

export const paginationQuerySchema = z
  .object({
    page: z.coerce
      .number()
      .int()
      .min(1, 'Page must be at least 1')
      .max(1000, 'Page cannot exceed 1000')
      .default(1),
    limit: z.coerce
      .number()
      .int()
      .min(1, 'Limit must be at least 1')
      .max(50, 'Limit cannot exceed 50')
      .default(10),
    status: z.enum(APPLICATION_STATUSES).optional(),
  })
  .strict()

export const downloadResumeQuerySchema = z
  .object({
    mode: z.enum(['stream', 'signed-url']).default('stream'),
  })
  .strict()
