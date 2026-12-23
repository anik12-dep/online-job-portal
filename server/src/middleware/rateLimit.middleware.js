import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { env } from '../config/env.js'

/**
 * Creates tiered API rate limiters.
 * Note: For multi-instance horizontal scaling, supply a shared Redis store
 * (e.g., `rate-limit-redis` backed by `env.REDIS_URL`) via `store`.
 */
export function createRateLimiters(overrides = {}) {
  const windowMs = overrides.windowMs ?? env.RATE_LIMIT_WINDOW_MS
  const store = overrides.store

  const buildHandler = (message) => (_req, res) => {
    res.status(429).json({
      success: false,
      message,
    })
  }

  const apiLimiter = rateLimit({
    windowMs,
    limit: overrides.apiMax ?? env.RATE_LIMIT_API_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    ...(store && { store }),
    skip: (req) =>
      req.method === 'GET' &&
      (req.path === '/health' ||
        req.path === '/health/live' ||
        req.path === '/health/ready'),
    handler: buildHandler('Too many API requests, please try again later.'),
  })

  const authLimiter = rateLimit({
    windowMs,
    limit: overrides.authMax ?? env.RATE_LIMIT_AUTH_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    ...(store && { store }),
    handler: buildHandler(
      'Too many authentication attempts from this IP, please try again later.'
    ),
  })

  const uploadLimiter = rateLimit({
    windowMs,
    limit: overrides.uploadMax ?? env.RATE_LIMIT_UPLOAD_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    ...(store && { store }),
    keyGenerator: (req) => req.user?._id?.toString() || ipKeyGenerator(req.ip || ''),
    handler: buildHandler(
      'Too many resume upload attempts, please try again later.'
    ),
  })

  return {
    apiLimiter,
    authLimiter,
    uploadLimiter,
  }
}

export const { apiLimiter, authLimiter, uploadLimiter } = createRateLimiters()
