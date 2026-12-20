import { env } from '../config/env.js'
import { getDatabaseStatus } from '../config/db.js'

export function getHealth(_req, res) {
  res.status(200).json({
    success: true,
    message: 'Server is running',
    environment: env.NODE_ENV,
    uptime: Number(process.uptime().toFixed(2)),
    timestamp: new Date().toISOString(),
    database: getDatabaseStatus(),
  })
}
