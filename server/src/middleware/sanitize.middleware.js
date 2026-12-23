import { ApiError } from '../utils/ApiError.js'
import { safeUnlink } from '../utils/fileSecurity.js'

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function isUnsafeKey(key) {
  return key.startsWith('$') || key.includes('.') || FORBIDDEN_KEYS.has(key)
}

function inspectValue(value) {
  if (typeof value === 'string') {
    if (value.includes('\0')) {
      throw new ApiError(400, 'Invalid null byte in request input')
    }
    return
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      inspectValue(value[i])
    }
    return
  }

  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      if (isUnsafeKey(key)) {
        throw new ApiError(400, `Disallowed input key: ${key}`)
      }
      inspectValue(nested)
    }
  }
}

/**
 * Express 5-safe sanitization middleware that rejects MongoDB operator keys (`$`),
 * dotted keys, prototype-pollution keys, and null bytes across body, query, and params
 * without mutating user input or read-only Express 5 getters.
 */
export async function sanitizeRequest(req, _res, next) {
  try {
    if (req.body && typeof req.body === 'object') {
      inspectValue(req.body)
    }
    if (req.query && typeof req.query === 'object') {
      inspectValue(req.query)
    }
    if (req.params && typeof req.params === 'object') {
      inspectValue(req.params)
    }
    next()
  } catch (error) {
    if (req.file?.path) {
      await safeUnlink(req.file.path)
    }
    next(error)
  }
}
