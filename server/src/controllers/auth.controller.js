import { env } from '../config/env.js'
import { User } from '../models/User.js'
import { ApiError } from '../utils/ApiError.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import {
  getAuthCookieOptions,
  getClearAuthCookieOptions,
  signAuthToken,
} from '../utils/jwt.js'

export const register = asyncHandler(async (req, res) => {
  const { name, email, password, role, profile } = req.body

  const existingUser = await User.findOne({ email }).lean()
  if (existingUser) {
    throw new ApiError(409, 'An account with this email already exists')
  }

  const user = await User.create({
    name,
    email,
    password,
    role,
    ...(profile && { profile }),
  })

  const token = signAuthToken(user)
  res.cookie(env.JWT_COOKIE_NAME, token, getAuthCookieOptions())

  res.status(201).json({
    success: true,
    message: 'User registered successfully',
    data: {
      user: user.toJSON(),
    },
  })
})

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body

  const user = await User.findOne({ email }).select('+password')
  if (!user) {
    throw new ApiError(401, 'Invalid email or password')
  }

  const isPasswordValid = await user.comparePassword(password)
  if (!isPasswordValid) {
    throw new ApiError(401, 'Invalid email or password')
  }

  const token = signAuthToken(user)
  res.cookie(env.JWT_COOKIE_NAME, token, getAuthCookieOptions())

  res.status(200).json({
    success: true,
    message: 'Login successful',
    data: {
      user: user.toJSON(),
    },
  })
})

export const getCurrentUser = asyncHandler(async (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Authenticated user retrieved successfully',
    data: {
      user: typeof req.user.toJSON === 'function' ? req.user.toJSON() : req.user,
    },
  })
})

export const logout = asyncHandler(async (_req, res) => {
  res.clearCookie(env.JWT_COOKIE_NAME, getClearAuthCookieOptions())

  res.status(200).json({
    success: true,
    message: 'Logged out successfully',
  })
})
