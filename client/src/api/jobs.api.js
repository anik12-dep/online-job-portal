import { apiRequest } from './client.js'

function buildQueryString(params = {}) {
  const searchParams = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      searchParams.set(key, String(value).trim())
    }
  })
  const query = searchParams.toString()
  return query ? `?${query}` : ''
}

export function fetchJobs(params = {}, options = {}) {
  return apiRequest(`/api/jobs${buildQueryString(params)}`, {
    method: 'GET',
    signal: options.signal,
    notifyUnauthorized: false,
  })
}

export function fetchJobById(id, options = {}) {
  return apiRequest(`/api/jobs/${encodeURIComponent(id)}`, {
    method: 'GET',
    signal: options.signal,
    notifyUnauthorized: false,
  })
}

export function fetchEmployerJobs(params = {}, options = {}) {
  return apiRequest(`/api/jobs/employer/me${buildQueryString(params)}`, {
    method: 'GET',
    signal: options.signal,
  })
}

export function createJob(payload) {
  return apiRequest('/api/jobs', {
    method: 'POST',
    body: payload,
  })
}

export function updateJob(id, payload) {
  return apiRequest(`/api/jobs/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  })
}

export function archiveJob(id) {
  return apiRequest(`/api/jobs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}
