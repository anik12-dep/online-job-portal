import mongoose from 'mongoose'
import { env } from './env.js'
import { logger } from '../utils/logger.js'

const READY_STATE_MAP = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
}

let listenersRegistered = false
let connectionPromise = null

function registerConnectionListeners() {
  if (listenersRegistered) {
    return
  }

  mongoose.connection.on('error', (err) => {
    logger.error('MongoDB connection error', { errorMessage: err.message })
  })

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected')
  })

  listenersRegistered = true
}

export function getDatabaseStatus() {
  if (!env.MONGO_URI) {
    return {
      configured: false,
      status: 'not_configured',
    }
  }

  return {
    configured: true,
    status: READY_STATE_MAP[mongoose.connection.readyState] ?? 'unknown',
  }
}

export function getConnectionOptions() {
  return {
    maxPoolSize: env.MONGO_MAX_POOL_SIZE,
    minPoolSize: env.NODE_ENV === 'production' ? 2 : 0,
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 45000,
    maxIdleTimeMS: 60000,
    autoIndex: env.NODE_ENV !== 'production',
  }
}

export async function connectDB() {
  if (!env.MONGO_URI) {
    logger.warn('MONGO_URI is not configured; skipping MongoDB connection')
    return null
  }

  registerConnectionListeners()

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection
  }

  if (connectionPromise) {
    return connectionPromise
  }

  connectionPromise = mongoose
    .connect(env.MONGO_URI, getConnectionOptions())
    .then((conn) => {
      logger.info('MongoDB connected', {
        database: conn.connection.name,
      })
      return conn
    })
    .catch((error) => {
      logger.error('Failed to connect to MongoDB', {
        errorMessage: error.message,
      })
      if (env.NODE_ENV === 'production') {
        throw error
      }
      return null
    })
    .finally(() => {
      connectionPromise = null
    })

  return connectionPromise
}

export async function pingDatabase(timeoutMs = 2000) {
  if (!env.MONGO_URI) {
    return { ok: false, status: 'not_configured' }
  }

  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return { ok: false, status: READY_STATE_MAP[mongoose.connection.readyState] ?? 'disconnected' }
  }

  try {
    await Promise.race([
      mongoose.connection.db.admin().ping(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Database ping timed out')), timeoutMs)
      ),
    ])
    return { ok: true, status: 'connected' }
  } catch {
    return { ok: false, status: 'unreachable' }
  }
}

export async function disconnectDB() {
  connectionPromise = null
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect()
  }
}
