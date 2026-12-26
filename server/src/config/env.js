import 'dotenv/config'
import { z } from 'zod'

const WEAK_JWT_SECRETS = new Set([
  'secret',
  'changeme',
  'jwt_secret',
  'your_jwt_secret',
  'replace_with_a_long_random_secret_key',
  'replace_with_a_strong_secret_at_least_32_characters',
])

const ALLOWED_TRUST_PROXY_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal'])

const emptyToUndefined = (value) => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined
  }
  return value
}

function parseTrustProxy(value) {
  if (value === undefined) {
    return false
  }

  const normalized = String(value).trim().toLowerCase()
  if (normalized === 'false' || normalized === '0') {
    return false
  }

  if (normalized === 'true') {
    throw new Error(
      'Invalid TRUST_PROXY: "true" trusts arbitrary forwarded headers; specify an explicit hop count (e.g. 1), "false", or a subnet keyword (loopback, linklocal, uniquelocal)'
    )
  }

  if (/^\d+$/.test(normalized)) {
    const hops = Number(normalized)
    if (hops >= 1 && hops <= 10) {
      return hops
    }
    throw new Error('Invalid TRUST_PROXY: hop count must be between 0 and 10')
  }

  if (ALLOWED_TRUST_PROXY_KEYWORDS.has(normalized)) {
    return normalized
  }

  throw new Error(
    `Invalid TRUST_PROXY value "${value}": use "false", hop count 1-10, or loopback/linklocal/uniquelocal`
  )
}

function parseUrl(value) {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().trim().min(1).default('http://localhost:5173'),
  MONGO_URI: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  MONGO_MAX_POOL_SIZE: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(200).optional()
  ),
  JWT_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  JWT_EXPIRES_IN: z.string().trim().min(1).default('7d'),
  JWT_COOKIE_NAME: z.string().trim().min(1).default('jobnest_token'),
  JWT_COOKIE_MAX_AGE_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  TRUST_PROXY: z.preprocess(emptyToUndefined, z.string().trim().optional()),
  RESUME_STORAGE_PROVIDER: z.preprocess(
    emptyToUndefined,
    z.enum(['local', 'gridfs', 's3']).optional()
  ),
  RESUME_UPLOAD_DIR: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  S3_BUCKET: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  S3_REGION: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  S3_ACCESS_KEY_ID: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  S3_SECRET_ACCESS_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  S3_ENDPOINT: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  S3_UPLOAD_URL_EXPIRES_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
  S3_DOWNLOAD_URL_EXPIRES_SECONDS: z.coerce.number().int().min(30).max(600).default(120),
  REDIS_URL: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(['debug', 'info', 'warn', 'error', 'silent']).optional()
  ),
  SLOW_REQUEST_THRESHOLD_MS: z.coerce.number().int().positive().default(1000),
  SENTRY_DSN: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  VERCEL: z.preprocess(emptyToUndefined, z.string().trim().optional()),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_API_MAX: z.coerce.number().int().positive().default(200),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(15),
  RATE_LIMIT_UPLOAD_MAX: z.coerce.number().int().positive().default(10),
})

export function validateEnv(rawEnv = process.env) {
  const parsed = baseEnvSchema.safeParse(rawEnv)

  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    throw new Error(`Invalid environment configuration: ${errors.join('; ')}`)
  }

  const data = parsed.data
  const origins = data.CLIENT_URL.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  const parsedOrigins = origins.map((origin) => ({
    raw: origin,
    url: origin === '*' ? null : parseUrl(origin),
  }))

  if (
    parsedOrigins.length === 0 ||
    parsedOrigins.some(
      ({ url }) => !url || (url.protocol !== 'http:' && url.protocol !== 'https:')
    )
  ) {
    throw new Error(
      'Invalid CLIENT_URL: every origin must be an explicit http:// or https:// URL (wildcards are disallowed)'
    )
  }

  const trustProxy = parseTrustProxy(data.TRUST_PROXY)
  const isProdOrVercel =
    data.NODE_ENV === 'production' || data.VERCEL === '1' || data.VERCEL === 'true'
  const storageProvider = data.RESUME_STORAGE_PROVIDER ?? (isProdOrVercel ? 'gridfs' : 'local')

  if (isProdOrVercel && storageProvider === 'local') {
    throw new Error(
      'Production configuration error: RESUME_STORAGE_PROVIDER="local" is not allowed in production or Vercel environments; use "gridfs" or "s3"'
    )
  }

  if (storageProvider === 's3') {
    const missingS3 = ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter(
      (key) => !data[key]
    )
    if (missingS3.length > 0) {
      throw new Error(
        `Invalid S3 storage configuration: missing required variables (${missingS3.join(', ')})`
      )
    }
    if (data.S3_ENDPOINT && !parseUrl(data.S3_ENDPOINT)) {
      throw new Error('Invalid S3_ENDPOINT: must be a valid URL')
    }
  }

  if (data.REDIS_URL) {
    const parsedRedis = parseUrl(data.REDIS_URL)
    if (
      !parsedRedis ||
      (parsedRedis.protocol !== 'redis:' && parsedRedis.protocol !== 'rediss:')
    ) {
      throw new Error('Invalid REDIS_URL: must use redis:// or rediss:// protocol')
    }
  }

  if (data.NODE_ENV === 'production') {
    if (!data.MONGO_URI) {
      throw new Error('Production configuration error: MONGO_URI is required in production')
    }
    if (!data.JWT_SECRET) {
      throw new Error('Production configuration error: JWT_SECRET is required in production')
    }
    if (data.JWT_SECRET.length < 32) {
      throw new Error(
        'Production configuration error: JWT_SECRET must be at least 32 characters long'
      )
    }
    if (WEAK_JWT_SECRETS.has(data.JWT_SECRET.toLowerCase())) {
      throw new Error(
        'Production configuration error: JWT_SECRET cannot use a placeholder or weak default value'
      )
    }
    if (data.TRUST_PROXY === undefined) {
      throw new Error(
        'Production configuration error: TRUST_PROXY must be explicitly set in production (e.g. false, 1, or loopback)'
      )
    }
    if (parsedOrigins.some(({ url }) => url.protocol !== 'https:')) {
      throw new Error(
        'Production configuration error: CLIENT_URL origins must use https:// in production'
      )
    }
  }

  const defaultLogLevel = data.NODE_ENV === 'test' ? 'silent' : 'info'

  return Object.freeze({
    ...data,
    RESUME_STORAGE_PROVIDER: storageProvider,
    IS_VERCEL: data.VERCEL === '1' || data.VERCEL === 'true',
    LOG_LEVEL: data.LOG_LEVEL ?? defaultLogLevel,
    MONGO_MAX_POOL_SIZE:
      data.MONGO_MAX_POOL_SIZE ?? (data.NODE_ENV === 'production' ? 20 : 10),
    TRUST_PROXY: trustProxy,
    ALLOWED_ORIGINS: Object.freeze(origins),
  })
}

let env
try {
  env = validateEnv(process.env)
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

export { env }
