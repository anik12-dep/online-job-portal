import crypto from 'node:crypto'
import { env } from '../config/env.js'
import { logger } from '../utils/logger.js'
import { recordRequestMetric } from '../utils/metrics.js'

const SAFE_REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{8,64}$/

function resolveRequestId(req) {
  const incoming = req.headers['x-request-id']
  if (typeof incoming === 'string' && SAFE_REQUEST_ID_PATTERN.test(incoming.trim())) {
    return incoming.trim()
  }
  return crypto.randomUUID()
}

export function requestLoggerMiddleware(req, res, next) {
  const requestId = resolveRequestId(req)
  req.id = requestId
  res.setHeader('X-Request-Id', requestId)

  const startNs = process.hrtime.bigint()

  res.on('finish', () => {
    const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2))
    const status = res.statusCode
    const isSlow = durationMs >= env.SLOW_REQUEST_THRESHOLD_MS

    recordRequestMetric({ statusCode: status, durationMs, isSlow })

    const route = (req.originalUrl || req.url || '/').split('?')[0]
    let level = 'info'
    if (status >= 500) {
      level = 'error'
    } else if (status >= 400 || isSlow) {
      level = 'warn'
    }

    logger[level]('HTTP request completed', {
      requestId,
      method: req.method,
      route,
      status,
      durationMs,
      slow: isSlow,
    })
  })

  next()
}
