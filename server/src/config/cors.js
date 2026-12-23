import { env } from './env.js'
import { ApiError } from '../utils/ApiError.js'

export function getAllowedOrigins() {
  return env.ALLOWED_ORIGINS
}

export const corsOptions = {
  origin(origin, callback) {
    // Allow requests without an Origin header (e.g. curl, health checks, server-to-server)
    if (origin === undefined) {
      return callback(null, true)
    }

    if (origin === '' || origin === 'null' || !env.ALLOWED_ORIGINS.includes(origin)) {
      return callback(new ApiError(403, `CORS policy blocked origin: ${origin}`))
    }

    return callback(null, true)
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}
