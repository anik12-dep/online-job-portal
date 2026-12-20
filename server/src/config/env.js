import 'dotenv/config'
import { z } from 'zod'

const emptyToUndefined = (value) => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined
  }
  return value
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().trim().min(1).default('http://localhost:5173'),
  MONGO_URI: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  JWT_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  JWT_EXPIRES_IN: z.string().trim().min(1).default('7d'),
  JWT_COOKIE_NAME: z.string().trim().min(1).default('jobnest_token'),
  JWT_COOKIE_MAX_AGE_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors)
  process.exit(1)
}

export const env = Object.freeze(parsed.data)
