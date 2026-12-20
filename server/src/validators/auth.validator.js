import { z } from 'zod'
import { USER_ROLES } from '../models/User.js'

const profileSchema = z
  .object({
    phone: z.string().trim().max(30).optional(),
    location: z.string().trim().max(120).optional(),
    bio: z.string().trim().max(500).optional(),
    skills: z.array(z.string().trim().min(1).max(50)).max(30).optional(),
    companyName: z.string().trim().max(120).optional(),
    companyWebsite: z
      .string()
      .trim()
      .url('Company website must be a valid URL')
      .or(z.literal(''))
      .optional(),
  })
  .strict()

export const registerSchema = z
  .object({
    name: z
      .string({ required_error: 'Name is required' })
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(100, 'Name cannot exceed 100 characters'),
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Please provide a valid email address'),
    password: z
      .string({ required_error: 'Password is required' })
      .min(6, 'Password must be at least 6 characters')
      .max(128, 'Password cannot exceed 128 characters'),
    confirmPassword: z.string().optional(),
    // Admin accounts cannot be created through public registration
    role: z
      .enum([USER_ROLES.JOB_SEEKER, USER_ROLES.EMPLOYER], {
        message: 'Role must be either job_seeker or employer',
      })
      .default(USER_ROLES.JOB_SEEKER),
    profile: profileSchema.optional(),
  })
  .strict()
  .refine(
    (data) => data.confirmPassword === undefined || data.password === data.confirmPassword,
    {
      message: 'Passwords do not match',
      path: ['confirmPassword'],
    }
  )

export const loginSchema = z
  .object({
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Please provide a valid email address'),
    password: z
      .string({ required_error: 'Password is required' })
      .min(1, 'Password is required'),
  })
  .strict()
