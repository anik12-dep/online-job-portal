import { env } from '../config/env.js'
import { ApiError } from '../utils/ApiError.js'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function extractOriginFromReferer(refererHeader) {
  if (typeof refererHeader !== 'string' || refererHeader.trim() === '') {
    return null
  }
  try {
    const parsed = new URL(refererHeader)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    return parsed.origin
  } catch {
    return null
  }
}

/**
 * Validates Origin, Referer, and Sec-Fetch-Site headers on state-changing requests.
 * Non-browser clients without Origin, Referer, and Sec-Fetch-Site are permitted;
 * browser requests (identified by Origin, Referer, or Sec-Fetch-Site) must match
 * ALLOWED_ORIGINS without conflicting or cross-site signals.
 */
export function csrfOriginCheck(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next()
  }

  const origin = req.headers.origin
  const referer = req.headers.referer
  const fetchSite = req.headers['sec-fetch-site']

  if (fetchSite === 'cross-site' && env.COOKIE_SAME_SITE !== 'none') {
    return next(new ApiError(403, 'CSRF protection blocked cross-site request'))
  }

  if (origin !== undefined) {
    if (origin === '' || origin === 'null' || !env.ALLOWED_ORIGINS.includes(origin)) {
      return next(new ApiError(403, 'CSRF protection blocked request from untrusted origin'))
    }
  }

  if (referer !== undefined) {
    const refererOrigin = extractOriginFromReferer(referer)
    if (!refererOrigin || !env.ALLOWED_ORIGINS.includes(refererOrigin)) {
      return next(new ApiError(403, 'CSRF protection blocked request from untrusted referer'))
    }
    if (origin !== undefined && refererOrigin !== origin) {
      return next(
        new ApiError(403, 'CSRF protection blocked request with conflicting Origin and Referer')
      )
    }
  }

  if (fetchSite !== undefined && origin === undefined && referer === undefined) {
    return next(
      new ApiError(403, 'CSRF protection blocked browser request missing origin signals')
    )
  }

  return next()
}
