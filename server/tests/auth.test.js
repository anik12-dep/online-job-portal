import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import express from 'express'

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex')
}

const { default: app } = await import('../src/app.js')
const { connectDB, disconnectDB } = await import('../src/config/db.js')
const { User, USER_ROLES } = await import('../src/models/User.js')
const { authenticate, authorize } = await import('../src/middleware/auth.middleware.js')
const { errorHandler } = await import('../src/middleware/error.middleware.js')

let server
let baseUrl

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header to be present')
  return setCookieHeader.split(';')[0]
}

describe('Phase 2 Authentication & Authorization API', () => {
  before(async () => {
    assert.ok(process.env.MONGO_URI, 'MONGO_URI must be set to run integration tests')
    await connectDB()

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address()
        baseUrl = `http://127.0.0.1:${port}`
        resolve()
      })
    })
  })

  beforeEach(async () => {
    await User.deleteMany({})
  })

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
    await User.deleteMany({})
    await disconnectDB()
  })

  it('reports connected database status on GET /api/health', async () => {
    const res = await fetch(`${baseUrl}/api/health`)
    const body = await res.json()

    assert.equal(res.status, 200)
    assert.equal(body.success, true)
    assert.equal(body.database.configured, true)
    assert.equal(body.database.status, 'connected')
  })

  it('registers a new user, hashes password, sets HttpOnly cookie, and omits password', async () => {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Amina Rahman',
        email: 'Amina@Example.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        role: 'job_seeker',
        profile: {
          location: 'Dhaka, Bangladesh',
          skills: ['React', 'JavaScript'],
        },
      }),
    })

    const body = await res.json()
    const setCookie = res.headers.get('set-cookie')

    assert.equal(res.status, 201)
    assert.equal(body.success, true)
    assert.equal(body.data.user.email, 'amina@example.com')
    assert.equal(body.data.user.role, USER_ROLES.JOB_SEEKER)
    assert.equal(body.data.user.profile.location, 'Dhaka, Bangladesh')
    assert.equal('password' in body.data.user, false)
    assert.match(setCookie, /jobnest_token=/)
    assert.match(setCookie, /HttpOnly/i)

    const stored = await User.findOne({ email: 'amina@example.com' }).select('+password')
    assert.ok(stored)
    assert.notEqual(stored.password, 'Password123!')
    assert.equal(await stored.comparePassword('Password123!'), true)
  })

  it('rejects duplicate email registration with 409 Conflict', async () => {
    await User.create({
      name: 'First User',
      email: 'dup@example.com',
      password: 'Password123!',
    })

    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Second User',
        email: 'DUP@example.com',
        password: 'Password123!',
      }),
    })

    const body = await res.json()
    assert.equal(res.status, 409)
    assert.equal(body.success, false)
  })

  it('rejects invalid registration input and admin role escalation with 400', async () => {
    const resInvalid = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'A',
        email: 'not-an-email',
        password: '123',
        confirmPassword: '456',
      }),
    })
    const invalidBody = await resInvalid.json()

    assert.equal(resInvalid.status, 400)
    assert.equal(invalidBody.success, false)
    assert.ok(Array.isArray(invalidBody.errors) && invalidBody.errors.length > 0)

    const resAdmin = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Attempted Admin',
        email: 'admin-try@example.com',
        password: 'Password123!',
        role: 'admin',
      }),
    })

    assert.equal(resAdmin.status, 400)
  })

  it('logs in with valid credentials and rejects incorrect password', async () => {
    await User.create({
      name: 'Tariq Hasan',
      email: 'tariq@example.com',
      password: 'StrongPassword99',
      role: USER_ROLES.EMPLOYER,
    })

    const badRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tariq@example.com',
        password: 'WrongPassword',
      }),
    })
    const badBody = await badRes.json()
    assert.equal(badRes.status, 401)
    assert.equal(badBody.success, false)

    const okRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tariq@example.com',
        password: 'StrongPassword99',
      }),
    })
    const okBody = await okRes.json()
    const setCookie = okRes.headers.get('set-cookie')

    assert.equal(okRes.status, 200)
    assert.equal(okBody.success, true)
    assert.equal(okBody.data.user.email, 'tariq@example.com')
    assert.equal(okBody.data.user.role, USER_ROLES.EMPLOYER)
    assert.equal('password' in okBody.data.user, false)
    assert.match(setCookie, /jobnest_token=/)
    assert.match(setCookie, /HttpOnly/i)
  })

  it('blocks unauthenticated access to /api/auth/me and allows authenticated access', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/auth/me`)
    const unauthBody = await unauthRes.json()

    assert.equal(unauthRes.status, 401)
    assert.equal(unauthBody.success, false)

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Nadia Karim',
        email: 'nadia@example.com',
        password: 'Password123!',
      }),
    })
    const cookie = extractCookiePair(regRes.headers.get('set-cookie'))

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookie },
    })
    const meBody = await meRes.json()

    assert.equal(meRes.status, 200)
    assert.equal(meBody.success, true)
    assert.equal(meBody.data.user.email, 'nadia@example.com')
    assert.equal('password' in meBody.data.user, false)
  })

  it('enforces role-based authorization middleware', async () => {
    const { default: cookieParser } = await import('cookie-parser')
    const roleApp = express()
    roleApp.use(cookieParser())
    roleApp.get('/employer-only', authenticate, authorize(USER_ROLES.EMPLOYER), (_req, res) => {
      res.json({ success: true })
    })
    roleApp.use(errorHandler)

    const roleServer = await new Promise((resolve) => {
      const s = roleApp.listen(0, '127.0.0.1', () => resolve(s))
    })
    const roleBaseUrl = `http://127.0.0.1:${roleServer.address().port}`

    try {
      const seekerReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Seeker',
          email: 'seeker@example.com',
          password: 'Password123!',
          role: 'job_seeker',
        }),
      })
      const seekerCookie = extractCookiePair(seekerReg.headers.get('set-cookie'))

      const employerReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Employer',
          email: 'employer@example.com',
          password: 'Password123!',
          role: 'employer',
        }),
      })
      const employerCookie = extractCookiePair(employerReg.headers.get('set-cookie'))

      const forbiddenRes = await fetch(`${roleBaseUrl}/employer-only`, {
        headers: { Cookie: seekerCookie },
      })
      assert.equal(forbiddenRes.status, 403)

      const allowedRes = await fetch(`${roleBaseUrl}/employer-only`, {
        headers: { Cookie: employerCookie },
      })
      assert.equal(allowedRes.status, 200)
    } finally {
      await new Promise((resolve) => roleServer.close(resolve))
    }
  })

  it('clears the auth cookie on logout and rejects subsequent authenticated calls', async () => {
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Farhan Ali',
        email: 'farhan@example.com',
        password: 'Password123!',
      }),
    })
    const cookie = extractCookiePair(regRes.headers.get('set-cookie'))

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    })
    const logoutBody = await logoutRes.json()
    const clearedSetCookie = logoutRes.headers.get('set-cookie')

    assert.equal(logoutRes.status, 200)
    assert.equal(logoutBody.success, true)
    assert.match(clearedSetCookie, /jobnest_token=;/i)

    const clearedCookie = extractCookiePair(clearedSetCookie)
    const afterLogoutMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: clearedCookie },
    })
    assert.equal(afterLogoutMe.status, 401)
  })
})
