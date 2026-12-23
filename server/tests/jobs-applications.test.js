import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex')
}
process.env.RATE_LIMIT_UPLOAD_MAX = process.env.RATE_LIMIT_UPLOAD_MAX || '100'
process.env.RATE_LIMIT_AUTH_MAX = process.env.RATE_LIMIT_AUTH_MAX || '100'

const { default: app } = await import('../src/app.js')
const { connectDB, disconnectDB } = await import('../src/config/db.js')
const { User, USER_ROLES } = await import('../src/models/User.js')
const { Job } = await import('../src/models/Job.js')
const { Application } = await import('../src/models/Application.js')
const { RESUME_UPLOAD_ROOT, MAX_RESUME_SIZE_BYTES } = await import('../src/utils/fileSecurity.js')

let server
let baseUrl

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header')
  return setCookieHeader.split(';')[0]
}

/**
 * Builds a minimal valid ZIP archive buffer from `{ name, content }` entries.
 */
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
    localHeader.writeUInt16LE(8, 8) // deflate
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(0, 14)
    localHeader.writeUInt32LE(compressedBuf.length, 18)
    localHeader.writeUInt32LE(rawBuf.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, compressedBuf)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0, 8)
    centralHeader.writeUInt16LE(8, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(0, 16)
    centralHeader.writeUInt32LE(compressedBuf.length, 20)
    centralHeader.writeUInt32LE(rawBuf.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + compressedBuf.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

function createValidPdfBuffer() {
  return Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8')
}

function createValidDocxBuffer() {
  return buildZipBuffer([
    {
      name: '[Content_Types].xml',
      content: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    },
    {
      name: 'word/document.xml',
      content: '<?xml version="1.0" encoding="UTF-8"?><w:document><w:body><w:p><w:r><w:t>Resume</w:t></w:r></w:p></w:body></w:document>',
    },
  ])
}

function createGenericZipBuffer() {
  return buildZipBuffer([
    {
      name: 'notes.txt',
      content: 'This is a plain zip archive, not a DOCX document.',
    },
  ])
}

async function createAndLoginUser({ name, email, role }) {
  const password = 'Password123!'
  const user = await User.create({ name, email, password, role })
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  assert.equal(res.status, 200)
  return {
    user,
    cookie: extractCookiePair(res.headers.get('set-cookie')),
  }
}

async function listUploadedResumeFiles() {
  try {
    return await fs.readdir(RESUME_UPLOAD_ROOT)
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
}

async function clearUploadedResumeFiles() {
  const files = await listUploadedResumeFiles()
  await Promise.all(files.map((f) => fs.unlink(path.join(RESUME_UPLOAD_ROOT, f))))
}

function buildApplicationFormData({
  name = 'Seeker Candidate',
  email = 'candidate@example.com',
  phone = '+8801711111111',
  coverLetter = 'I am excited to apply for this engineering role with relevant experience.',
  fileBuffer,
  filename = 'resume.pdf',
  mimeType = 'application/pdf',
} = {}) {
  const formData = new FormData()
  formData.append('name', name)
  formData.append('email', email)
  formData.append('phone', phone)
  formData.append('coverLetter', coverLetter)

  if (fileBuffer !== undefined) {
    const blob = new Blob([fileBuffer], { type: mimeType })
    formData.append('resume', blob, filename)
  }

  return formData
}

describe('Phase 3 Jobs & Applications API', () => {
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
    await clearUploadedResumeFiles()
  })

  after(async () => {
    await clearUploadedResumeFiles()
    await Application.deleteMany({})
    await Job.deleteMany({})
    await User.deleteMany({})
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
    await disconnectDB()
  })

  it('supports job creation, ownership rules, admin featured control, and safe job archiving', async () => {
    const employer1 = await createAndLoginUser({
      name: 'Employer One',
      email: 'emp1@example.com',
      role: USER_ROLES.EMPLOYER,
    })
    const employer2 = await createAndLoginUser({
      name: 'Employer Two',
      email: 'emp2@example.com',
      role: USER_ROLES.EMPLOYER,
    })
    const seeker = await createAndLoginUser({
      name: 'Seeker One',
      email: 'seeker1@example.com',
      role: USER_ROLES.JOB_SEEKER,
    })
    const seeker2 = await createAndLoginUser({
      name: 'Seeker Two',
      email: 'seeker2@example.com',
      role: USER_ROLES.JOB_SEEKER,
    })
    const admin = await createAndLoginUser({
      name: 'Admin User',
      email: 'admin@example.com',
      role: USER_ROLES.ADMIN,
    })

    // Unauthenticated & job_seeker blocked from creating jobs
    const unauthCreate = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    assert.equal(unauthCreate.status, 401)

    const seekerCreate = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: seeker.cookie },
      body: JSON.stringify({
        title: 'Backend Engineer',
        company: 'Acme',
        location: 'Dhaka',
        type: 'Full Time',
        salary: '$1000 - $1500',
        description: 'Build reliable backend APIs with Node and MongoDB.',
      }),
    })
    assert.equal(seekerCreate.status, 403)

    // Employer cannot set featured status
    const featuredAttempt = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: employer1.cookie },
      body: JSON.stringify({
        title: 'Backend Engineer',
        company: 'Acme',
        location: 'Dhaka',
        type: 'Full Time',
        salary: '$1000 - $1500',
        description: 'Build reliable backend APIs with Node and MongoDB.',
        featured: true,
      }),
    })
    assert.equal(featuredAttempt.status, 403)

    // Employer creates valid job
    const createRes = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: employer1.cookie },
      body: JSON.stringify({
        title: 'Backend Engineer',
        company: 'Acme',
        location: 'Dhaka, Bangladesh',
        type: 'Full Time',
        salary: '$1000 - $1500',
        description: 'Build reliable backend APIs with Node and MongoDB.',
        requirements: ['Node.js', 'MongoDB'],
      }),
    })
    const createBody = await createRes.json()
    assert.equal(createRes.status, 201)
    assert.equal(createBody.data.job.featured, false)
    const jobId = createBody.data.job._id

    // Cross-employer update/delete blocked (403)
    const crossUpdate = await fetch(`${baseUrl}/api/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: employer2.cookie },
      body: JSON.stringify({ title: 'Hijacked Title' }),
    })
    assert.equal(crossUpdate.status, 403)

    const crossDelete = await fetch(`${baseUrl}/api/jobs/${jobId}`, {
      method: 'DELETE',
      headers: { Cookie: employer2.cookie },
    })
    assert.equal(crossDelete.status, 403)

    // Owner cannot set featured on update
    const ownerFeaturedUpdate = await fetch(`${baseUrl}/api/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: employer1.cookie },
      body: JSON.stringify({ featured: true }),
    })
    assert.equal(ownerFeaturedUpdate.status, 403)

    // Admin can set featured status
    const adminUpdate = await fetch(`${baseUrl}/api/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
      body: JSON.stringify({ featured: true }),
    })
    const adminUpdateBody = await adminUpdate.json()
    assert.equal(adminUpdate.status, 200)
    assert.equal(adminUpdateBody.data.job.featured, true)

    // Seeker applies with valid PDF so we verify archiving preserves application & resume file
    const pdfBytes = createValidPdfBuffer()
    const applyRes = await fetch(`${baseUrl}/api/jobs/${jobId}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({ fileBuffer: pdfBytes }),
    })
    const applyBody = await applyRes.json()
    assert.equal(applyRes.status, 201)
    const applicationId = applyBody.data.application._id
    assert.equal((await listUploadedResumeFiles()).length, 1)

    // Owner deletes job -> archives job while preserving applications and resume files
    const deleteRes = await fetch(`${baseUrl}/api/jobs/${jobId}`, {
      method: 'DELETE',
      headers: { Cookie: employer1.cookie },
    })
    const deleteBody = await deleteRes.json()
    assert.equal(deleteRes.status, 200)
    assert.equal(deleteBody.data.job.status, 'archived')
    assert.ok(deleteBody.data.job.archivedAt)
    assert.equal(deleteBody.data.preservedApplicationsCount, 1)

    // Archived job is hidden from public job listings and public job details
    const publicListRes = await fetch(`${baseUrl}/api/jobs`)
    const publicListBody = await publicListRes.json()
    assert.equal(publicListRes.status, 200)
    assert.equal(publicListBody.data.jobs.length, 0)

    const archivedFilterRes = await fetch(`${baseUrl}/api/jobs?status=archived`)
    assert.equal(archivedFilterRes.status, 400)

    const publicDetailRes = await fetch(`${baseUrl}/api/jobs/${jobId}`)
    assert.equal(publicDetailRes.status, 404)

    // Archived job cannot be modified via PATCH
    const archivedUpdateRes = await fetch(`${baseUrl}/api/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: employer1.cookie },
      body: JSON.stringify({ title: 'Updated Archived Title' }),
    })
    assert.equal(archivedUpdateRes.status, 400)

    // New applications to archived job are rejected and newly uploaded file is cleaned up
    const applyArchivedRes = await fetch(`${baseUrl}/api/jobs/${jobId}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker2.cookie },
      body: buildApplicationFormData({ fileBuffer: createValidPdfBuffer() }),
    })
    assert.equal(applyArchivedRes.status, 400)

    // Existing application and resume file remain intact and accessible
    assert.equal(await Application.countDocuments({ job: jobId }), 1)
    assert.equal((await listUploadedResumeFiles()).length, 1)

    const ownerAppsRes = await fetch(`${baseUrl}/api/jobs/${jobId}/applications`, {
      headers: { Cookie: employer1.cookie },
    })
    const ownerAppsBody = await ownerAppsRes.json()
    assert.equal(ownerAppsRes.status, 200)
    assert.equal(ownerAppsBody.data.applications.length, 1)

    const downloadRes = await fetch(`${baseUrl}/api/applications/${applicationId}/resume`, {
      headers: { Cookie: employer1.cookie },
    })
    assert.equal(downloadRes.status, 200)
    const downloadedBuf = Buffer.from(await downloadRes.arrayBuffer())
    assert.equal(downloadedBuf.equals(pdfBytes), true)

    // Admin can archive any employer's job
    const secondJobRes = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: employer1.cookie },
      body: JSON.stringify({
        title: 'DevOps Engineer',
        company: 'Acme',
        location: 'Remote',
        type: 'Remote',
        salary: '$1100 - $1600',
        description: 'Manage CI/CD pipelines and container infrastructure.',
      }),
    })
    const secondJobId = (await secondJobRes.json()).data.job._id
    const adminArchiveRes = await fetch(`${baseUrl}/api/jobs/${secondJobId}`, {
      method: 'DELETE',
      headers: { Cookie: admin.cookie },
    })
    const adminArchiveBody = await adminArchiveRes.json()
    assert.equal(adminArchiveRes.status, 200)
    assert.equal(adminArchiveBody.data.job.status, 'archived')
  })

  it('supports public job listing, filtering, pagination, and rejects invalid query params', async () => {
    const employer = await createAndLoginUser({
      name: 'Employer',
      email: 'filter-emp@example.com',
      role: USER_ROLES.EMPLOYER,
    })

    await Job.create([
      {
        title: 'Frontend Developer',
        company: 'Google',
        location: 'Dhaka, Bangladesh',
        type: 'Full Time',
        salary: '$800 - $1200',
        description: 'React and TypeScript UI development role.',
        featured: true,
        employer: employer.user._id,
      },
      {
        title: 'UI/UX Designer',
        company: 'Microsoft',
        location: 'Remote',
        type: 'Remote',
        salary: '$700 - $1000',
        description: 'Design modern web and mobile user interfaces.',
        featured: false,
        employer: employer.user._id,
      },
      {
        title: 'Node Backend Developer',
        company: 'Amazon',
        location: 'Chittagong, Bangladesh',
        type: 'Contract',
        salary: '$900 - $1300',
        description: 'Build scalable Express APIs and services.',
        featured: false,
        employer: employer.user._id,
      },
    ])

    // Pagination page=1, limit=2
    const page1Res = await fetch(`${baseUrl}/api/jobs?page=1&limit=2`)
    const page1Body = await page1Res.json()
    assert.equal(page1Res.status, 200)
    assert.equal(page1Body.data.jobs.length, 2)
    assert.equal(page1Body.data.pagination.total, 3)
    assert.equal(page1Body.data.pagination.totalPages, 2)
    assert.equal(page1Body.data.pagination.hasNextPage, true)

    // Filter by search & type & featured
    const searchRes = await fetch(`${baseUrl}/api/jobs?search=Google&type=Full%20Time&featured=true`)
    const searchBody = await searchRes.json()
    assert.equal(searchRes.status, 200)
    assert.equal(searchBody.data.jobs.length, 1)
    assert.equal(searchBody.data.jobs[0].title, 'Frontend Developer')

    // Filter by location
    const locRes = await fetch(`${baseUrl}/api/jobs?location=Chittagong`)
    const locBody = await locRes.json()
    assert.equal(locRes.status, 200)
    assert.equal(locBody.data.jobs.length, 1)
    assert.equal(locBody.data.jobs[0].company, 'Amazon')

    // Invalid query params rejected with 400
    const badPage = await fetch(`${baseUrl}/api/jobs?page=0`)
    assert.equal(badPage.status, 400)

    const badLimit = await fetch(`${baseUrl}/api/jobs?limit=999`)
    assert.equal(badLimit.status, 400)

    const badType = await fetch(`${baseUrl}/api/jobs?type=Freelance`)
    assert.equal(badType.status, 400)

    // Invalid job ID param rejected with 400
    const badId = await fetch(`${baseUrl}/api/jobs/not-a-valid-id`)
    assert.equal(badId.status, 400)
  })

  it('validates resume files, cleans up on failure, and blocks duplicate/closed/non-seeker applications', async () => {
    const employer = await createAndLoginUser({
      name: 'Employer',
      email: 'app-emp@example.com',
      role: USER_ROLES.EMPLOYER,
    })
    const seeker = await createAndLoginUser({
      name: 'Seeker',
      email: 'app-seeker@example.com',
      role: USER_ROLES.JOB_SEEKER,
    })

    const openJob = await Job.create({
      title: 'React Developer',
      company: 'Tech Solutions',
      location: 'Dhaka',
      type: 'Full Time',
      salary: '$800 - $1200',
      description: 'Build reusable React components and integrate REST APIs.',
      status: 'open',
      employer: employer.user._id,
    })

    const closedJob = await Job.create({
      title: 'Closed Role',
      company: 'Tech Solutions',
      location: 'Dhaka',
      type: 'Full Time',
      salary: '$800 - $1200',
      description: 'This position has already closed to new applicants.',
      status: 'closed',
      employer: employer.user._id,
    })

    // Unauthenticated rejected
    const unauthApply = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      body: buildApplicationFormData({ fileBuffer: createValidPdfBuffer() }),
    })
    assert.equal(unauthApply.status, 401)

    // Employer account cannot apply (only job_seeker allowed)
    const employerApply = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: employer.cookie },
      body: buildApplicationFormData({ fileBuffer: createValidPdfBuffer() }),
    })
    assert.equal(employerApply.status, 403)

    // Missing resume rejected
    const missingResume = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({ fileBuffer: undefined }),
    })
    assert.equal(missingResume.status, 400)

    // Disallowed extension/MIME rejected
    const badExt = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        fileBuffer: Buffer.from('plain text'),
        filename: 'resume.txt',
        mimeType: 'text/plain',
      }),
    })
    assert.equal(badExt.status, 400)
    assert.equal((await listUploadedResumeFiles()).length, 0)

    // Spoofed PDF (plain text renamed to .pdf) rejected and cleaned up
    const spoofedPdf = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        fileBuffer: Buffer.from('<html><script>alert(1)</script></html>'),
        filename: 'evil.pdf',
        mimeType: 'application/pdf',
      }),
    })
    assert.equal(spoofedPdf.status, 400)
    assert.equal((await listUploadedResumeFiles()).length, 0)

    // Spoofed DOCX with PK\x03\x04 magic bytes only rejected and cleaned up
    const pkOnlySpoof = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        fileBuffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0xde, 0xad]),
        filename: 'fake-magic.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    })
    assert.equal(pkOnlySpoof.status, 400)
    assert.equal((await listUploadedResumeFiles()).length, 0)

    // Generic ZIP archive renamed to .docx (missing OOXML structure) rejected and cleaned up
    const genericZipSpoof = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        fileBuffer: createGenericZipBuffer(),
        filename: 'not-a-docx.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    })
    assert.equal(genericZipSpoof.status, 400)
    assert.equal((await listUploadedResumeFiles()).length, 0)

    // Oversized file > 5 MB rejected and cleaned up
    const oversizedBuffer = Buffer.concat([
      createValidPdfBuffer(),
      Buffer.alloc(MAX_RESUME_SIZE_BYTES + 1024, 0x41),
    ])
    const oversizedRes = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        fileBuffer: oversizedBuffer,
        filename: 'huge.pdf',
        mimeType: 'application/pdf',
      }),
    })
    assert.equal(oversizedRes.status, 400)
    assert.equal((await listUploadedResumeFiles()).length, 0)

    // Valid DOCX uploaded, but Zod body validation fails (short cover letter) -> file cleaned up
    const bodyValidationFail = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        coverLetter: 'short',
        fileBuffer: createValidDocxBuffer(),
        filename: '../traversal-attempt.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    })
    assert.equal(bodyValidationFail.status, 400)
    assert.equal((await listUploadedResumeFiles()).length, 0)

    // Closed job rejected and uploaded file cleaned up
    const closedRes = await fetch(`${baseUrl}/api/jobs/${closedJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        fileBuffer: createValidDocxBuffer(),
        filename: 'cv.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    })
    assert.equal(closedRes.status, 400)
    assert.equal((await listUploadedResumeFiles()).length, 0)

    // Successful DOCX application submission
    const okRes = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        fileBuffer: createValidDocxBuffer(),
        filename: '../../my-resume.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    })
    const okBody = await okRes.json()
    assert.equal(okRes.status, 201)
    assert.equal(okBody.success, true)
    assert.equal('path' in okBody.data.application.resume, false)
    assert.match(okBody.data.application.resume.filename, /^[0-9a-f-]+\.docx$/)
    assert.equal((await listUploadedResumeFiles()).length, 1)

    // Duplicate application rejected (409) and second uploaded file cleaned up
    const dupRes = await fetch(`${baseUrl}/api/jobs/${openJob._id}/apply`, {
      method: 'POST',
      headers: { Cookie: seeker.cookie },
      body: buildApplicationFormData({
        fileBuffer: createValidPdfBuffer(),
        filename: 'second.pdf',
        mimeType: 'application/pdf',
      }),
    })
    assert.equal(dupRes.status, 409)
    assert.equal((await listUploadedResumeFiles()).length, 1)
  })

  it('enforces application status permissions and secure resume downloads', async () => {
    const ownerEmployer = await createAndLoginUser({
      name: 'Owner Employer',
      email: 'owner-emp@example.com',
      role: USER_ROLES.EMPLOYER,
    })
    const otherEmployer = await createAndLoginUser({
      name: 'Other Employer',
      email: 'other-emp@example.com',
      role: USER_ROLES.EMPLOYER,
    })
    const applicant = await createAndLoginUser({
      name: 'Applicant Seeker',
      email: 'applicant@example.com',
      role: USER_ROLES.JOB_SEEKER,
    })
    const otherSeeker = await createAndLoginUser({
      name: 'Other Seeker',
      email: 'other-seeker@example.com',
      role: USER_ROLES.JOB_SEEKER,
    })

    const job = await Job.create({
      title: 'Full Stack Developer',
      company: 'JobNest Corp',
      location: 'Remote',
      type: 'Remote',
      salary: '$1200 - $1800',
      description: 'Work across React and Node.js backend services.',
      employer: ownerEmployer.user._id,
    })

    const pdfBytes = createValidPdfBuffer()
    const applyRes = await fetch(`${baseUrl}/api/jobs/${job._id}/apply`, {
      method: 'POST',
      headers: { Cookie: applicant.cookie },
      body: buildApplicationFormData({
        fileBuffer: pdfBytes,
        filename: 'applicant-cv.pdf',
        mimeType: 'application/pdf',
      }),
    })
    const applyBody = await applyRes.json()
    assert.equal(applyRes.status, 201)
    const applicationId = applyBody.data.application._id
    const storedFilename = applyBody.data.application.resume.filename

    // Static /uploads path is NOT publicly exposed
    const staticCheck = await fetch(`${baseUrl}/uploads/resumes/${storedFilename}`)
    assert.equal(staticCheck.status, 404)

    // Seeker views own applications
    const myAppsRes = await fetch(`${baseUrl}/api/applications/me`, {
      headers: { Cookie: applicant.cookie },
    })
    const myAppsBody = await myAppsRes.json()
    assert.equal(myAppsRes.status, 200)
    assert.equal(myAppsBody.data.applications.length, 1)

    // Owner employer views job applications; other employer blocked (403)
    const ownerAppsRes = await fetch(`${baseUrl}/api/jobs/${job._id}/applications`, {
      headers: { Cookie: ownerEmployer.cookie },
    })
    assert.equal(ownerAppsRes.status, 200)

    const otherAppsRes = await fetch(`${baseUrl}/api/jobs/${job._id}/applications`, {
      headers: { Cookie: otherEmployer.cookie },
    })
    assert.equal(otherAppsRes.status, 403)

    // Other employer & applicant cannot update status; owner employer can
    const seekerStatusUpdate = await fetch(`${baseUrl}/api/applications/${applicationId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: applicant.cookie },
      body: JSON.stringify({ status: 'shortlisted' }),
    })
    assert.equal(seekerStatusUpdate.status, 403)

    const otherEmpStatusUpdate = await fetch(`${baseUrl}/api/applications/${applicationId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: otherEmployer.cookie },
      body: JSON.stringify({ status: 'shortlisted' }),
    })
    assert.equal(otherEmpStatusUpdate.status, 403)

    const ownerStatusUpdate = await fetch(`${baseUrl}/api/applications/${applicationId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerEmployer.cookie },
      body: JSON.stringify({ status: 'shortlisted' }),
    })
    const ownerStatusBody = await ownerStatusUpdate.json()
    assert.equal(ownerStatusUpdate.status, 200)
    assert.equal(ownerStatusBody.data.application.status, 'shortlisted')

    // Resume download permissions & safe headers
    const unauthDownload = await fetch(`${baseUrl}/api/applications/${applicationId}/resume`)
    assert.equal(unauthDownload.status, 401)

    const otherSeekerDownload = await fetch(`${baseUrl}/api/applications/${applicationId}/resume`, {
      headers: { Cookie: otherSeeker.cookie },
    })
    assert.equal(otherSeekerDownload.status, 403)

    const otherEmpDownload = await fetch(`${baseUrl}/api/applications/${applicationId}/resume`, {
      headers: { Cookie: otherEmployer.cookie },
    })
    assert.equal(otherEmpDownload.status, 403)

    const ownerDownload = await fetch(`${baseUrl}/api/applications/${applicationId}/resume`, {
      headers: { Cookie: ownerEmployer.cookie },
    })
    assert.equal(ownerDownload.status, 200)
    assert.equal(ownerDownload.headers.get('x-content-type-options'), 'nosniff')
    assert.match(ownerDownload.headers.get('content-disposition'), /^attachment; filename="/)
    const downloadedBuf = Buffer.from(await ownerDownload.arrayBuffer())
    assert.equal(downloadedBuf.equals(pdfBytes), true)

    const applicantDownload = await fetch(`${baseUrl}/api/applications/${applicationId}/resume`, {
      headers: { Cookie: applicant.cookie },
    })
    assert.equal(applicantDownload.status, 200)
  })
})
