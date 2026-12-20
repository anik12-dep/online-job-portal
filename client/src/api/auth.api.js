import { apiRequest } from './client.js'

export function registerUser(payload) {
  return apiRequest('/api/auth/register', {
    method: 'POST',
    body: payload,
    notifyUnauthorized: false,
  })
}

export function loginUser(payload) {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: payload,
    notifyUnauthorized: false,
  })
}

export function fetchCurrentUser() {
  return apiRequest('/api/auth/me', {
    method: 'GET',
    notifyUnauthorized: false,
  })
}

export function logoutUser() {
  return apiRequest('/api/auth/logout', {
    method: 'POST',
    notifyUnauthorized: false,
  })
}
