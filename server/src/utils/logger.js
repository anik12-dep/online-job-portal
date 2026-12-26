import { env } from '../config/env.js'

const LEVEL_PRIORITY = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
})

const SENSITIVE_KEY_PATTERN =
  /(password|confirmpassword|token|jwt|secret|cookie|authorization|set-cookie|mongo_uri|mongouri|redis_url|redisurl|accesskeyid|secretaccesskey|s3_access_key_id|s3_secret_access_key|dsn|uploadurl|presigned|resume|buffer|coverletter|email|phone)/i

const URI_CREDENTIALS_PATTERN = /((?:mongodb(?:\+srv)?|rediss?):\/\/)([^:@\s]*):([^@\s]+)@/gi

export function redactString(value) {
  if (typeof value !== 'string') return value
  return value.replace(URI_CREDENTIALS_PATTERN, '$1[REDACTED]:[REDACTED]@')
}

export function redactSensitiveData(value, seen = new WeakSet()) {
  if (value === null || value === undefined) {
    return value
  }

  if (typeof value === 'string') {
    return redactString(value)
  }

  if (typeof value !== 'object') {
    return value
  }

  if (Buffer.isBuffer(value)) {
    return '[REDACTED_BUFFER]'
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      ...(env.NODE_ENV !== 'production' && value.stack
        ? { stack: redactString(value.stack) }
        : {}),
    }
  }

  if (seen.has(value)) {
    return '[Circular]'
  }
  seen.add(value)

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, seen))
  }

  const output = {}
  for (const [key, nested] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      output[key] = '[REDACTED]'
    } else {
      output[key] = redactSensitiveData(nested, seen)
    }
  }

  return output
}

export function createLogger({ level = env.LOG_LEVEL, environment = env.NODE_ENV, writer } = {}) {
  const minPriority = LEVEL_PRIORITY[level] ?? LEVEL_PRIORITY.info
  const writeLine =
    writer ||
    ((logLevel, line) => {
      if (logLevel === 'error') {
        console.error(line)
      } else if (logLevel === 'warn') {
        console.warn(line)
      } else {
        console.log(line)
      }
    })

  const emit = (logLevel, message, meta = {}) => {
    if ((LEVEL_PRIORITY[logLevel] ?? LEVEL_PRIORITY.info) < minPriority) {
      return null
    }

    const sanitizedMeta = meta && typeof meta === 'object' ? redactSensitiveData(meta) : {}
    const entry = {
      timestamp: new Date().toISOString(),
      level: logLevel,
      environment,
      message: redactString(String(message)),
      ...sanitizedMeta,
    }

    writeLine(logLevel, JSON.stringify(entry))
    return entry
  }

  return Object.freeze({
    debug: (message, meta) => emit('debug', message, meta),
    info: (message, meta) => emit('info', message, meta),
    warn: (message, meta) => emit('warn', message, meta),
    error: (message, meta) => emit('error', message, meta),
  })
}

export const logger = createLogger()
