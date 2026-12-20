import { env } from '../config/env.js'

export function errorHandler(err, _req, res, _next) {
  let statusCode = err.statusCode || 500
  let message = err.message || 'Internal server error'
  let errors = Array.isArray(err.errors) ? err.errors : []

  if (err.name === 'ZodError') {
    statusCode = 400
    message = 'Validation failed'
    errors = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }))
  } else if (err.name === 'ValidationError') {
    statusCode = 400
    message = 'Database validation failed'
    errors = Object.values(err.errors).map((item) => ({
      field: item.path,
      message: item.message,
    }))
  } else if (err.name === 'CastError') {
    statusCode = 400
    message = `Invalid ${err.path}: ${err.value}`
  } else if (err.code === 11000) {
    statusCode = 409
    const duplicateField = Object.keys(err.keyPattern || {})[0] || 'field'
    message = `Duplicate value for ${duplicateField}`
  } else if (err.name === 'MulterError') {
    statusCode = 400
    message = err.message
  } else if (
    err.name === 'JsonWebTokenError' ||
    err.name === 'TokenExpiredError' ||
    err.name === 'NotBeforeError'
  ) {
    statusCode = 401
    message = 'Invalid or expired authentication token'
  }

  const response = {
    success: false,
    message,
    ...(errors.length > 0 && { errors }),
    ...(env.NODE_ENV === 'development' && { stack: err.stack }),
  }

  if (statusCode >= 500) {
    console.error('[error]', err)
  }

  res.status(statusCode).json(response)
}
