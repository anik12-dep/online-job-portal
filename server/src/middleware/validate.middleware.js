import { safeUnlink } from '../utils/fileSecurity.js'

export function validateBody(schema) {
  return async (req, _res, next) => {
    try {
      req.body = schema.parse(req.body ?? {})
      next()
    } catch (error) {
      if (req.file?.path) {
        await safeUnlink(req.file.path)
      }
      next(error)
    }
  }
}

export function validateQuery(schema) {
  return (req, _res, next) => {
    try {
      req.validatedQuery = schema.parse(req.query ?? {})
      next()
    } catch (error) {
      next(error)
    }
  }
}

export function validateParams(schema) {
  return (req, _res, next) => {
    try {
      req.validatedParams = schema.parse(req.params ?? {})
      next()
    } catch (error) {
      next(error)
    }
  }
}
