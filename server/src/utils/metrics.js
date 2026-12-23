const state = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  status2xx: 0,
  status3xx: 0,
  status4xx: 0,
  status5xx: 0,
  slowRequests: 0,
  totalDurationMs: 0,
  maxDurationMs: 0,
}

export function recordRequestMetric({ statusCode, durationMs, isSlow = false }) {
  state.totalRequests += 1
  state.totalDurationMs += durationMs
  if (durationMs > state.maxDurationMs) {
    state.maxDurationMs = durationMs
  }
  if (isSlow) {
    state.slowRequests += 1
  }

  if (statusCode >= 500) {
    state.status5xx += 1
  } else if (statusCode >= 400) {
    state.status4xx += 1
  } else if (statusCode >= 300) {
    state.status3xx += 1
  } else if (statusCode >= 200) {
    state.status2xx += 1
  }
}

export function getMetricsSnapshot() {
  const avgResponseTimeMs =
    state.totalRequests > 0
      ? Number((state.totalDurationMs / state.totalRequests).toFixed(2))
      : 0

  const errorCount = state.status4xx + state.status5xx
  const errorRate =
    state.totalRequests > 0 ? Number((errorCount / state.totalRequests).toFixed(4)) : 0

  return {
    startedAt: state.startedAt,
    uptimeSeconds: Number(process.uptime().toFixed(2)),
    totalRequests: state.totalRequests,
    statusCounts: {
      '2xx': state.status2xx,
      '3xx': state.status3xx,
      '4xx': state.status4xx,
      '5xx': state.status5xx,
    },
    errorCount,
    errorRate,
    slowRequests: state.slowRequests,
    latencyMs: {
      avg: avgResponseTimeMs,
      max: Number(state.maxDurationMs.toFixed(2)),
    },
  }
}

export function resetMetrics() {
  state.startedAt = new Date().toISOString()
  state.totalRequests = 0
  state.status2xx = 0
  state.status3xx = 0
  state.status4xx = 0
  state.status5xx = 0
  state.slowRequests = 0
  state.totalDurationMs = 0
  state.maxDurationMs = 0
}
