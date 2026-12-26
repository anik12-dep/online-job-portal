import { env } from '../config/env.js'
import { getDatabaseStatus, pingDatabase } from '../config/db.js'
import { getMetricsSnapshot } from '../utils/metrics.js'

export function getHealth(_req, res) {
  res.status(200).json({
    success: true,
    status: 'ok',
    message: 'Server is running',
    environment: env.NODE_ENV,
    uptime: Number(process.uptime().toFixed(2)),
    timestamp: new Date().toISOString(),
    database: getDatabaseStatus(),
  })
}

export function getLiveness(_req, res) {
  res.status(200).json({
    success: true,
    status: 'ok',
    message: 'Server is live',
    environment: env.NODE_ENV,
    uptime: Number(process.uptime().toFixed(2)),
    timestamp: new Date().toISOString(),
  })
}

export async function getReadiness(_req, res) {
  const dbCheck = await pingDatabase()

  if (!dbCheck.ok) {
    return res.status(503).json({
      success: false,
      status: 'not_ready',
      message: 'Service dependencies are not ready',
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      database: {
        status: dbCheck.status,
      },
    })
  }

  return res.status(200).json({
    success: true,
    status: 'ready',
    message: 'Server is ready',
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    database: {
      status: dbCheck.status,
    },
  })
}

export function getMetrics(_req, res) {
  res.status(200).json({
    success: true,
    data: {
      metrics: getMetricsSnapshot(),
    },
  })
}
