import { env } from './env.js'
import { ApiError } from '../utils/ApiError.js'

const allowedOrigins = env.CLIENT_URL.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

export const corsOptions = {
  origin(origin, callback) {
    // Allow requests without an Origin header (e.g. curl, Postman, server-to-server)
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true)
    }

    return callback(new ApiError(403, `CORS policy blocked origin: ${origin}`))
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}
