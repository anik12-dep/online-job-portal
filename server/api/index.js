import app from '../src/app.js'
import { connectDB } from '../src/config/db.js'
import { logger } from '../src/utils/logger.js'

const LIVENESS_PATHS = new Set(['/api/health', '/api/health/live', '/api/health/ready'])

export default async function handler(req, res) {
  const pathOnly = (req.url || '/').split('?')[0]

  try {
    await connectDB()
  } catch (error) {
    logger.error('Serverless DB connection error', {
      route: pathOnly,
      errorMessage: error.message,
    })

    if (!LIVENESS_PATHS.has(pathOnly)) {
      res.statusCode = 503
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          success: false,
          message: 'Service temporarily unavailable',
        })
      )
      return
    }
  }

  return app(req, res)
}
