import app from './app.js'
import { env } from './config/env.js'
import { connectDB, disconnectDB } from './config/db.js'
import { disconnectRedis } from './config/redis.js'
import { ensureResumeUploadDir, RESUME_UPLOAD_ROOT } from './utils/fileSecurity.js'
import { logger } from './utils/logger.js'

let server

async function startServer() {
  if (env.RESUME_STORAGE_PROVIDER === 'local') {
    if (env.NODE_ENV === 'production' && !env.RESUME_UPLOAD_DIR) {
      logger.warn('RESUME_UPLOAD_DIR is not set; using local directory', {
        uploadRoot: RESUME_UPLOAD_ROOT,
      })
    }
    await ensureResumeUploadDir()
  }

  await connectDB()

  server = app.listen(env.PORT, () => {
    logger.info('Server started', {
      port: env.PORT,
      storageProvider: env.RESUME_STORAGE_PROVIDER,
    })
  })
}

async function shutdown(signal, exitCode = 0) {
  logger.info('Shutdown signal received', { signal })
  if (server) {
    await new Promise((resolve) => server.close(resolve))
  }
  await disconnectDB()
  await disconnectRedis()
  process.exit(exitCode)
}

process.on('SIGINT', () => shutdown('SIGINT', 0))
process.on('SIGTERM', () => shutdown('SIGTERM', 0))

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', {
    error: reason instanceof Error ? reason : String(reason),
  })
  shutdown('unhandledRejection', 1)
})

process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { error })
  shutdown('uncaughtException', 1)
})

startServer().catch((err) => {
  logger.error('Fatal startup error', { error: err })
  process.exit(1)
})
