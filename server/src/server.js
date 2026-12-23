import app from './app.js'
import { env } from './config/env.js'
import { connectDB, disconnectDB } from './config/db.js'
import { ensureResumeUploadDir, RESUME_UPLOAD_ROOT } from './utils/fileSecurity.js'

let server

async function startServer() {
  if (env.NODE_ENV === 'production' && !env.RESUME_UPLOAD_DIR) {
    console.warn(
      `[storage] RESUME_UPLOAD_DIR is not set; using local directory (${RESUME_UPLOAD_ROOT}). Mount a persistent volume in production to avoid losing uploaded resumes on container restarts.`
    )
  }

  await ensureResumeUploadDir()
  await connectDB()

  server = app.listen(env.PORT, () => {
    console.log(`[server] Listening on port ${env.PORT} (${env.NODE_ENV})`)
  })
}

async function shutdown(signal) {
  console.log(`[server] Received ${signal}. Shutting down gracefully...`)
  if (server) {
    await new Promise((resolve) => server.close(resolve))
  }
  await disconnectDB()
  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

startServer().catch((err) => {
  console.error('[server] Fatal startup error:', err)
  process.exit(1)
})
