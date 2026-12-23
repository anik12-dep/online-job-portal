import { env } from '../config/env.js'
import { logger } from '../utils/logger.js'

export function errorHandler(err, req, res, _next) {
  let statusCode = err.statusCode || 500
  let message = err.message || 'Internal server error'
  let errors = Array.isArray(err.errors) ? err.errors : []
  let isOperational = Boolean(err.isOperational)

  if (err.name === 'ZodError') {
    statusCode = 400
    message = 'Validation failed'
    isOperational = true
    errors = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }))
  } else if (err.name === 'ValidationError') {
    statusCode = 400
    message = 'Database validation failed'
    isOperational = true
    errors = Object.values(err.errors).map((item) => ({
      field: item.path,
      message: item.message,
    }))
  } else if (err.name === 'CastError') {
    statusCode = 400
    message = `Invalid ${err.path}: ${err.value}`
    isOperational = true
  } else if (err.code === 11000) {
    statusCode = 409
    isOperational = true
    const duplicateFields = Object.keys(err.keyPattern || {})
    message =
      duplicateFields.includes('job') && duplicateFields.includes('applicant')
        ? 'You have already applied for this job'
        : `Duplicate value for ${duplicateFields[0] || 'field'}`
  } else if (err.name === 'MulterError') {
    statusCode = 400
    isOperational = true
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
    isOperational = true
  }

  const publicMessage =
    env.NODE_ENV === 'production' && statusCode >= 500 && !isOperational
      ? 'Internal server error'
      : message

  const requestId = req.id || null

  if (!res.locals.__errorLogged && (statusCode >= 500 || !isOperational)) {
    res.locals.__errorLogged = true
    logger.error('Unhandled request error', {
      requestId,
      method: req.method,
      route: (req.originalUrl || req.url || '/').split('?')[0],
      statusCode,
      errorName: err.name || 'Error',
      errorMessage: err.message,
      ...(err.stack ? { stack: err.stack } : {}),
    })
  }

  const response = {
    success: false,
    message: publicMessage,
    ...(requestId && { requestId }),
    ...(errors.length > 0 && { errors }),
    ...(env.NODE_ENV === 'development' && { stack: err.stack }),
  }

  res.status(statusCode).json(response)
}
