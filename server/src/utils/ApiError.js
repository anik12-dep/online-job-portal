export class ApiError extends Error {
  /**
   * Operational HTTP error with status code and optional validation details.
   *
   * @param {number} statusCode
   * @param {string} message
   * @param {Array<unknown>} [errors=[]]
   */
  constructor(statusCode, message, errors = []) {
    super(message)
    this.name = 'ApiError'
    this.statusCode = statusCode
    this.errors = errors
    this.isOperational = true
    Error.captureStackTrace(this, this.constructor)
  }
}
