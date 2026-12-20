import { apiRequest, getApiUrl } from './client.js'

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

export function submitJobApplication(jobId, formData) {
  return apiRequest(`/api/jobs/${encodeURIComponent(jobId)}/apply`, {
    method: 'POST',
    body: formData,
  })
}

export function fetchMyApplications(params = {}, options = {}) {
  return apiRequest(`/api/applications/me${buildQueryString(params)}`, {
    method: 'GET',
    signal: options.signal,
  })
}

export function fetchJobApplications(jobId, params = {}, options = {}) {
  return apiRequest(
    `/api/jobs/${encodeURIComponent(jobId)}/applications${buildQueryString(params)}`,
    {
      method: 'GET',
      signal: options.signal,
    }
  )
}

export function updateApplicationStatus(applicationId, status) {
  return apiRequest(`/api/applications/${encodeURIComponent(applicationId)}/status`, {
    method: 'PATCH',
    body: { status },
  })
}

export function getResumeDownloadUrl(applicationId) {
  return getApiUrl(`/api/applications/${encodeURIComponent(applicationId)}/resume`)
}
