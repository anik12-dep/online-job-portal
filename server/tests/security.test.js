import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex')
}
process.env.RATE_LIMIT_API_MAX = process.env.RATE_LIMIT_API_MAX || '500'
process.env.RATE_LIMIT_AUTH_MAX = process.env.RATE_LIMIT_AUTH_MAX || '100'
process.env.RATE_LIMIT_UPLOAD_MAX = process.env.RATE_LIMIT_UPLOAD_MAX || '100'

const { validateEnv } = await import('../src/config/env.js')
const { default: app } = await import('../src/app.js')
const { connectDB, disconnectDB } = await import('../src/config/db.js')
const { User, USER_ROLES } = await import('../src/models/User.js')
const { Job } = await import('../src/models/Job.js')
const { Application } = await import('../src/models/Application.js')
const { createRateLimiters } = await import('../src/middleware/rateLimit.middleware.js')
const { sanitizeRequest } = await import('../src/middleware/sanitize.middleware.js')
const { errorHandler } = await import('../src/middleware/error.middleware.js')
const { RESUME_UPLOAD_ROOT } = await import('../src/utils/fileSecurity.js')

let server
let baseUrl

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header')
  return setCookieHeader.split(';')[0]
}

async function listUploadedFiles() {
  try {
    return await fs.readdir(RESUME_UPLOAD_ROOT)
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
}

describe('Phase 5.1 Security Hardening', () => {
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
    await Application.deleteMany({})
    await Job.deleteMany({})
    await User.deleteMany({})
    const files = await listUploadedFiles()
    await Promise.all(files.map((f) => fs.unlink(path.join(RESUME_UPLOAD_ROOT, f))))
  })

  after(async () => {
    const files = await listUploadedFiles()
    await Promise.all(files.map((f) => fs.unlink(path.join(RESUME_UPLOAD_ROOT, f))))
    await Application.deleteMany({})
    await Job.deleteMany({})
    await User.deleteMany({})
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
    await disconnectDB()
  })

  it('strictly validates TRUST_PROXY, production HTTPS CLIENT_URL, and production secrets', () => {
    const validJwt = crypto.randomBytes(24).toString('hex')
    const validRedis = 'redis://127.0.0.1:6379'
    const validProdStorage = {
      RESUME_STORAGE_PROVIDER: 's3',
      S3_BUCKET: 'jobnest-private-resumes',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'test-access-key',
      S3_SECRET_ACCESS_KEY: 'test-secret-key',
    }

    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          JWT_SECRET: validJwt,
          CLIENT_URL: 'https://jobnest.example.com',
          TRUST_PROXY: '1',
          REDIS_URL: validRedis,
          ...validProdStorage,
        }),
      /MONGO_URI is required in production/
    )

    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: 'short_secret',
          CLIENT_URL: 'https://jobnest.example.com',
          TRUST_PROXY: '1',
          REDIS_URL: validRedis,
          ...validProdStorage,
        }),
      /at least 32 characters/
    )

    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: 'replace_with_a_long_random_secret_key',
          CLIENT_URL: 'https://jobnest.example.com',
          TRUST_PROXY: '1',
          REDIS_URL: validRedis,
          ...validProdStorage,
        }),
      /placeholder or weak/
    )

    // Missing TRUST_PROXY in production is rejected (no implicit default 1)
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: validJwt,
          CLIENT_URL: 'https://jobnest.example.com',
          REDIS_URL: validRedis,
          ...validProdStorage,
        }),
      /TRUST_PROXY must be explicitly set in production/
    )

    // Rejects permissive TRUST_PROXY=true and unrecognized strings
    assert.throws(
      () => validateEnv({ NODE_ENV: 'development', TRUST_PROXY: 'true' }),
      /Invalid TRUST_PROXY/
    )
    assert.throws(
      () => validateEnv({ NODE_ENV: 'development', TRUST_PROXY: 'unrecognized_proxy' }),
      /Invalid TRUST_PROXY/
    )

    // Rejects wildcard and http:// in production CLIENT_URL
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: validJwt,
          CLIENT_URL: '*',
          TRUST_PROXY: 'false',
          REDIS_URL: validRedis,
          ...validProdStorage,
        }),
      /Invalid CLIENT_URL/
    )
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: validJwt,
          CLIENT_URL: 'http://jobnest.example.com',
          TRUST_PROXY: '1',
          REDIS_URL: validRedis,
          ...validProdStorage,
        }),
      /must use https:\/\/ in production/
    )

    // Preserves http:// in development
    const devEnv = validateEnv({
      NODE_ENV: 'development',
      CLIENT_URL: 'http://localhost:5173',
    })
    assert.equal(devEnv.TRUST_PROXY, false)
    assert.deepEqual(devEnv.ALLOWED_ORIGINS, ['http://localhost:5173'])

    // Accepts valid production configurations
    const prodHop = validateEnv({
      NODE_ENV: 'production',
      MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
      JWT_SECRET: validJwt,
      CLIENT_URL: 'https://jobnest.example.com',
      TRUST_PROXY: 'loopback',
      REDIS_URL: validRedis,
      ...validProdStorage,
    })
    assert.equal(prodHop.TRUST_PROXY, 'loopback')
    assert.deepEqual(prodHop.ALLOWED_ORIGINS, ['https://jobnest.example.com'])
  })

  it('sets hardened Helmet headers, production HSTS, and COOKIE_SAME_SITE=none secure cookies', async () => {
    const res = await fetch(`${baseUrl}/api/health`)
    assert.equal(res.status, 200)

    const csp = res.headers.get('content-security-policy')
    assert.ok(csp)
    assert.match(csp, /default-src 'self'/)
    assert.match(csp, /frame-ancestors 'none'/)
    assert.match(csp, /object-src 'none'/)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-site')
    assert.equal(res.headers.get('strict-transport-security'), null)

    const { spawnSync } = await import('node:child_process')

    // Production app enables HSTS and secure cookies
    const prodCheck = spawnSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `
        import assert from 'node:assert/strict';
        const { default: prodApp } = await import('./src/app.js');
        const { disconnectRedis } = await import('./src/config/redis.js');
        const { getAuthCookieOptions } = await import('./src/utils/jwt.js');
        const cookieOpts = getAuthCookieOptions();
        assert.equal(cookieOpts.httpOnly, true);
        assert.equal(cookieOpts.secure, true);
        assert.equal(cookieOpts.sameSite, 'lax');
        const s = prodApp.listen(0, '127.0.0.1', async () => {
          try {
            const r = await fetch('http://127.0.0.1:' + s.address().port + '/api/health');
            assert.match(r.headers.get('strict-transport-security'), /max-age=31536000/);
          } finally {
            s.close();
            await disconnectRedis();
          }
        });
        `,
      ],
      {
        cwd: new URL('..', import.meta.url),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest_prod_check',
          JWT_SECRET: crypto.randomBytes(24).toString('hex'),
          CLIENT_URL: 'https://jobnest.example.com',
          TRUST_PROXY: '1',
          REDIS_URL: 'redis://127.0.0.1:6379',
          RESUME_STORAGE_PROVIDER: 's3',
          S3_BUCKET: 'jobnest-private-resumes',
          S3_REGION: 'us-east-1',
          S3_ACCESS_KEY_ID: 'test-access-key',
          S3_SECRET_ACCESS_KEY: 'test-secret-key',
        },
        encoding: 'utf8',
      }
    )
    assert.equal(prodCheck.status, 0, prodCheck.stderr)

    // COOKIE_SAME_SITE=none automatically enforces secure=true even outside production
    const sameSiteNoneCheck = spawnSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `
        import assert from 'node:assert/strict';
        const { getAuthCookieOptions, getClearAuthCookieOptions } = await import('./src/utils/jwt.js');
        const opts = getAuthCookieOptions();
        const clearOpts = getClearAuthCookieOptions();
        assert.equal(opts.httpOnly, true);
        assert.equal(opts.sameSite, 'none');
        assert.equal(opts.secure, true);
        assert.equal(clearOpts.sameSite, 'none');
        assert.equal(clearOpts.secure, true);
        `,
      ],
      {
        cwd: new URL('..', import.meta.url),
        env: {
          ...process.env,
          NODE_ENV: 'development',
          COOKIE_SAME_SITE: 'none',
        },
        encoding: 'utf8',
      }
    )
    assert.equal(sameSiteNoneCheck.status, 0, sameSiteNoneCheck.stderr)
  })

  it('rejects untrusted/null CORS GET requests and forged or expired JWTs', async () => {
    const corsEvilGet = await fetch(`${baseUrl}/api/jobs`, {
      headers: { Origin: 'https://evil.example.com' },
    })
    assert.equal(corsEvilGet.status, 403)

    const corsNullGet = await fetch(`${baseUrl}/api/jobs`, {
      headers: { Origin: 'null' },
    })
    assert.equal(corsNullGet.status, 403)

    const forgedToken = jwt.sign(
      { sub: crypto.randomBytes(12).toString('hex'), role: 'job_seeker' },
      'wrong-signing-secret-used-by-attacker'
    )
    const forgedRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `jobnest_token=${forgedToken}` },
    })
    assert.equal(forgedRes.status, 401)

    const expiredToken = jwt.sign(
      { sub: crypto.randomBytes(12).toString('hex'), role: 'job_seeker' },
      process.env.JWT_SECRET,
      { expiresIn: -10 }
    )
    const expiredRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `jobnest_token=${expiredToken}` },
    })
    assert.equal(expiredRes.status, 401)
  })

  it('enforces strict CSRF Origin, Referer, and Sec-Fetch-Site combinations', async () => {
    const cases = [
      { label: 'untrusted Origin', headers: { Origin: 'https://evil.example.com' } },
      { label: 'null Origin', headers: { Origin: 'null' } },
      { label: 'empty Origin', headers: { Origin: '' } },
      { label: 'untrusted Referer', headers: { Referer: 'https://evil.example.com/phish' } },
      { label: 'malformed Referer', headers: { Referer: 'not-a-valid-url' } },
      { label: 'non-http Referer', headers: { Referer: 'javascript:alert(1)' } },
      {
        label: 'conflicting Origin and Referer',
        headers: {
          Origin: 'http://localhost:5173',
          Referer: 'https://evil.example.com/attack',
        },
      },
      {
        label: 'cross-site Sec-Fetch-Site without Origin',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      },
      {
        label: 'cross-site Sec-Fetch-Site even with matching Origin under SameSite=lax',
        headers: {
          Origin: 'http://localhost:5173',
          'Sec-Fetch-Site': 'cross-site',
        },
      },
      {
        label: 'browser Sec-Fetch-Site missing Origin and Referer',
        headers: { 'Sec-Fetch-Site': 'same-origin' },
      },
    ]

    for (const testCase of cases) {
      const res = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: testCase.headers,
      })
      assert.equal(res.status, 403, `Expected 403 for ${testCase.label}`)
    }

    // Matching same-origin browser headers succeed
    const legitimatePost = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        Referer: 'http://localhost:5173/dashboard',
        'Sec-Fetch-Site': 'same-origin',
      },
    })
    assert.equal(legitimatePost.status, 200)

    // Safe GET requests remain allowed with third-party Referer
    const safeGet = await fetch(`${baseUrl}/api/jobs`, {
      headers: { Referer: 'https://search-engine.example.com/' },
    })
    assert.equal(safeGet.status, 200)
  })

  it('rejects nested/array MongoDB operators and null bytes across JSON, query, params, and multipart', async () => {
    // Nested operator in JSON body
    const nestedBodyOp = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test',
        email: 'nested@example.com',
        password: 'Password123!',
        profile: { bio: { $gt: '' } },
      }),
    })
    assert.equal(nestedBodyOp.status, 400)

    // Array-wrapped operator in JSON body
    const arrayBodyOp = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Engineer',
        requirements: [{ $ne: 1 }],
      }),
    })
    assert.equal(arrayBodyOp.status, 400)

    // Dotted key and constructor key
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 'user.role': 'admin', email: 'a@b.com', password: '123' }),
        })
      ).status,
      400
    )
    assert.equal((await fetch(`${baseUrl}/api/jobs?constructor=bad`)).status, 400)

    // Null bytes in JSON body, query, and params
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'bad\u0000@example.com', password: 'Password123!' }),
        })
      ).status,
      400
    )
    assert.equal((await fetch(`${baseUrl}/api/jobs?search=dev%00`)).status, 400)
    assert.equal((await fetch(`${baseUrl}/api/jobs/abc%00def`)).status, 400)

    // Null byte in multipart/form-data field rejects with 400 AND cleans up uploaded file
    const employer = await User.create({
      name: 'Employer',
      email: 'mp-emp@example.com',
      password: 'Password123!',
      role: USER_ROLES.EMPLOYER,
    })
    const job = await Job.create({
      title: 'Backend Developer',
      company: 'Acme',
      location: 'Dhaka',
      type: 'Full Time',
      salary: '$1000',
      description: 'Develop Express APIs and MongoDB services.',
      employer: employer._id,
    })
    await User.create({
      name: 'Seeker',
      email: 'mp-seeker@example.com',
      password: 'Password123!',
      role: USER_ROLES.JOB_SEEKER,
    })
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mp-seeker@example.com', password: 'Password123!' }),
    })
    const seekerCookie = extractCookiePair(loginRes.headers.get('set-cookie'))

    const fd = new FormData()
    fd.append('name', 'Bad\u0000Name')
    fd.append('email', 'mp-seeker@example.com')
    fd.append('phone', '+8801711111111')
    fd.append('coverLetter', 'Valid cover letter text with enough characters.')
    fd.append('resume', new Blob([Buffer.from('%PDF-1.4\n%%EOF\n')], { type: 'application/pdf' }), 'cv.pdf')

    const multipartRes = await fetch(`${baseUrl}/api/jobs/${job._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seekerCookie },
      body: fd,
    })
    assert.equal(multipartRes.status, 400)
    assert.equal((await listUploadedFiles()).length, 0)

    // Legitimate search text remains unaffected
    const legitimateSearch = await fetch(
      `${baseUrl}/api/jobs?search=Node.js%20%2B%20C%2B%2B&location=Dhaka%2C%20Bangladesh`
    )
    assert.equal(legitimateSearch.status, 200)
  })

  it('enforces proxy trust boundaries, early apiLimiter ordering, GET-only health bypass, and per-user upload isolation', async () => {
    const buildLimitedApp = (trustProxy) => {
      const { apiLimiter, authLimiter, uploadLimiter } = createRateLimiters({
        windowMs: 60 * 1000,
        apiMax: 3,
        authMax: 2,
        uploadMax: 2,
      })

      const testApp = express()
      testApp.set('trust proxy', trustProxy)
      testApp.use('/api', apiLimiter)
      testApp.use(express.json())
      testApp.use(sanitizeRequest)
      testApp.get('/api/health', (_req, res) => res.json({ success: true }))
      testApp.post('/api/health', (_req, res) => res.json({ success: true }))
      testApp.post('/api/echo', (req, res) => res.json({ ok: true, body: req.body }))
      testApp.post('/api/auth/login', authLimiter, (_req, res) => res.json({ success: true }))
      testApp.post(
        '/api/jobs/1/apply',
        (req, _res, next) => {
          const userId = req.headers['x-test-user']
          if (userId) req.user = { _id: userId }
          next()
        },
        uploadLimiter,
        (_req, res) => res.json({ success: true })
      )
      testApp.use(errorHandler)
      return testApp
    }

    // 1. With trustProxy=false, spoofed X-Forwarded-For CANNOT bypass rate limits
    const untrustedApp = buildLimitedApp(false)
    const untrustedServer = await new Promise((resolve) => {
      const s = untrustedApp.listen(0, '127.0.0.1', () => resolve(s))
    })
    const untrustedBase = `http://127.0.0.1:${untrustedServer.address().port}`

    try {
      assert.equal(
        (
          await fetch(`${untrustedBase}/api/auth/login`, {
            method: 'POST',
            headers: { 'X-Forwarded-For': '198.51.100.1' },
          })
        ).status,
        200
      )
      assert.equal(
        (
          await fetch(`${untrustedBase}/api/auth/login`, {
            method: 'POST',
            headers: { 'X-Forwarded-For': '198.51.100.2' },
          })
        ).status,
        200
      )
      // 3rd request hits 429 despite spoofed X-Forwarded-For because trustProxy is false
      assert.equal(
        (
          await fetch(`${untrustedBase}/api/auth/login`, {
            method: 'POST',
            headers: { 'X-Forwarded-For': '198.51.100.3' },
          })
        ).status,
        429
      )
    } finally {
      await new Promise((resolve) => untrustedServer.close(resolve))
    }

    // 2. With trustProxy=1: test proxy IP separation, early apiLimiter ordering, GET-only health skip, and per-user upload isolation
    const trustedApp = buildLimitedApp(1)
    const trustedServer = await new Promise((resolve) => {
      const s = trustedApp.listen(0, '127.0.0.1', () => resolve(s))
    })
    const trustedBase = `http://127.0.0.1:${trustedServer.address().port}`

    try {
      // GET /api/health is skipped; POST /api/health is NOT skipped and counts against apiMax=3
      for (let i = 0; i < 5; i += 1) {
        assert.equal(
          (
            await fetch(`${trustedBase}/api/health`, {
              headers: { 'X-Forwarded-For': '203.0.113.50' },
            })
          ).status,
          200
        )
      }
      for (let i = 0; i < 3; i += 1) {
        assert.equal(
          (
            await fetch(`${trustedBase}/api/health`, {
              method: 'POST',
              headers: { 'X-Forwarded-For': '203.0.113.50' },
            })
          ).status,
          200
        )
      }
      // 4th request from same IP with malformed JSON still returns 429 (proving apiLimiter ran BEFORE express.json)
      const throttledMalformedJson = await fetch(`${trustedBase}/api/echo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.50',
        },
        body: '{malformed json',
      })
      assert.equal(throttledMalformedJson.status, 429)

      // Per-user uploadLimiter isolation: userA spoofing X-Forwarded-For cannot bypass their own limit,
      // while userB behind the same X-Forwarded-For IP still gets their own upload quota
      assert.equal(
        (
          await fetch(`${trustedBase}/api/jobs/1/apply`, {
            method: 'POST',
            headers: { 'X-Test-User': 'user-a', 'X-Forwarded-For': '203.0.113.77' },
          })
        ).status,
        200
      )
      assert.equal(
        (
          await fetch(`${trustedBase}/api/jobs/1/apply`, {
            method: 'POST',
            headers: { 'X-Test-User': 'user-a', 'X-Forwarded-For': '203.0.113.88' },
          })
        ).status,
        200
      )
      assert.equal(
        (
          await fetch(`${trustedBase}/api/jobs/1/apply`, {
            method: 'POST',
            headers: { 'X-Test-User': 'user-a', 'X-Forwarded-For': '203.0.113.99' },
          })
        ).status,
        429
      )

      // User B on the exact same IP is isolated and succeeds
      assert.equal(
        (
          await fetch(`${trustedBase}/api/jobs/1/apply`, {
            method: 'POST',
            headers: { 'X-Test-User': 'user-b', 'X-Forwarded-For': '203.0.113.77' },
          })
        ).status,
        200
      )
    } finally {
      await new Promise((resolve) => trustedServer.close(resolve))
    }
  })
})
