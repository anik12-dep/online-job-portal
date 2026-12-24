import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { RedisStore } from 'rate-limit-redis'
import { env } from '../config/env.js'
import { getRedisClient, isRedisClientOverloadedOrClosed } from '../config/redis.js'
import { ApiError } from '../utils/ApiError.js'
import { logger, redactString } from '../utils/logger.js'

const RATE_LIMIT_NAMESPACES = Object.freeze({
  api: 'rl:api:',
  auth: 'rl:auth:',
  upload: 'rl:upload:',
})

export function createResilientStore({
  innerStore,
  failMode,
  limiterName,
  windowMs,
  redisClient = null,
}) {
  const handleFailure = (error) => {
    logger.error('Rate limit store increment error', {
      limiter: limiterName,
      failMode,
      errorMessage: redactString(error?.message || 'Store unavailable'),
    })

    if (failMode === 'open') {
      return {
        totalHits: 1,
        resetTime: new Date(Date.now() + windowMs),
      }
    }

    throw new ApiError(503, 'Service temporarily unavailable. Please try again shortly.')
  }

  return {
    localKeys: innerStore.localKeys ?? false,
    prefix: innerStore.prefix,

    async init(options) {
      if (typeof innerStore.init === 'function') {
        try {
          await innerStore.init(options)
        } catch (error) {
          logger.error('Rate limit store initialization failed', {
            limiter: limiterName,
            failMode,
            errorMessage: redactString(error?.message || 'Store init failed'),
          })
        }
      }
      if (innerStore.incrementScriptSha && typeof innerStore.incrementScriptSha.catch === 'function') {
        innerStore.incrementScriptSha.catch(() => {})
      }
      if (innerStore.getScriptSha && typeof innerStore.getScriptSha.catch === 'function') {
        innerStore.getScriptSha.catch(() => {})
      }
    },

    async increment(key) {
      if (isRedisClientOverloadedOrClosed(redisClient)) {
        return handleFailure(new Error('Redis offline command queue bound exceeded or client closed'))
      }

      try {
        return await innerStore.increment(key)
      } catch (error) {
        return handleFailure(error)
      }
    },

    async decrement(key) {
      try {
        await innerStore.decrement?.(key)
      } catch {
        // Ignore store errors on decrement
      }
    },

    async resetKey(key) {
      try {
        await innerStore.resetKey?.(key)
      } catch {
        // Ignore store errors on resetKey
      }
    },

    async get(key) {
      try {
        return await innerStore.get?.(key)
      } catch (error) {
        if (failMode === 'open') {
          return undefined
        }
        throw new ApiError(503, 'Service temporarily unavailable. Please try again shortly.')
      }
    },
  }
}

function buildStoreForLimiter({
  limiterName,
  failMode,
  windowMs,
  overrides,
  activeRedisClient,
}) {
  if (typeof overrides.storeFactory === 'function') {
    const rawStore = overrides.storeFactory(RATE_LIMIT_NAMESPACES[limiterName], limiterName)
    return rawStore
      ? createResilientStore({ innerStore: rawStore, failMode, limiterName, windowMs })
      : undefined
  }

  if (overrides.stores?.[limiterName]) {
    return createResilientStore({
      innerStore: overrides.stores[limiterName],
      failMode,
      limiterName,
      windowMs,
    })
  }

  if (overrides.store) {
    return overrides.store
  }

  if (activeRedisClient) {
    const rawStore = new RedisStore({
      prefix: RATE_LIMIT_NAMESPACES[limiterName],
      sendCommand: (...args) => activeRedisClient.call(...args),
    })
    return createResilientStore({
      innerStore: rawStore,
      failMode,
      limiterName,
      windowMs,
      redisClient: activeRedisClient,
    })
  }

  return undefined
}

/**
 * Creates tiered API rate limiters backed by Redis when REDIS_URL (or custom store/client)
 * is configured, falling back to process-local memory in single-instance dev/test setups.
 */
export function createRateLimiters(overrides = {}) {
  const windowMs = overrides.windowMs ?? env.RATE_LIMIT_WINDOW_MS
  const activeRedisClient =
    overrides.redisClient !== undefined ? overrides.redisClient : getRedisClient()
  const hasCustomStore =
    Boolean(overrides.store) ||
    Boolean(overrides.stores) ||
    typeof overrides.storeFactory === 'function'

  if ((env.NODE_ENV === 'production' || env.IS_VERCEL) && !activeRedisClient && !hasCustomStore) {
    throw new Error(
      'Distributed rate limiting requires REDIS_URL in production and Vercel environments'
    )
  }

  const apiStore = buildStoreForLimiter({
    limiterName: 'api',
    failMode: 'open',
    windowMs,
    overrides,
    activeRedisClient,
  })
  const authStore = buildStoreForLimiter({
    limiterName: 'auth',
    failMode: 'closed',
    windowMs,
    overrides,
    activeRedisClient,
  })
  const uploadStore = buildStoreForLimiter({
    limiterName: 'upload',
    failMode: 'closed',
    windowMs,
    overrides,
    activeRedisClient,
  })

  const mode =
    activeRedisClient ||
    typeof overrides.storeFactory === 'function' ||
    overrides.stores
      ? 'redis'
      : 'memory'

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
    ...(apiStore && { store: apiStore }),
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
    ...(authStore && { store: authStore }),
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
    ...(uploadStore && { store: uploadStore }),
    keyGenerator: (req) => req.user?._id?.toString() || ipKeyGenerator(req.ip || ''),
    handler: buildHandler(
      'Too many resume upload attempts, please try again later.'
    ),
  })

  return {
    mode,
    apiLimiter,
    authLimiter,
    uploadLimiter,
  }
}

const defaultLimiters = createRateLimiters()
export const { apiLimiter, authLimiter, uploadLimiter } = defaultLimiters

export function getRateLimiterMode() {
  return defaultLimiters.mode
}
