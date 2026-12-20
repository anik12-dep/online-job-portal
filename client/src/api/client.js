const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')

let onUnauthorizedCallback = null

export function setUnauthorizedHandler(handler) {
  onUnauthorizedCallback = typeof handler === 'function' ? handler : null
}

export function getApiUrl(path) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE_URL}${normalizedPath}`
}

export class ApiClientError extends Error {
  constructor(message, status = 500, errors = []) {
    super(message)
    this.name = 'ApiClientError'
    this.status = status
    this.errors = Array.isArray(errors) ? errors : []
  }
}

export async function apiRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers = {},
    notifyUnauthorized = true,
    signal,
  } = options

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  const requestHeaders = { ...headers }

  let requestBody = body
  if (body !== undefined && !isFormData && typeof body !== 'string') {
    requestHeaders['Content-Type'] = 'application/json'
    requestBody = JSON.stringify(body)
  }

  let response
  try {
    response = await fetch(getApiUrl(path), {
      method,
      headers: requestHeaders,
      body: requestBody,
      credentials: 'include',
      signal,
    })
  } catch (networkError) {
    if (networkError?.name === 'AbortError') {
      throw networkError
    }
    throw new ApiClientError(
      'Unable to connect to the server. Please check that the backend is running.',
      0
    )
  }

  const contentType = response.headers.get('content-type') || ''
  let payload

  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null)
  } else {
    const text = await response.text().catch(() => '')
    payload = text ? { message: text } : null
  }

  if (!response.ok) {
    if (response.status === 401 && notifyUnauthorized && onUnauthorizedCallback) {
      onUnauthorizedCallback()
    }

    const message =
      payload?.message ||
      (response.status === 401
        ? 'Your session has expired. Please log in again.'
        : 'Request failed. Please try again.')

    throw new ApiClientError(message, response.status, payload?.errors || [])
  }

  return payload
}
