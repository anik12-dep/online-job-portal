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

export function createResumeUploadSession({ jobId, fileName, mimeType, size }) {
  return apiRequest('/api/uploads/resume-session', {
    method: 'POST',
    body: { jobId, fileName, mimeType, size },
  })
}

const FORBIDDEN_BROWSER_HEADERS = new Set(['host', 'content-length'])

export function uploadFileToPresignedUrl({
  uploadUrl,
  file,
  headers = {},
  onProgress,
}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', uploadUrl)

    Object.entries(headers).forEach(([key, value]) => {
      if (value && !FORBIDDEN_BROWSER_HEADERS.has(key.toLowerCase())) {
        xhr.setRequestHeader(key, value)
      }
    })

    if (xhr.upload && typeof onProgress === 'function') {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const percent = Math.min(100, Math.round((event.loaded / event.total) * 100))
          onProgress(percent)
        }
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100)
        resolve()
      } else {
        reject(new Error('Direct resume upload failed. Please try selecting your file again.'))
      }
    }

    xhr.onerror = () => {
      reject(new Error('Network error during resume upload. Please try again.'))
    }

    xhr.onabort = () => {
      reject(new Error('Resume upload was cancelled.'))
    }

    xhr.send(file)
  })
}

export function submitJobApplicationWithSession(jobId, payload) {
  return apiRequest(`/api/jobs/${encodeURIComponent(jobId)}/apply`, {
    method: 'POST',
    body: payload,
  })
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
