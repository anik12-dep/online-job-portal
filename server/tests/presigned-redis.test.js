import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import express from 'express'
import cookieParser from 'cookie-parser'

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex')
}
process.env.RATE_LIMIT_UPLOAD_MAX = '100'
process.env.RATE_LIMIT_AUTH_MAX = '100'

const { default: app } = await import('../src/app.js')
const { validateEnv } = await import('../src/config/env.js')
const { connectDB, disconnectDB } = await import('../src/config/db.js')
const {
  createRedisClient,
  isRedisClientOverloadedOrClosed,
  MAX_REDIS_OFFLINE_QUEUE,
} = await import('../src/config/redis.js')
const { User, USER_ROLES } = await import('../src/models/User.js')
const { Job, JOB_STATUSES } = await import('../src/models/Job.js')
const { Application } = await import('../src/models/Application.js')
const { UploadSession } = await import('../src/models/UploadSession.js')
const { createStorageService } = await import('../src/services/storage.service.js')
const { createUploadController } = await import('../src/controllers/upload.controller.js')
const { createApplicationController } = await import('../src/controllers/application.controller.js')
const { createRateLimiters } = await import('../src/middleware/rateLimit.middleware.js')
const { authenticate, authorize } = await import('../src/middleware/auth.middleware.js')
const { sanitizeRequest } = await import('../src/middleware/sanitize.middleware.js')
const {
  validateBody,
  validateParams,
  validateQuery,
} = await import('../src/middleware/validate.middleware.js')
const { errorHandler } = await import('../src/middleware/error.middleware.js')
const { createUploadSessionSchema } = await import('../src/validators/upload.validator.js')
const {
  applyJobParamSchema,
  applyJobWithSessionSchema,
  applicationIdParamSchema,
  downloadResumeQuerySchema,
} = await import('../src/validators/application.validator.js')
const { uploadResume, validateUploadedResume } = await import('../src/middleware/upload.middleware.js')
const { cleanupAbandonedUploads } = await import('../src/scripts/cleanupAbandonedUploads.js')
const { logger, redactString } = await import('../src/utils/logger.js')

const VALID_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF')

function buildZipBuffer(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const rawBuf = Buffer.from(entry.content, 'utf8')
    const compressedBuf = zlib.deflateRawSync(rawBuf)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0, 6)
    localHeader.writeUInt16LE(8, 8)
    localHeader.writeUInt32LE(compressedBuf.length, 18)
    localHeader.writeUInt32LE(rawBuf.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)

    localParts.push(localHeader, nameBuf, compressedBuf)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(8, 10)
    centralHeader.writeUInt32LE(compressedBuf.length, 20)
    centralHeader.writeUInt32LE(rawBuf.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + compressedBuf.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)

  return Buffer.concat([...localParts, centralDir, eocd])
}

const VALID_DOCX_BUFFER = buildZipBuffer([
  {
    name: '[Content_Types].xml',
    content: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
  },
  {
    name: 'word/document.xml',
    content: '<w:document><w:body><w:p><w:r><w:t>Resume</w:t></w:r></w:p></w:body></w:document>',
  },
])

function createMockS3Harness() {
  const objects = new Map()
  const deletedKeys = []

  const s3Client = {
    async send(command) {
      const name = command.constructor.name
      if (name === 'PutObjectCommand') {
        objects.set(command.input.Key, {
          body: Buffer.from(command.input.Body),
          contentType: command.input.ContentType,
        })
        return { ETag: '"mock-etag"' }
      }
      if (name === 'HeadObjectCommand') {
        const entry = objects.get(command.input.Key)
        if (!entry) {
          const err = new Error('NotFound')
          err.name = 'NotFound'
          err.$metadata = { httpStatusCode: 404 }
          throw err
        }
        return {
          ContentLength: entry.body.length,
          ContentType: entry.contentType,
        }
      }
      if (name === 'GetObjectCommand') {
        const entry = objects.get(command.input.Key)
        if (!entry) {
          const err = new Error('NoSuchKey')
          err.name = 'NoSuchKey'
          err.$metadata = { httpStatusCode: 404 }
          throw err
        }
        let body = entry.body
        if (command.input.Range === 'bytes=0-63') {
          body = entry.body.subarray(0, 64)
        }
        return {
          ContentLength: body.length,
          ContentType: entry.contentType,
          Body: {
            async *[Symbol.asyncIterator]() {
              yield body
            },
          },
        }
      }
      if (name === 'CopyObjectCommand') {
        const prefix = `${command.input.Bucket}/`
        const rawSource = String(command.input.CopySource || '')
        const sourceKey = rawSource.startsWith(prefix) ? rawSource.slice(prefix.length) : rawSource
        const existing = objects.get(sourceKey)
        if (!existing) {
          const err = new Error('NoSuchKey')
          err.name = 'NoSuchKey'
          err.$metadata = { httpStatusCode: 404 }
          throw err
        }
        objects.set(command.input.Key, {
          body: Buffer.from(existing.body),
          contentType: command.input.ContentType || existing.contentType,
        })
        return { CopyObjectResult: { ETag: '"copied-etag"' } }
      }
      if (name === 'DeleteObjectCommand') {
        deletedKeys.push(command.input.Key)
        objects.delete(command.input.Key)
        return {}
      }
      throw new Error(`Unexpected command: ${name}`)
    },
  }

  const presigner = async (_client, command, { expiresIn }) => {
    const key = encodeURIComponent(command.input.Key)
    const op = command.constructor.name === 'PutObjectCommand' ? 'put' : 'get'
    return `https://mock-r2.example.com/private-bucket/${key}?op=${op}&X-Amz-Expires=${expiresIn}&X-Amz-Signature=mock`
  }

  const s3Config = {
    RESUME_STORAGE_PROVIDER: 's3',
    S3_BUCKET: 'private-jobnest-resumes',
    S3_REGION: 'auto',
    S3_ACCESS_KEY_ID: 'mock-access-key',
    S3_SECRET_ACCESS_KEY: 'mock-secret-key',
    S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
    S3_UPLOAD_URL_EXPIRES_SECONDS: 300,
    S3_DOWNLOAD_URL_EXPIRES_SECONDS: 120,
  }

  const storage = createStorageService(s3Config, s3Client, presigner)

  return { objects, deletedKeys, s3Config, storage }
}

/**
 * Shared in-memory store simulator modeling a shared Redis backend across instances.
 */
