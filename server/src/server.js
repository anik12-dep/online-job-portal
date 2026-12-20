import app from './app.js'
import { env } from './config/env.js'
import { connectDB, disconnectDB } from './config/db.js'

let server

async function startServer() {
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
