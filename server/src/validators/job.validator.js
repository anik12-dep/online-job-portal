import mongoose from 'mongoose'
import { z } from 'zod'
import { JOB_STATUSES, JOB_TYPES } from '../models/Job.js'

const objectIdString = z
  .string()
  .refine((val) => mongoose.isValidObjectId(val), 'Invalid job ID format')

export const jobIdParamSchema = z.object({
  id: objectIdString,
})

export const createJobSchema = z
  .object({
    title: z
      .string({ required_error: 'Job title is required' })
      .trim()
      .min(2, 'Job title must be at least 2 characters')
      .max(120, 'Job title cannot exceed 120 characters'),
    company: z
      .string({ required_error: 'Company name is required' })
      .trim()
      .min(2, 'Company name must be at least 2 characters')
      .max(120, 'Company name cannot exceed 120 characters'),
    companyLogoKey: z.string().trim().toLowerCase().max(50).optional(),
    location: z
      .string({ required_error: 'Location is required' })
      .trim()
      .min(2, 'Location must be at least 2 characters')
      .max(120, 'Location cannot exceed 120 characters'),
    type: z.enum(JOB_TYPES, {
      message: `Job type must be one of: ${JOB_TYPES.join(', ')}`,
    }),
    salary: z
      .string({ required_error: 'Salary is required' })
      .trim()
      .min(1, 'Salary is required')
      .max(80, 'Salary cannot exceed 80 characters'),
    description: z
      .string({ required_error: 'Job description is required' })
      .trim()
      .min(10, 'Job description must be at least 10 characters')
      .max(5000, 'Job description cannot exceed 5000 characters'),
    requirements: z
      .array(z.string().trim().min(1).max(300))
      .max(30)
      .optional()
      .default([]),
    status: z
      .enum([JOB_STATUSES.OPEN, JOB_STATUSES.CLOSED])
      .optional()
      .default(JOB_STATUSES.OPEN),
    // Accepted in schema so controller can explicitly forbid non-admin control with 403
    featured: z.boolean().optional(),
  })
  .strict()

export const updateJobSchema = z
  .object({
    title: z.string().trim().min(2).max(120).optional(),
    company: z.string().trim().min(2).max(120).optional(),
    companyLogoKey: z.string().trim().toLowerCase().max(50).optional(),
    location: z.string().trim().min(2).max(120).optional(),
    type: z.enum(JOB_TYPES).optional(),
    salary: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().min(10).max(5000).optional(),
    requirements: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
    status: z.enum([JOB_STATUSES.OPEN, JOB_STATUSES.CLOSED]).optional(),
    featured: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update the job',
  })

export const listJobsQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    location: z.string().trim().max(100).optional(),
    type: z.enum(JOB_TYPES).optional(),
    featured: z
      .enum(['true', 'false'])
      .transform((val) => val === 'true')
      .optional(),
    status: z.enum([JOB_STATUSES.OPEN, JOB_STATUSES.CLOSED]).optional(),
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
  })
  .strict()

export const employerJobsQuerySchema = z
  .object({
    status: z.enum(Object.values(JOB_STATUSES)).optional(),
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
  })
  .strict()