function createSharedFakeRedisStore(prefix, backingMap) {
  return {
    localKeys: false,
    prefix,
    async init() {},
    async increment(key) {
      const fullKey = `${prefix}${key}`
      const next = (backingMap.get(fullKey) || 0) + 1
      backingMap.set(fullKey, next)
      return {
        totalHits: next,
        resetTime: new Date(Date.now() + 60_000),
      }
    },
    async decrement(key) {
      const fullKey = `${prefix}${key}`
      const cur = backingMap.get(fullKey) || 0
      if (cur > 0) backingMap.set(fullKey, cur - 1)
    },
    async resetKey(key) {
      backingMap.delete(`${prefix}${key}`)
    },
  }
}

function createFailingStore(prefix) {
  return {
    localKeys: false,
    prefix,
    async init() {},
    async increment() {
      throw new Error('Connection is closed for redis://:supersecret@redis.internal:6379')
    },
    async decrement() {},
    async resetKey() {},
  }
}

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header')
  return setCookieHeader.split(';')[0]
}

describe('Phase 5.2.4 — Pre-signed S3 Object Storage & Redis Rate Limiting (Mocked External Services)', () => {
  let realAppServer
  let realAppUrl
  let s3AppServer
  let s3AppUrl
  let mockS3
  let employerCookie
  let seekerCookie
  let otherSeekerCookie
  let adminCookie
  let openJobId

  before(async () => {
    assert.ok(process.env.MONGO_URI, 'MONGO_URI must be set to run integration tests')
    await connectDB()

    await new Promise((resolve) => {
      realAppServer = app.listen(0, '127.0.0.1', () => {
        const addr = realAppServer.address()
        realAppUrl = `http://127.0.0.1:${addr.port}`
        resolve()
      })
    })
  })

  after(async () => {
    if (s3AppServer) {
      await new Promise((resolve) => s3AppServer.close(resolve))
    }
    if (realAppServer) {
      await new Promise((resolve) => realAppServer.close(resolve))
    }
    await disconnectDB()
  })

  beforeEach(async () => {
    await Application.deleteMany({})
    await UploadSession.deleteMany({})
    await Job.deleteMany({})
    await User.deleteMany({})

    if (s3AppServer) {
      await new Promise((resolve) => s3AppServer.close(resolve))
      s3AppServer = null
    }

    mockS3 = createMockS3Harness()
    const uploadController = createUploadController(mockS3.storage, mockS3.s3Config)
    const appController = createApplicationController(mockS3.storage)

    const s3TestApp = express()
    s3TestApp.use(cookieParser())
    s3TestApp.use(express.json({ limit: '1mb' }))
    s3TestApp.use(sanitizeRequest)

    s3TestApp.post(
      '/api/uploads/resume-session',
      authenticate,
      authorize(USER_ROLES.JOB_SEEKER),
      validateBody(createUploadSessionSchema),
      uploadController.createResumeUploadSession
    )
    s3TestApp.post(
      '/api/jobs/:jobId/apply',
      authenticate,
      authorize(USER_ROLES.JOB_SEEKER),
      validateParams(applyJobParamSchema),
      validateBody(applyJobWithSessionSchema),
      appController.applyToJob
    )
    s3TestApp.get(
      '/api/applications/:id/resume',
      authenticate,
      validateParams(applicationIdParamSchema),
      validateQuery(downloadResumeQuerySchema),
      appController.downloadApplicationResume
    )
    s3TestApp.use(errorHandler)

    await new Promise((resolve) => {
      s3AppServer = s3TestApp.listen(0, '127.0.0.1', () => {
        const addr = s3AppServer.address()
        s3AppUrl = `http://127.0.0.1:${addr.port}`
        resolve()
      })
    })

    const employerReg = await fetch(`${realAppUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Employer Owner',
        email: 'employer@test.dev',
        password: 'Password123!',
        role: 'employer',
      }),
    })
    employerCookie = extractCookiePair(employerReg.headers.get('set-cookie'))

    const seekerReg = await fetch(`${realAppUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Seeker One',
        email: 'seeker1@test.dev',
        password: 'Password123!',
        role: 'job_seeker',
      }),
    })
    seekerCookie = extractCookiePair(seekerReg.headers.get('set-cookie'))

    const otherReg = await fetch(`${realAppUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Seeker Two',
        email: 'seeker2@test.dev',
        password: 'Password123!',
        role: 'job_seeker',
      }),
    })
    otherSeekerCookie = extractCookiePair(otherReg.headers.get('set-cookie'))

    await User.create({
      name: 'Admin User',
      email: 'admin@test.dev',
      password: 'Password123!',
      role: USER_ROLES.ADMIN,
    })
    const adminLogin = await fetch(`${realAppUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.dev', password: 'Password123!' }),
    })
    adminCookie = extractCookiePair(adminLogin.headers.get('set-cookie'))

    const jobRes = await fetch(`${realAppUrl}/api/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: employerCookie,
      },
      body: JSON.stringify({
        title: 'Backend Platform Engineer',
        company: 'JobNest',
        location: 'Remote',
        type: 'Full Time',
        salary: '$140,000',
        description: 'Build distributed APIs and storage systems.',
        requirements: ['Node.js', 'MongoDB', 'S3'],
      }),
    })
    assert.equal(jobRes.status, 201)
    const jobBody = await jobRes.json()
    openJobId = jobBody.data.job._id
  })

  it('rejects unauthenticated upload-session requests and returns direct_multipart in local mode', async () => {
    const unauthRes = await fetch(`${realAppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'resume.pdf',
        mimeType: 'application/pdf',
        size: 1024,
      }),
    })
    assert.equal(unauthRes.status, 401)

    const localRes = await fetch(`${realAppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: seekerCookie,
      },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'resume.pdf',
        mimeType: 'application/pdf',
        size: 1024,
      }),
    })
    assert.equal(localRes.status, 200)
    const localBody = await localRes.json()
    assert.equal(localBody.data.mode, 'direct_multipart')
    assert.equal(localBody.data.uploadUrl, null)
  })

  it('creates an authenticated S3 upload session without exposing object keys or credentials', async () => {
    const res = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: seekerCookie,
      },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'my-resume.pdf',
        mimeType: 'application/pdf',
        size: VALID_PDF_BUFFER.length,
      }),
    })
    assert.equal(res.status, 201)
    const body = await res.json()
    assert.equal(body.data.mode, 'presigned')
    assert.match(body.data.sessionId, /^[a-f0-9]{64}$/)
    assert.ok(body.data.uploadUrl.startsWith('https://mock-r2.example.com/private-bucket/'))
    assert.equal(body.data.objectKey, undefined)
    assert.equal(body.data.bucket, undefined)
    assert.equal(body.data.expiresIn, 300)
  })

  it('rejects wrong MIME/extension combinations and oversized files when creating upload sessions', async () => {
    const badMime = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: seekerCookie,
      },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'resume.pdf',
        mimeType: 'text/plain',
        size: 1024,
      }),
    })
    assert.equal(badMime.status, 400)

    const oversized = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: seekerCookie,
      },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'resume.pdf',
        mimeType: 'application/pdf',
        size: 6 * 1024 * 1024,
      }),
    })
    assert.equal(oversized.status, 400)
  })

  it('enforces upload session ownership, expiry, single-use, and prevents reuse', async () => {
    const sessionRes = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: seekerCookie,
      },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'resume.pdf',
        mimeType: 'application/pdf',
        size: VALID_PDF_BUFFER.length,
      }),
    })
    const { data: sessionData } = await sessionRes.json()
    const storedSession = await UploadSession.findOne({ sessionId: sessionData.sessionId })
    mockS3.objects.set(storedSession.objectKey, {
      body: VALID_PDF_BUFFER,
      contentType: 'application/pdf',
    })

    // Ownership check
    const stolenRes = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: otherSeekerCookie,
      },
      body: JSON.stringify({
        name: 'Other Seeker',
        email: 'other@test.dev',
        phone: '555-0000',
        coverLetter: 'Trying to use someone else session ID.',
        uploadSessionId: sessionData.sessionId,
      }),
    })
    assert.equal(stolenRes.status, 403)

    // Valid apply
    const applyRes = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: seekerCookie,
      },
      body: JSON.stringify({
        name: 'Seeker One',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Please find my attached resume for backend engineering.',
        uploadSessionId: sessionData.sessionId,
      }),
    })
    assert.equal(applyRes.status, 201)

    // Reused session rejected even for a second open job
    const job2 = await Job.create({
      employer: (await User.findOne({ role: USER_ROLES.EMPLOYER }))._id,
      title: 'Second Job',
      company: 'JobNest',
      location: 'Remote',
      type: 'Full Time',
      salary: '$130,000',
      description: 'Second job description.',
      requirements: ['Node.js'],
    })
    const reuseRes = await fetch(`${s3AppUrl}/api/jobs/${job2._id}/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: seekerCookie,
      },
      body: JSON.stringify({
        name: 'Seeker One',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Attempting to replay an already consumed upload session.',
        uploadSessionId: sessionData.sessionId,
      }),
    })
    assert.equal(reuseRes.status, 400) // job mismatch before status OR 409 for same job

    // Expired session rejection & cleanup
    const expSessionRes = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: otherSeekerCookie,
      },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'exp.pdf',
        mimeType: 'application/pdf',
        size: VALID_PDF_BUFFER.length,
      }),
    })
    const { data: expData } = await expSessionRes.json()
    const expDoc = await UploadSession.findOne({ sessionId: expData.sessionId })
    expDoc.expiresAt = new Date(Date.now() - 5000)
    await expDoc.save()

    const expApply = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: otherSeekerCookie,
      },
      body: JSON.stringify({
        name: 'Seeker Two',
        email: 'seeker2@test.dev',
        phone: '555-9999',
        coverLetter: 'Submitting after session expiration window.',
        uploadSessionId: expData.sessionId,
      }),
    })
    assert.equal(expApply.status, 400)
  })

  it('rejects missing objects, size mismatches, fake PDF signatures, and invalid DOCX archives with S3 cleanup', async () => {
    const createSession = async (fileName, mimeType, size) => {
      const r = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
        body: JSON.stringify({ jobId: openJobId, fileName, mimeType, size }),
      })
      const { data } = await r.json()
      const doc = await UploadSession.findOne({ sessionId: data.sessionId })
      return { sessionId: data.sessionId, objectKey: doc.objectKey }
    }

    // 1. Missing object in S3
    const s1 = await createSession('missing.pdf', 'application/pdf', VALID_PDF_BUFFER.length)
    const r1 = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        name: 'Seeker',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Submitting without uploading to S3.',
        uploadSessionId: s1.sessionId,
      }),
    })
    assert.equal(r1.status, 400)

    // 2. Size mismatch
    const s2 = await createSession('mismatch.pdf', 'application/pdf', VALID_PDF_BUFFER.length)
    mockS3.objects.set(s2.objectKey, {
      body: Buffer.concat([VALID_PDF_BUFFER, Buffer.from('extra-bytes')]),
      contentType: 'application/pdf',
    })
    const r2 = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        name: 'Seeker',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Submitting mismatched content length.',
        uploadSessionId: s2.sessionId,
      }),
    })
    assert.equal(r2.status, 400)
    assert.equal(mockS3.objects.has(s2.objectKey), false)

    // 3. Invalid PDF signature
    const spoofedPdf = Buffer.from('NOT-A-PDF-HEADER-CONTENT')
    const s3 = await createSession('fake.pdf', 'application/pdf', spoofedPdf.length)
    mockS3.objects.set(s3.objectKey, { body: spoofedPdf, contentType: 'application/pdf' })
    const r3 = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        name: 'Seeker',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Submitting fake PDF header.',
        uploadSessionId: s3.sessionId,
      }),
    })
    assert.equal(r3.status, 400)
    assert.equal(mockS3.objects.has(s3.objectKey), false)

    // 4. Invalid DOCX archive
    const badDocx = buildZipBuffer([{ name: 'hello.txt', content: 'not a word doc' }])
    const s4 = await createSession(
      'fake.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      badDocx.length
    )
    mockS3.objects.set(s4.objectKey, {
      body: badDocx,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    const r4 = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        name: 'Seeker',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Submitting invalid zip masquerading as DOCX.',
        uploadSessionId: s4.sessionId,
      }),
    })
    assert.equal(r4.status, 400)
    assert.equal(mockS3.objects.has(s4.objectKey), false)

    // 5. Valid DOCX passes signature/archive check and cleans up if DB fails
    const s5 = await createSession(
      'valid.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      VALID_DOCX_BUFFER.length
    )
    mockS3.objects.set(s5.objectKey, {
      body: VALID_DOCX_BUFFER,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    const originalCreate = Application.create.bind(Application)
    Application.create = async () => {
      throw new Error('Simulated DB write failure')
    }
    try {
      const r5 = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
        body: JSON.stringify({
          name: 'Seeker',
          email: 'seeker1@test.dev',
          phone: '555-1234',
          coverLetter: 'Testing object cleanup after database failure.',
          uploadSessionId: s5.sessionId,
        }),
      })
      assert.equal(r5.status, 500)
      assert.equal(mockS3.objects.has(s5.objectKey), false)
      assert.ok(mockS3.deletedKeys.includes(s5.objectKey))
    } finally {
      Application.create = originalCreate
    }
  })

  it('enforces download authorization for applicant, employer owner, admin, and unauthorized users', async () => {
    const sessRes = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'cv.pdf',
        mimeType: 'application/pdf',
        size: VALID_PDF_BUFFER.length,
      }),
    })
    const { data: sData } = await sessRes.json()
    const sDoc = await UploadSession.findOne({ sessionId: sData.sessionId })
    mockS3.objects.set(sDoc.objectKey, {
      body: VALID_PDF_BUFFER,
      contentType: 'application/pdf',
    })

    const applyRes = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        name: 'Seeker One',
        email: 'seeker1@test.dev',
        phone: '555-1111',
        coverLetter: 'Submitting application for download authorization verification.',
        uploadSessionId: sData.sessionId,
      }),
    })
    assert.equal(applyRes.status, 201)
    const { data: appData } = await applyRes.json()
    const applicationId = appData.application._id
    assert.equal(appData.application.resume.objectKey, undefined)

    // Applicant allowed (stream + signed-url)
    const applicantStream = await fetch(`${s3AppUrl}/api/applications/${applicationId}/resume`, {
      headers: { Cookie: seekerCookie },
    })
    assert.equal(applicantStream.status, 200)
    assert.equal(applicantStream.headers.get('x-content-type-options'), 'nosniff')

    // Employer allowed (signed-url mode)
    const employerSigned = await fetch(
      `${s3AppUrl}/api/applications/${applicationId}/resume?mode=signed-url`,
      { headers: { Cookie: employerCookie } }
    )
    assert.equal(employerSigned.status, 200)
    const signedBody = await employerSigned.json()
    assert.ok(signedBody.data.downloadUrl.startsWith('https://mock-r2.example.com/private-bucket/'))

    // Admin allowed
    const adminStream = await fetch(`${s3AppUrl}/api/applications/${applicationId}/resume`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(adminStream.status, 200)

    // Other seeker denied
    const unauthStream = await fetch(`${s3AppUrl}/api/applications/${applicationId}/resume`, {
      headers: { Cookie: otherSeekerCookie },
    })
    assert.equal(unauthStream.status, 403)
  })

  it('shares rate-limit counters across multiple instances (mocked shared Redis) and isolates limiter namespaces', async () => {
    const sharedRedisState = new Map()
    const storeFactory = (prefix) => createSharedFakeRedisStore(prefix, sharedRedisState)

    const instance1 = createRateLimiters({
      windowMs: 60_000,
      apiMax: 10,
      authMax: 2,
      uploadMax: 2,
      storeFactory,
    })
    const instance2 = createRateLimiters({
      windowMs: 60_000,
      apiMax: 10,
      authMax: 2,
      uploadMax: 2,
      storeFactory,
    })
    assert.equal(instance1.mode, 'redis')
    assert.equal(instance2.mode, 'redis')

    const makeApp = (limiters) => {
      const a = express()
      a.use('/api', limiters.apiLimiter)
      a.post('/api/auth/login', limiters.authLimiter, (_req, res) => res.json({ ok: true }))
      a.post('/api/uploads/resume-session', limiters.uploadLimiter, (_req, res) => res.json({ ok: true }))
      a.use(errorHandler)
      return a
    }

    const s1 = await new Promise((r) => {
      const srv = makeApp(instance1).listen(0, '127.0.0.1', () => r(srv))
    })
    const s2 = await new Promise((r) => {
      const srv = makeApp(instance2).listen(0, '127.0.0.1', () => r(srv))
    })

    try {
      const u1 = `http://127.0.0.1:${s1.address().port}`
      const u2 = `http://127.0.0.1:${s2.address().port}`

      const res1 = await fetch(`${u1}/api/auth/login`, { method: 'POST' })
      const res2 = await fetch(`${u2}/api/auth/login`, { method: 'POST' })
      const res3 = await fetch(`${u1}/api/auth/login`, { method: 'POST' })

      assert.equal(res1.status, 200)
      assert.equal(res2.status, 200)
      assert.equal(res3.status, 429)

      // Different namespace (uploadLimiter uses rl:upload:) is NOT exhausted by authLimiter calls
      const upRes = await fetch(`${u2}/api/uploads/resume-session`, { method: 'POST' })
      assert.equal(upRes.status, 200)
    } finally {
      await Promise.all([
        new Promise((r) => s1.close(r)),
        new Promise((r) => s2.close(r)),
      ])
    }
  })

  it('applies deliberate Redis failure behavior: fails open for apiLimiter, fails closed 503 for auth/upload, and redacts Redis URIs', async () => {
    const failingLimiters = createRateLimiters({
      windowMs: 60_000,
      apiMax: 5,
      authMax: 5,
      uploadMax: 5,
      storeFactory: (prefix) => createFailingStore(prefix),
    })

    const failApp = express()
    failApp.use('/api', failingLimiters.apiLimiter)
    failApp.get('/api/jobs', (_req, res) => res.json({ ok: true }))
    failApp.post('/api/auth/login', failingLimiters.authLimiter, (_req, res) => res.json({ ok: true }))
    failApp.post('/api/uploads/resume-session', failingLimiters.uploadLimiter, (_req, res) =>
      res.json({ ok: true })
    )
    failApp.use(errorHandler)

    const srv = await new Promise((r) => {
      const s = failApp.listen(0, '127.0.0.1', () => r(s))
    })

    try {
      const url = `http://127.0.0.1:${srv.address().port}`

      const apiRes = await fetch(`${url}/api/jobs`)
      assert.equal(apiRes.status, 200)

      const authRes = await fetch(`${url}/api/auth/login`, { method: 'POST' })
      assert.equal(authRes.status, 503)

      const uploadRes = await fetch(`${url}/api/uploads/resume-session`, { method: 'POST' })
      assert.equal(uploadRes.status, 503)

      const redacted = redactString('rediss://default:secretToken123@us1.upstash.io:6379')
      assert.equal(redacted.includes('secretToken123'), false)
      assert.ok(logger)
    } finally {
      await new Promise((r) => srv.close(r))
    }
  })

  it('Priority 1: generates real AWS S3 & R2 pre-signed PUT URLs without zero-CRC32 checksums and matches requiredHeaders', async () => {
    const awsStorage = createStorageService({
      RESUME_STORAGE_PROVIDER: 's3',
      S3_BUCKET: 'jobnest-private',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'test-ak',
      S3_SECRET_ACCESS_KEY: 'test-sk',
      S3_UPLOAD_URL_EXPIRES_SECONDS: 300,
    })

    const awsResult = await awsStorage.createPresignedUploadUrl({
      objectKey: 'uploads-pending/sample.pdf',
      mimeType: 'application/pdf',
      size: 2048,
    })
    const awsUrl = new URL(awsResult.uploadUrl)
    assert.equal(awsUrl.searchParams.get('x-amz-checksum-crc32'), null)
    assert.equal(awsUrl.searchParams.get('x-amz-sdk-checksum-algorithm'), null)

    const signedHeaders = decodeURIComponent(
      awsUrl.searchParams.get('X-Amz-SignedHeaders') || ''
    ).split(';')
    assert.ok(signedHeaders.includes('x-amz-server-side-encryption'))
    assert.equal(awsResult.requiredHeaders['x-amz-server-side-encryption'], 'AES256')
    assert.equal(awsResult.requiredHeaders['Content-Type'], 'application/pdf')

    const r2Storage = createStorageService({
      RESUME_STORAGE_PROVIDER: 's3',
      S3_BUCKET: 'jobnest-r2-private',
      S3_REGION: 'auto',
      S3_ENDPOINT: 'https://acct123.r2.cloudflarestorage.com',
      S3_ACCESS_KEY_ID: 'test-ak',
      S3_SECRET_ACCESS_KEY: 'test-sk',
      S3_UPLOAD_URL_EXPIRES_SECONDS: 180,
    })
    const r2Result = await r2Storage.createPresignedUploadUrl({
      objectKey: 'uploads-pending/sample-r2.pdf',
      mimeType: 'application/pdf',
      size: 2048,
    })
    const r2Url = new URL(r2Result.uploadUrl)
    assert.equal(r2Url.origin, 'https://acct123.r2.cloudflarestorage.com')
    assert.equal(r2Url.searchParams.get('x-amz-checksum-crc32'), null)
    assert.equal(r2Result.requiredHeaders['x-amz-server-side-encryption'], 'AES256')
  })

  it('Academic Vercel setup: defaults prod/Vercel to GridFS, rejects local disk, makes Redis optional, and preserves local dev', () => {
    const validJwt = crypto.randomBytes(24).toString('hex')
    const validS3Fields = {
      RESUME_STORAGE_PROVIDER: 's3',
      S3_BUCKET: 'jobnest-private',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'test-ak',
      S3_SECRET_ACCESS_KEY: 'test-sk',
    }

    // Minimal production & Vercel configs work without S3 or Redis, defaulting to GridFS
    const minimalProd = validateEnv({
      NODE_ENV: 'production',
      MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
      JWT_SECRET: validJwt,
      CLIENT_URL: 'https://jobnest.example.com',
      TRUST_PROXY: '1',
    })
    assert.equal(minimalProd.RESUME_STORAGE_PROVIDER, 'gridfs')
    assert.equal(minimalProd.REDIS_URL, undefined)

    const minimalVercel = validateEnv({
      NODE_ENV: 'development',
      VERCEL: '1',
    })
    assert.equal(minimalVercel.RESUME_STORAGE_PROVIDER, 'gridfs')
    assert.equal(minimalVercel.IS_VERCEL, true)

    const minimalVercelTrue = validateEnv({
      NODE_ENV: 'development',
      VERCEL: 'true',
    })
    assert.equal(minimalVercelTrue.RESUME_STORAGE_PROVIDER, 'gridfs')
    assert.equal(minimalVercelTrue.IS_VERCEL, true)

    // Still rejects ephemeral local filesystem storage in production and Vercel
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: validJwt,
          CLIENT_URL: 'https://jobnest.example.com',
          TRUST_PROXY: '1',
          RESUME_STORAGE_PROVIDER: 'local',
        }),
      /RESUME_STORAGE_PROVIDER="local" is not allowed in production or Vercel environments/
    )

    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'development',
          VERCEL: '1',
          RESUME_STORAGE_PROVIDER: 'local',
        }),
      /RESUME_STORAGE_PROVIDER="local" is not allowed in production or Vercel environments/
    )

    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'development',
          VERCEL: 'true',
          RESUME_STORAGE_PROVIDER: 'local',
        }),
      /RESUME_STORAGE_PROVIDER="local" is not allowed in production or Vercel environments/
    )

    // Clear validation error when s3 is explicitly requested without S3 credentials
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: validJwt,
          CLIENT_URL: 'https://jobnest.example.com',
          TRUST_PROXY: '1',
          RESUME_STORAGE_PROVIDER: 's3',
        }),
      /Invalid S3 storage configuration: missing required variables/
    )

    // Invalid REDIS_URL protocol is still rejected
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'development',
          REDIS_URL: 'http://localhost:6379',
        }),
      /Invalid REDIS_URL/
    )

    // Optional S3 + optional Redis still accepted cleanly in production
    const prodWithS3Redis = validateEnv({
      NODE_ENV: 'production',
      MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
      JWT_SECRET: validJwt,
      CLIENT_URL: 'https://jobnest.example.com',
      TRUST_PROXY: '1',
      REDIS_URL: 'rediss://default:pass@upstash.example.com:6379',
      ...validS3Fields,
    })
    assert.equal(prodWithS3Redis.REDIS_URL, 'rediss://default:pass@upstash.example.com:6379')
    assert.equal(prodWithS3Redis.RESUME_STORAGE_PROVIDER, 's3')

    const devValid = validateEnv({ NODE_ENV: 'development' })
    assert.equal(devValid.REDIS_URL, undefined)
    assert.equal(devValid.RESUME_STORAGE_PROVIDER, 'local')

    // Production app boots cleanly without Redis or S3, defaulting to gridfs + memory rate limiting
    const prodBootCheck = spawnSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `
        import assert from 'node:assert/strict';
        const { env } = await import('./src/config/env.js');
        const { getRateLimiterMode } = await import('./src/middleware/rateLimit.middleware.js');
        const { default: prodApp } = await import('./src/app.js');
        assert.equal(env.RESUME_STORAGE_PROVIDER, 'gridfs');
        assert.equal(getRateLimiterMode(), 'memory');
        const s = prodApp.listen(0, '127.0.0.1', async () => {
          try {
            const r = await fetch('http://127.0.0.1:' + s.address().port + '/api/health/live');
            assert.equal(r.status, 200);
            assert.match(r.headers.get('strict-transport-security'), /max-age=31536000/);
          } finally {
            s.close();
          }
        });
        `,
      ],
      {
        cwd: new URL('..', import.meta.url),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest',
          JWT_SECRET: 'a'.repeat(32),
          CLIENT_URL: 'https://jobnest.example.com',
          TRUST_PROXY: '1',
          REDIS_URL: '',
          RESUME_STORAGE_PROVIDER: '',
          LOG_LEVEL: 'silent',
        },
        encoding: 'utf8',
      }
    )
    assert.equal(prodBootCheck.status, 0, prodBootCheck.stderr)
  })

  it('Priority 3 & 6: uses uploads-pending staging, promotes on apply, cleans up late rejections & expired orphans, and rejects missing/mismatched MIME', async () => {
    // Upload goes to uploads-pending/ prefix
    const sRes = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'staged.pdf',
        mimeType: 'application/pdf',
        size: VALID_PDF_BUFFER.length,
      }),
    })
    assert.equal(sRes.status, 201)
    const { data: sData } = await sRes.json()
    const pendingSession = await UploadSession.findOne({ sessionId: sData.sessionId })
    assert.ok(pendingSession.objectKey.startsWith('uploads-pending/'))

    // Priority 6: Missing ContentType in HeadObject is rejected and deleted
    mockS3.objects.set(pendingSession.objectKey, {
      body: VALID_PDF_BUFFER,
      contentType: undefined,
    })
    const missingMimeCheck = await mockS3.storage.verifyUploadedObject({
      objectKey: pendingSession.objectKey,
      expectedSize: VALID_PDF_BUFFER.length,
      expectedMimeType: 'application/pdf',
      extension: '.pdf',
    })
    assert.equal(missingMimeCheck.valid, false)
    assert.equal(mockS3.objects.has(pendingSession.objectKey), false)

    // Mismatched ContentType in HeadObject is rejected and deleted
    mockS3.objects.set(pendingSession.objectKey, {
      body: VALID_PDF_BUFFER,
      contentType: 'text/plain',
    })
    const badMimeCheck = await mockS3.storage.verifyUploadedObject({
      objectKey: pendingSession.objectKey,
      expectedSize: VALID_PDF_BUFFER.length,
      expectedMimeType: 'application/pdf',
      extension: '.pdf',
    })
    assert.equal(badMimeCheck.valid, false)
    assert.equal(mockS3.objects.has(pendingSession.objectKey), false)

    // Re-upload valid staged object, verify promotion to resumes/<filename> on apply
    mockS3.objects.set(pendingSession.objectKey, {
      body: VALID_PDF_BUFFER,
      contentType: 'application/pdf',
    })
    const okApply = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        name: 'Seeker One',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Applying to promote staged object safely to resumes.',
        uploadSessionId: sData.sessionId,
      }),
    })
    assert.equal(okApply.status, 201)
    const promotedKey = `resumes/${pendingSession.filename}`
    assert.equal(mockS3.objects.has(pendingSession.objectKey), false)
    assert.equal(mockS3.objects.has(promotedKey), true)

    // Late closed-job rejection cleans up newly staged object without touching committed application resumes
    const closedJob = await Job.create({
      employer: (await User.findOne({ role: USER_ROLES.EMPLOYER }))._id,
      title: 'Closing Soon Job',
      company: 'JobNest',
      location: 'Remote',
      type: 'Full Time',
      salary: '$120,000',
      description: 'Will close after upload session creation.',
      requirements: ['Node.js'],
      status: JOB_STATUSES.OPEN,
    })
    const lateRes = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        jobId: closedJob._id.toString(),
        fileName: 'late.pdf',
        mimeType: 'application/pdf',
        size: VALID_PDF_BUFFER.length,
      }),
    })
    const { data: lateData } = await lateRes.json()
    const lateDoc = await UploadSession.findOne({ sessionId: lateData.sessionId })
    mockS3.objects.set(lateDoc.objectKey, {
      body: VALID_PDF_BUFFER,
      contentType: 'application/pdf',
    })
    await Job.updateOne({ _id: closedJob._id }, { $set: { status: JOB_STATUSES.CLOSED } })

    const lateApply = await fetch(`${s3AppUrl}/api/jobs/${closedJob._id}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        name: 'Seeker One',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Submitting after job closed late.',
        uploadSessionId: lateData.sessionId,
      }),
    })
    assert.equal(lateApply.status, 400)
    assert.equal(mockS3.objects.has(lateDoc.objectKey), false)
    assert.equal(mockS3.objects.has(promotedKey), true)

    // Abandoned expired upload cleanup: idempotent, concurrent-safe, and never deletes objects referenced by Application
    const abandonedKey = 'uploads-pending/abandoned-file.pdf'
    mockS3.objects.set(abandonedKey, {
      body: VALID_PDF_BUFFER,
      contentType: 'application/pdf',
    })
    await UploadSession.create({
      sessionId: 'e'.repeat(64),
      applicant: (await User.findOne({ email: 'seeker2@test.dev' }))._id,
      job: openJobId,
      objectKey: abandonedKey,
      filename: 'abandoned-file.pdf',
      originalName: 'abandoned.pdf',
      mimeType: 'application/pdf',
      extension: '.pdf',
      size: VALID_PDF_BUFFER.length,
      status: 'pending',
      expiresAt: new Date(Date.now() - 10_000),
    })
    // Also seed a session whose objectKey matches an existing Application (must be protected)
    await UploadSession.create({
      sessionId: 'f'.repeat(64),
      applicant: (await User.findOne({ email: 'seeker1@test.dev' }))._id,
      job: openJobId,
      objectKey: promotedKey,
      filename: pendingSession.filename,
      originalName: 'staged.pdf',
      mimeType: 'application/pdf',
      extension: '.pdf',
      size: VALID_PDF_BUFFER.length,
      status: 'failed',
      expiresAt: new Date(Date.now() - 10_000),
    })

    const [sweep1, sweep2] = await Promise.all([
      cleanupAbandonedUploads({ storage: mockS3.storage }),
      cleanupAbandonedUploads({ storage: mockS3.storage }),
    ])
    assert.equal(sweep1.deleted + sweep2.deleted, 1)
    assert.equal(sweep1.protectedSkipped + sweep2.protectedSkipped, 1)
    assert.equal(mockS3.objects.has(abandonedKey), false)
    assert.equal(mockS3.objects.has(promotedKey), true)
  })

  it('Priority 4: enforces bounded offline queue config, reconnect recovery, and timeout/outage handling', async () => {
    const client = createRedisClient('redis://127.0.0.1:6399')
    // Prevent real background reconnect noise after reading options
    client.disconnect()
    assert.equal(client.options.enableOfflineQueue, true)
    assert.equal(client.options.maxRetriesPerRequest, 1)
    assert.equal(client.options.connectTimeout, 3000)
    assert.equal(client.options.commandTimeout, 2500)

    // Bounded queue guard triggers fail-closed 503 when queue hits MAX_REDIS_OFFLINE_QUEUE
    const saturatedFakeClient = {
      status: 'reconnecting',
      commandQueue: new Array(MAX_REDIS_OFFLINE_QUEUE),
      call: async () => ['1', '60000'],
    }
    assert.equal(isRedisClientOverloadedOrClosed(saturatedFakeClient), true)

    let failPhase = true
    const recoverableBacking = new Map()
    const recoverableLimiters = createRateLimiters({
      windowMs: 60_000,
      apiMax: 5,
      authMax: 5,
      uploadMax: 5,
      storeFactory: (prefix) => ({
        localKeys: false,
        prefix,
        async init() {},
        async increment(key) {
          if (failPhase) {
            throw new Error('Connection timeout')
          }
          const next = (recoverableBacking.get(`${prefix}${key}`) || 0) + 1
          recoverableBacking.set(`${prefix}${key}`, next)
          return { totalHits: next, resetTime: new Date(Date.now() + 60_000) }
        },
        async decrement() {},
        async resetKey() {},
      }),
    })

    const recApp = express()
    recApp.use('/api', recoverableLimiters.apiLimiter)
    recApp.post('/api/auth/login', recoverableLimiters.authLimiter, (_req, res) =>
      res.json({ ok: true })
    )
    recApp.use(errorHandler)

    const srv = await new Promise((r) => {
      const s = recApp.listen(0, '127.0.0.1', () => r(s))
    })
    try {
      const url = `http://127.0.0.1:${srv.address().port}`
      const duringOutage = await fetch(`${url}/api/auth/login`, { method: 'POST' })
      assert.equal(duringOutage.status, 503)

      // Once Redis reconnects, requests recover automatically
      failPhase = false
      const afterReconnect = await fetch(`${url}/api/auth/login`, { method: 'POST' })
      assert.equal(afterReconnect.status, 200)
    } finally {
      await new Promise((r) => srv.close(r))
    }
  })

  it('Priority 5 & 7: supports transient S3 outage retry without burning valid sessions, rejects concurrent double submit, and validates download mode query', async () => {
    const sessRes = await fetch(`${s3AppUrl}/api/uploads/resume-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        jobId: openJobId,
        fileName: 'retry-cv.pdf',
        mimeType: 'application/pdf',
        size: VALID_PDF_BUFFER.length,
      }),
    })
    const { data: sData } = await sessRes.json()
    const sDoc = await UploadSession.findOne({ sessionId: sData.sessionId })
    mockS3.objects.set(sDoc.objectKey, {
      body: VALID_PDF_BUFFER,
      contentType: 'application/pdf',
    })

    // Simulate transient 503 from S3 HeadObject/Verify
    const origVerify = mockS3.storage.verifyUploadedObject.bind(mockS3.storage)
    mockS3.storage.verifyUploadedObject = async () => {
      throw new Error('Transient S3 503 ServiceUnavailable')
    }

    const transientFailRes = await fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
      body: JSON.stringify({
        name: 'Seeker One',
        email: 'seeker1@test.dev',
        phone: '555-1234',
        coverLetter: 'Submitting during transient S3 outage.',
        uploadSessionId: sData.sessionId,
      }),
    })
    assert.equal(transientFailRes.status, 503)

    // Session reverted cleanly to pending and S3 object was NOT deleted
    const revertedDoc = await UploadSession.findOne({ sessionId: sData.sessionId })
    assert.equal(revertedDoc.status, 'pending')
    assert.equal(mockS3.objects.has(sDoc.objectKey), true)

    // Restore S3 verification and test concurrent double-submit
    mockS3.storage.verifyUploadedObject = origVerify
    const [rA, rB] = await Promise.all([
      fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
        body: JSON.stringify({
          name: 'Seeker One',
          email: 'seeker1@test.dev',
          phone: '555-1234',
          coverLetter: 'Concurrent attempt A submitting valid session.',
          uploadSessionId: sData.sessionId,
        }),
      }),
      fetch(`${s3AppUrl}/api/jobs/${openJobId}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
        body: JSON.stringify({
          name: 'Seeker One',
          email: 'seeker1@test.dev',
          phone: '555-1234',
          coverLetter: 'Concurrent attempt B submitting same session.',
          uploadSessionId: sData.sessionId,
        }),
      }),
    ])
    const statuses = [rA.status, rB.status].sort()
    assert.deepEqual(statuses, [201, 409])
    assert.equal(await Application.countDocuments({ job: openJobId }), 1)

    const createdApp = await Application.findOne({ job: openJobId }).lean()

    // Priority 7: Valid & invalid download mode query checks
    const explicitStream = await fetch(
      `${s3AppUrl}/api/applications/${createdApp._id}/resume?mode=stream`,
      { headers: { Cookie: seekerCookie } }
    )
    assert.equal(explicitStream.status, 200)

    const explicitSigned = await fetch(
      `${s3AppUrl}/api/applications/${createdApp._id}/resume?mode=signed-url`,
      { headers: { Cookie: employerCookie } }
    )
    assert.equal(explicitSigned.status, 200)

    const invalidMode = await fetch(
      `${s3AppUrl}/api/applications/${createdApp._id}/resume?mode=public-url`,
      { headers: { Cookie: seekerCookie } }
    )
    assert.equal(invalidMode.status, 400)
  })

  it('Academic GridFS storage: uploads validated multipart resumes privately to MongoDB GridFS, streams authorized downloads, and cleans up failures', async () => {
    const mongooseModule = (await import('mongoose')).default
    const gridfsStorage = createStorageService({ RESUME_STORAGE_PROVIDER: 'gridfs' })
    const uploadController = createUploadController(gridfsStorage)
    const appController = createApplicationController(gridfsStorage)

    const gridApp = express()
    gridApp.use(cookieParser())
    gridApp.use(express.json({ limit: '1mb' }))
    gridApp.post(
      '/api/uploads/resume-session',
      authenticate,
      authorize(USER_ROLES.JOB_SEEKER),
      validateBody(createUploadSessionSchema),
      uploadController.createResumeUploadSession
    )
    gridApp.post(
      '/api/jobs/:jobId/apply',
      authenticate,
      authorize(USER_ROLES.JOB_SEEKER),
      validateParams(applyJobParamSchema),
      uploadResume,
      validateUploadedResume,
      appController.applyToJob
    )
    gridApp.get(
      '/api/applications/:id/resume',
      authenticate,
      validateParams(applicationIdParamSchema),
      validateQuery(downloadResumeQuerySchema),
      appController.downloadApplicationResume
    )
    gridApp.use(errorHandler)

    let gridServer
    let gridUrl
    await new Promise((resolve) => {
      gridServer = gridApp.listen(0, '127.0.0.1', () => {
        gridUrl = `http://127.0.0.1:${gridServer.address().port}`
        resolve()
      })
    })

    try {
      // 1. Session endpoint signals direct_multipart for GridFS
      const sessionRes = await fetch(`${gridUrl}/api/uploads/resume-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: seekerCookie },
        body: JSON.stringify({
          jobId: openJobId,
          fileName: 'academic-cv.pdf',
          mimeType: 'application/pdf',
          size: VALID_PDF_BUFFER.length,
        }),
      })
      assert.equal(sessionRes.status, 200)
      const sessionJson = await sessionRes.json()
      assert.equal(sessionJson.data.mode, 'direct_multipart')

      // 2. Spoofed PDF signature is rejected before writing to GridFS
      const badForm = new FormData()
      badForm.append('name', 'GridFS Seeker')
      badForm.append('email', 'gridfs@test.dev')
      badForm.append('phone', '555-9999')
      badForm.append('coverLetter', 'Testing GridFS signature validation.')
      badForm.append(
        'resume',
        new Blob([Buffer.from('NOT-A-REAL-PDF')], { type: 'application/pdf' }),
        'spoof.pdf'
      )
      const badRes = await fetch(`${gridUrl}/api/jobs/${openJobId}/apply`, {
        method: 'POST',
        headers: { Cookie: seekerCookie },
        body: badForm,
      })
      assert.equal(badRes.status, 400)
      assert.equal(await mongooseModule.connection.db.collection('resumes.files').countDocuments(), 0)

      // 3. Valid multipart resume uploads privately to GridFS and hides objectKey/path in JSON
      const goodForm = new FormData()
      goodForm.append('name', 'GridFS Seeker')
      goodForm.append('email', 'gridfs@test.dev')
      goodForm.append('phone', '555-9999')
      goodForm.append('coverLetter', 'Valid GridFS application for academic deployment.')
      goodForm.append(
        'resume',
        new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }),
        'academic-cv.pdf'
      )
      const applyRes = await fetch(`${gridUrl}/api/jobs/${openJobId}/apply`, {
        method: 'POST',
        headers: { Cookie: seekerCookie },
        body: goodForm,
      })
      assert.equal(applyRes.status, 201)
      const applyJson = await applyRes.json()
      const createdApp = applyJson.data.application
      assert.equal(createdApp.resume.storageProvider, 'gridfs')
      assert.equal('objectKey' in createdApp.resume, false)
      assert.equal('path' in createdApp.resume, false)
      assert.equal(await mongooseModule.connection.db.collection('resumes.files').countDocuments(), 1)

      // 4. Unauthorized user receives 403; applicant & employer receive streamed PDF
      const forbiddenRes = await fetch(`${gridUrl}/api/applications/${createdApp._id}/resume`, {
        headers: { Cookie: otherSeekerCookie },
      })
      assert.equal(forbiddenRes.status, 403)

      const employerDownload = await fetch(`${gridUrl}/api/applications/${createdApp._id}/resume`, {
        headers: { Cookie: employerCookie },
      })
      assert.equal(employerDownload.status, 200)
      assert.match(employerDownload.headers.get('content-disposition'), /attachment; filename="academic-cv\.pdf"/)
      assert.equal(employerDownload.headers.get('x-content-type-options'), 'nosniff')
      const downloadedBuf = Buffer.from(await employerDownload.arrayBuffer())
      assert.equal(downloadedBuf.equals(VALID_PDF_BUFFER), true)

      // 5. Duplicate application does not leave orphan GridFS files
      const dupForm = new FormData()
      dupForm.append('name', 'GridFS Seeker')
      dupForm.append('email', 'gridfs@test.dev')
      dupForm.append('phone', '555-9999')
      dupForm.append('coverLetter', 'Duplicate application should not leave GridFS file.')
      dupForm.append(
        'resume',
        new Blob([VALID_PDF_BUFFER], { type: 'application/pdf' }),
        'dup.pdf'
      )
      const dupRes = await fetch(`${gridUrl}/api/jobs/${openJobId}/apply`, {
        method: 'POST',
        headers: { Cookie: seekerCookie },
        body: dupForm,
      })
      assert.equal(dupRes.status, 409)
      assert.equal(await mongooseModule.connection.db.collection('resumes.files').countDocuments(), 1)

      // 6. deleteResume removes the GridFS file & chunks cleanly
      const storedDoc = await Application.findById(createdApp._id).lean()
      await gridfsStorage.deleteResume(storedDoc.resume)
      assert.equal(await mongooseModule.connection.db.collection('resumes.files').countDocuments(), 0)
      assert.equal(await mongooseModule.connection.db.collection('resumes.chunks').countDocuments(), 0)
    } finally {
      await mongooseModule.connection.db.collection('resumes.files').deleteMany({}).catch(() => {})
      await mongooseModule.connection.db.collection('resumes.chunks').deleteMany({}).catch(() => {})
      await new Promise((resolve) => gridServer.close(resolve))
    }
  })
})
