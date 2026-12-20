import jwt from 'jsonwebtoken'
import { env } from '../config/env.js'
import { ApiError } from './ApiError.js'

const MS_PER_DAY = 24 * 60 * 60 * 1000

function getJwtSecret() {
  if (!env.JWT_SECRET) {
    throw new ApiError(500, 'Authentication is not configured on the server')
  }
  return env.JWT_SECRET
}

export function signAuthToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
    },
    getJwtSecret(),
    {
      expiresIn: env.JWT_EXPIRES_IN,
    }
  )
}

export function verifyAuthToken(token) {
  return jwt.verify(token, getJwtSecret())
}

export function getAuthCookieOptions() {
  const isProduction = env.NODE_ENV === 'production'
  const sameSite = env.COOKIE_SAME_SITE

  return {
    httpOnly: true,
    secure: isProduction || sameSite === 'none',
    sameSite,
    maxAge: env.JWT_COOKIE_MAX_AGE_DAYS * MS_PER_DAY,
    path: '/',
  }
}

export function getClearAuthCookieOptions() {
  const isProduction = env.NODE_ENV === 'production'
  const sameSite = env.COOKIE_SAME_SITE

  return {
    httpOnly: true,
    secure: isProduction || sameSite === 'none',
    sameSite,
    path: '/',
  }
}
