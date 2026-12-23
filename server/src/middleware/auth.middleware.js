import { env } from '../config/env.js'
import { User } from '../models/User.js'
import { ApiError } from '../utils/ApiError.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import { verifyAuthToken } from '../utils/jwt.js'

function extractToken(req) {
  const cookieToken = req.cookies?.[env.JWT_COOKIE_NAME]
  if (cookieToken) {
    return cookieToken
  }

  const authHeader = req.headers.authorization
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.slice(7).trim()
    if (bearerToken) {
      return bearerToken
    }
  }

  return null
}

export const authenticate = asyncHandler(async (req, _res, next) => {
  const token = extractToken(req)

  if (!token) {
    throw new ApiError(401, 'Authentication required')
  }

  let decoded
  try {
    decoded = verifyAuthToken(token)
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }
    throw new ApiError(401, 'Invalid or expired authentication token')
  }

  const user = await User.findById(decoded.sub)
    .select('name email role profile createdAt updatedAt')
    .lean()
  if (!user) {
    throw new ApiError(401, 'User account no longer exists')
  }

  req.user = user
  next()
})

export function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required'))
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, 'You do not have permission to perform this action'))
    }

    return next()
  }
}
