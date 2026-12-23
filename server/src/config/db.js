import mongoose from 'mongoose'
import { env } from './env.js'

const READY_STATE_MAP = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
}

let listenersRegistered = false

function registerConnectionListeners() {
  if (listenersRegistered) {
    return
  }

  mongoose.connection.on('error', (err) => {
    console.error('[db] MongoDB connection error:', err.message)
  })

  mongoose.connection.on('disconnected', () => {
    console.warn('[db] MongoDB disconnected.')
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
    console.warn('[db] MONGO_URI is not configured. Skipping MongoDB connection.')
    return null
  }

  registerConnectionListeners()

  try {
    const conn = await mongoose.connect(env.MONGO_URI, getConnectionOptions())
    console.log(`[db] MongoDB connected: ${conn.connection.host}/${conn.connection.name}`)
    return conn
  } catch (error) {
    console.error('[db] Failed to connect to MongoDB:', error.message)
    if (env.NODE_ENV === 'production') {
      throw error
    }
    return null
  }
}

export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect()
  }
}
