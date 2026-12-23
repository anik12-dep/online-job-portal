import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { env } from './config/env.js'
import { corsOptions } from './config/cors.js'
import apiRoutes from './routes/index.js'
import { requestLoggerMiddleware } from './middleware/requestLogger.middleware.js'
import { csrfOriginCheck } from './middleware/csrf.middleware.js'
import { apiLimiter } from './middleware/rateLimit.middleware.js'
import { sanitizeRequest } from './middleware/sanitize.middleware.js'
import { notFoundHandler } from './middleware/notFound.middleware.js'
import { errorHandler } from './middleware/error.middleware.js'

const app = express()

app.set('trust proxy', env.TRUST_PROXY)
app.use(requestLoggerMiddleware)

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", ...env.ALLOWED_ORIGINS],
        formAction: ["'self'"],
      },
    },
    hsts:
      env.NODE_ENV === 'production'
        ? {
            maxAge: 31536000,
            includeSubDomains: true,
          }
        : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginResourcePolicy: { policy: 'same-site' },
  })
)

app.use(cors(corsOptions))
app.use(cookieParser())
app.use(csrfOriginCheck)
app.use('/api', apiLimiter)
app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: true, limit: '1mb' }))
app.use(sanitizeRequest)

app.use('/api', apiRoutes)

app.use(notFoundHandler)
app.use(errorHandler)

export default app
