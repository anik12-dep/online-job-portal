import Redis from 'ioredis'
import { env } from './env.js'
import { logger, redactString } from '../utils/logger.js'

export const MAX_REDIS_OFFLINE_QUEUE = 50
export const REDIS_CONNECT_TIMEOUT_MS = 3000
export const REDIS_COMMAND_TIMEOUT_MS = 2500

let redisClient = null

export function createRedisClient(redisUrl = env.REDIS_URL) {
  if (!redisUrl) {
    return null
  }

  const client = new Redis(redisUrl, {
    lazyConnect: false,
    enableOfflineQueue: true,
    maxRetriesPerRequest: 1,
    connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
    commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
    retryStrategy(times) {
      return Math.min(times * 200, 2000)
    },
    ...(redisUrl.startsWith('rediss://') ? { tls: {} } : {}),
  })

  client.on('error', (error) => {
    logger.error('Redis client error', {
      errorMessage: redactString(error?.message || 'Redis error'),
    })
  })

  return client
}

export function isRedisClientOverloadedOrClosed(client, maxQueue = MAX_REDIS_OFFLINE_QUEUE) {
  if (!client) {
    return false
  }
  if (client.status === 'end') {
    return true
  }
  const queueLength = client.commandQueue?.length ?? 0
  return queueLength >= maxQueue
}

export function getRedisClient() {
  if (!env.REDIS_URL) {
    return null
  }
  if (!redisClient) {
    redisClient = createRedisClient(env.REDIS_URL)
  }
  return redisClient
}

export async function disconnectRedis() {
  if (!redisClient) return
  try {
    await redisClient.quit()
  } catch {
    redisClient.disconnect()
  } finally {
    redisClient = null
  }
}
