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
    const duplicateFields = Object.keys(err.keyPattern || {})
    message =
      duplicateFields.includes('job') && duplicateFields.includes('applicant')
        ? 'You have already applied for this job'
        : `Duplicate value for ${duplicateFields[0] || 'field'}`
  } else if (err.name === 'MulterError') {
    statusCode = 400
    if (err.code === 'LIMIT_FILE_SIZE') {
      message = 'Resume file size cannot exceed 5 MB'
    } else if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      message = 'Only one resume file may be uploaded under the "resume" field'
    } else {
      message = err.message
    }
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
