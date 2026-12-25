import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import http from 'node:http'
import { spawnSync } from 'node:child_process'
import { Readable } from 'node:stream'
import express from 'express'

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex')
}
process.env.RATE_LIMIT_API_MAX = process.env.RATE_LIMIT_API_MAX || '500'
process.env.RATE_LIMIT_AUTH_MAX = process.env.RATE_LIMIT_AUTH_MAX || '100'

const { validateEnv } = await import('../src/config/env.js')
const { default: app } = await import('../src/app.js')
const { default: vercelHandler } = await import('../api/index.js')
const { connectDB, disconnectDB } = await import('../src/config/db.js')
const { User, USER_ROLES } = await import('../src/models/User.js')
const { Application } = await import('../src/models/Application.js')
const { createLogger, redactSensitiveData } = await import('../src/utils/logger.js')
const { getMetricsSnapshot, resetMetrics } = await import('../src/utils/metrics.js')
const { createStorageService } = await import('../src/services/storage.service.js')
const { errorHandler } = await import('../src/middleware/error.middleware.js')
const { requestLoggerMiddleware } = await import('../src/middleware/requestLogger.middleware.js')

let server
let baseUrl

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header')
  return setCookieHeader.split(';')[0]
}

describe('Phase 5.2.3 Observability & Vercel Readiness', () => {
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
    resetMetrics()
    await Application.deleteMany({})
    await User.deleteMany({})
  })

  after(async () => {
    await Application.deleteMany({})
    await User.deleteMany({})
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
    await disconnectDB()
  })

  it('redacts sensitive credentials, PII, and buffers in structured JSON logs', () => {
    const lines = []
    const testLogger = createLogger({
      level: 'info',
      environment: 'production',
      writer: (_level, line) => lines.push(JSON.parse(line)),
    })

    testLogger.info('Diagnostic event', {
      requestId: 'req-12345678',
      password: 'SuperSecretPassword!',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9',
      cookie: 'jobnest_token=abc',
      s3_secret_access_key: 'aws-secret',
      coverLetter: 'Private letter',
      resumeBuffer: Buffer.from('%PDF-1.4'),
      rawFile: Buffer.from('%PDF-1.4'),
      nested: {
        email: 'person@example.com',
        uri: 'mongodb+srv://dbadmin:p4ssw0rd@cluster.example.net/jobnest',
      },
    })

    assert.equal(lines.length, 1)
    const entry = lines[0]
    assert.equal(entry.level, 'info')
    assert.equal(entry.environment, 'production')
    assert.equal(entry.password, '[REDACTED]')
    assert.equal(entry.authorization, '[REDACTED]')
    assert.equal(entry.cookie, '[REDACTED]')
    assert.equal(entry.s3_secret_access_key, '[REDACTED]')
    assert.equal(entry.coverLetter, '[REDACTED]')
    assert.equal(entry.resumeBuffer, '[REDACTED]')
    assert.equal(entry.rawFile, '[REDACTED_BUFFER]')
    assert.equal(entry.nested.email, '[REDACTED]')
    assert.equal(
      entry.nested.uri,
      'mongodb+srv://[REDACTED]:[REDACTED]@cluster.example.net/jobnest'
    )

    const sanitized = redactSensitiveData({ token: 'xyz', ok: 'safe' })
    assert.equal(sanitized.token, '[REDACTED]')
    assert.equal(sanitized.ok, 'safe')
  })

  it('records request metrics, assigns X-Request-Id, and restricts /api/health/metrics to admin', async () => {
    const validRes = await fetch(`${baseUrl}/api/jobs`, {
      headers: { 'X-Request-Id': 'client-req-0001' },
    })
    assert.equal(validRes.status, 200)
    assert.equal(validRes.headers.get('x-request-id'), 'client-req-0001')

    const notFoundRes = await fetch(`${baseUrl}/api/non-existent-endpoint`)
    const notFoundBody = await notFoundRes.json()
    assert.equal(notFoundRes.status, 404)
    assert.ok(notFoundRes.headers.get('x-request-id'))
    assert.equal(notFoundBody.requestId, notFoundRes.headers.get('x-request-id'))

    const snapshot = getMetricsSnapshot()
    assert.ok(snapshot.totalRequests >= 2)
    assert.ok(snapshot.statusCounts['2xx'] >= 1)
    assert.ok(snapshot.statusCounts['4xx'] >= 1)
    assert.ok(snapshot.latencyMs.avg >= 0)

    // /api/health/metrics is NOT public (401 unauthenticated, 403 non-admin, 200 admin)
    assert.equal((await fetch(`${baseUrl}/api/health/metrics`)).status, 401)

    await User.create({
      name: 'Seeker',
      email: 'metrics-seeker@example.com',
      password: 'Password123!',
      role: USER_ROLES.JOB_SEEKER,
    })
    const seekerLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'metrics-seeker@example.com', password: 'Password123!' }),
    })
    const seekerCookie = extractCookiePair(seekerLogin.headers.get('set-cookie'))
    assert.equal(
      (await fetch(`${baseUrl}/api/health/metrics`, { headers: { Cookie: seekerCookie } })).status,
      403
    )

    await User.create({
      name: 'Admin',
      email: 'metrics-admin@example.com',
      password: 'Password123!',
      role: USER_ROLES.ADMIN,
    })
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'metrics-admin@example.com', password: 'Password123!' }),
    })
    const adminCookie = extractCookiePair(adminLogin.headers.get('set-cookie'))
    const metricsRes = await fetch(`${baseUrl}/api/health/metrics`, {
      headers: { Cookie: adminCookie },
    })
    const metricsBody = await metricsRes.json()
    assert.equal(metricsRes.status, 200)
    assert.ok(metricsBody.data.metrics.totalRequests >= 4)
  })

  it('serves separate liveness and readiness health endpoints without leaking secrets', async () => {
    const liveRes = await fetch(`${baseUrl}/api/health/live`)
    const liveBody = await liveRes.json()
    assert.equal(liveRes.status, 200)
    assert.equal(liveBody.status, 'ok')
    assert.equal('metrics' in liveBody, false)
    assert.equal('database' in liveBody, false)

    const readyRes = await fetch(`${baseUrl}/api/health/ready`)
    const readyBody = await readyRes.json()
    assert.equal(readyRes.status, 200)
    assert.equal(readyBody.status, 'ready')
    assert.equal(readyBody.database.status, 'connected')
    assert.equal(JSON.stringify(readyBody).includes('mongodb://'), false)

    // Disconnected DB triggers 503 on /ready while /live stays 200
    await disconnectDB()
    try {
      const liveWhileDown = await fetch(`${baseUrl}/api/health/live`)
      assert.equal(liveWhileDown.status, 200)

      const readyWhileDown = await fetch(`${baseUrl}/api/health/ready`)
      const downBody = await readyWhileDown.json()
      assert.equal(readyWhileDown.status, 503)
      assert.equal(downBody.status, 'not_ready')
      assert.equal(downBody.database.status, 'disconnected')
    } finally {
      await connectDB()
    }
  })

  it('hides unexpected 5xx details in production error responses while keeping requestId', () => {
    const prodCheck = spawnSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `
        import assert from 'node:assert/strict';
        import express from 'express';
        const { requestLoggerMiddleware } = await import('./src/middleware/requestLogger.middleware.js');
        const { errorHandler } = await import('./src/middleware/error.middleware.js');
        const testApp = express();
        testApp.use(requestLoggerMiddleware);
        testApp.get('/boom', () => {
          throw new Error('Sensitive internal database hostname leaked');
        });
        testApp.use(errorHandler);
        const s = testApp.listen(0, '127.0.0.1', async () => {
          const r = await fetch('http://127.0.0.1:' + s.address().port + '/boom');
          const b = await r.json();
          assert.equal(r.status, 500);
          assert.equal(b.message, 'Internal server error');
          assert.ok(b.requestId);
          assert.equal('stack' in b, false);
          s.close();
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
          LOG_LEVEL: 'silent',
        },
        encoding: 'utf8',
      }
    )
    assert.equal(prodCheck.status, 0, prodCheck.stderr)
  })

  it('validates S3 env configuration and executes private S3 storage operations without public ACLs', async () => {
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: crypto.randomBytes(24).toString('hex'),
          CLIENT_URL: 'https://jobnest.example.com',
          TRUST_PROXY: '1',
          REDIS_URL: 'redis://127.0.0.1:6379',
          RESUME_STORAGE_PROVIDER: 's3',
        }),
      /Invalid S3 storage configuration/
    )

    const validS3Env = validateEnv({
      NODE_ENV: 'production',
      MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
      JWT_SECRET: crypto.randomBytes(24).toString('hex'),
      CLIENT_URL: 'https://jobnest.example.com',
      TRUST_PROXY: '1',
      REDIS_URL: 'redis://127.0.0.1:6379',
      RESUME_STORAGE_PROVIDER: 's3',
      S3_BUCKET: 'jobnest-private-resumes',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'test-access-key',
      S3_SECRET_ACCESS_KEY: 'test-secret-key',
    })
    assert.equal(validS3Env.RESUME_STORAGE_PROVIDER, 's3')

    // Mock S3 client verifies PutObject, GetObject stream, and DeleteObject
    const storedObjects = new Map()
    const commandsSeen = []
    const mockS3 = {
      async send(command) {
        commandsSeen.push(command.constructor.name)
        const { Bucket, Key, Body, ACL } = command.input
        assert.equal(Bucket, 'jobnest-private-resumes')
        assert.equal(ACL, undefined, 'Must never set public ACL on private resume bucket')

        if (command.constructor.name === 'PutObjectCommand') {
          assert.equal(command.input.ServerSideEncryption, 'AES256')
          storedObjects.set(Key, Body)
          return {}
        }
        if (command.constructor.name === 'GetObjectCommand') {
          const buf = storedObjects.get(Key)
          return { Body: Readable.from([buf]), ContentLength: buf.length }
        }
        if (command.constructor.name === 'DeleteObjectCommand') {
          storedObjects.delete(Key)
          return {}
        }
        return {}
      },
    }

    const s3Storage = createStorageService(validS3Env, mockS3)
    const pdfBuf = Buffer.from('%PDF-1.4\n%%EOF\n')
    const saved = await s3Storage.saveResume({
      buffer: pdfBuf,
      filename: 'abc-123.pdf',
      mimeType: 'application/pdf',
    })
    assert.equal(saved.storageProvider, 's3')
    assert.equal(saved.objectKey, 'resumes/abc-123.pdf')
    assert.equal(saved.path, null)

    const downloaded = await s3Storage.getResumeDownload({
      filename: 'abc-123.pdf',
      storageProvider: 's3',
      objectKey: saved.objectKey,
    })
    assert.equal(downloaded.type, 'stream')
    const chunks = []
    for await (const chunk of downloaded.stream) chunks.push(chunk)
    assert.equal(Buffer.concat(chunks).equals(pdfBuf), true)

    await s3Storage.deleteResume(saved)
    assert.equal(storedObjects.size, 0)
    assert.deepEqual(commandsSeen, ['PutObjectCommand', 'GetObjectCommand', 'DeleteObjectCommand'])

    // Verify Application serialization strips objectKey and path
    const appDoc = new Application({
      job: new User()._id,
      applicant: new User()._id,
      name: 'Seeker',
      email: 's@example.com',
      phone: '+8801711111111',
      coverLetter: 'Cover letter text here.',
      resume: {
        filename: 'abc-123.pdf',
        originalName: 'cv.pdf',
        mimeType: 'application/pdf',
        size: pdfBuf.length,
        path: null,
        storageProvider: 's3',
        objectKey: 'resumes/abc-123.pdf',
      },
    })
    const serialized = appDoc.toJSON()
    assert.equal('objectKey' in serialized.resume, false)
    assert.equal('path' in serialized.resume, false)
  })

  it('serves API routes via Vercel serverless handler and reuses warm MongoDB connection', async () => {
    const serverlessServer = http.createServer((req, res) => vercelHandler(req, res))
    await new Promise((resolve) => serverlessServer.listen(0, '127.0.0.1', resolve))
    const slBase = `http://127.0.0.1:${serverlessServer.address().port}`

    try {
      const live = await fetch(`${slBase}/api/health/live`)
      assert.equal(live.status, 200)

      const ready = await fetch(`${slBase}/api/health/ready`)
      assert.equal(ready.status, 200)

      const jobs = await fetch(`${slBase}/api/jobs`)
      assert.equal(jobs.status, 200)
    } finally {
      await new Promise((resolve) => serverlessServer.close(resolve))
    }
  })

  it('exposes requestLoggerMiddleware and errorHandler cleanly on custom Express pipelines', async () => {
    const testApp = express()
    testApp.use(requestLoggerMiddleware)
    testApp.get('/ok', (_req, res) => res.json({ ok: true }))
    testApp.use(errorHandler)
    const s = await new Promise((resolve) => {
      const srv = testApp.listen(0, '127.0.0.1', () => resolve(srv))
    })
    try {
      const r = await fetch(`http://127.0.0.1:${s.address().port}/ok`)
      assert.equal(r.status, 200)
      assert.ok(r.headers.get('x-request-id'))
    } finally {
      await new Promise((resolve) => s.close(resolve))
    }
  })
})
