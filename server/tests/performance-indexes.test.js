import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import mongoose from 'mongoose'

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex')
}
process.env.RATE_LIMIT_API_MAX = process.env.RATE_LIMIT_API_MAX || '500'
process.env.RATE_LIMIT_AUTH_MAX = process.env.RATE_LIMIT_AUTH_MAX || '100'

const { default: app } = await import('../src/app.js')
const { connectDB, disconnectDB, getConnectionOptions } = await import('../src/config/db.js')
const { User, USER_ROLES } = await import('../src/models/User.js')
const { Job } = await import('../src/models/Job.js')
const { Application } = await import('../src/models/Application.js')
const { inspectAndMigrateIndexes } = await import('../src/scripts/syncIndexes.js')

let server
let baseUrl

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header')
  return setCookieHeader.split(';')[0]
}

function collectPlanStages(node) {
  if (!node) return []
  const stages = [node.stage]
  if (node.inputStage) stages.push(...collectPlanStages(node.inputStage))
  if (node.inputStages) node.inputStages.forEach((s) => stages.push(...collectPlanStages(s)))
  return stages
}

describe('Phase 5.2.2 MongoDB Index & Query Optimization', () => {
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
  })

  after(async () => {
    await Application.deleteMany({})
    await Job.deleteMany({})
    await User.deleteMany({})
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
    await disconnectDB()
  })

  it('configures safe connection pool defaults, disables autoIndex in production, and prevents duplicate listeners', async () => {
    const devOpts = getConnectionOptions()
    assert.equal(devOpts.maxPoolSize, 10)
    assert.equal(devOpts.minPoolSize, 0)
    assert.equal(devOpts.serverSelectionTimeoutMS, 5000)
    assert.equal(devOpts.connectTimeoutMS, 10000)
    assert.equal(devOpts.socketTimeoutMS, 45000)
    assert.equal(devOpts.maxIdleTimeMS, 60000)
    assert.equal(devOpts.autoIndex, true)

    // Calling connectDB repeatedly does not stack listeners
    await connectDB()
    await connectDB()
    assert.equal(mongoose.connection.listenerCount('error'), 1)
    assert.equal(mongoose.connection.listenerCount('disconnected'), 1)

    const prodCheck = spawnSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `
        import assert from 'node:assert/strict';
        const { getConnectionOptions } = await import('./src/config/db.js');
        const opts = getConnectionOptions();
        assert.equal(opts.maxPoolSize, 32);
        assert.equal(opts.minPoolSize, 2);
        assert.equal(opts.autoIndex, false);
        `,
      ],
      {
        cwd: new URL('..', import.meta.url),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb://127.0.0.1:27017/jobnest_prod_check',
          MONGO_MAX_POOL_SIZE: '32',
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
  })

  it('uses explicit projections, omits employer.email publicly, and validates max page bounds', async () => {
    const employer = await User.create({
      name: 'Acme Recruiter',
      email: 'private-recruiter@example.com',
      password: 'Password123!',
      role: USER_ROLES.EMPLOYER,
      profile: { companyName: 'Acme Corp' },
    })

    const empLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'private-recruiter@example.com', password: 'Password123!' }),
    })
    const empCookie = extractCookiePair(empLogin.headers.get('set-cookie'))

    const job = await Job.create({
      title: 'Backend Engineer',
      company: 'Acme Corp',
      location: 'Dhaka',
      type: 'Full Time',
      salary: '$1200 - $1600',
      description: 'Full detailed job description for backend role.',
      requirements: ['Node.js', 'MongoDB'],
      employer: employer._id,
    })

    // Public listJobs omits description, requirements, and employer.email
    const listRes = await fetch(`${baseUrl}/api/jobs`)
    const listBody = await listRes.json()
    assert.equal(listRes.status, 200)
    const listedJob = listBody.data.jobs[0]
    assert.equal('description' in listedJob, false)
    assert.equal('requirements' in listedJob, false)
    assert.equal('email' in listedJob.employer, false)
    assert.equal(listedJob.employer.name, 'Acme Recruiter')

    // Public getJobById keeps full description and requirements while omitting employer.email
    const detailRes = await fetch(`${baseUrl}/api/jobs/${job._id}`)
    const detailBody = await detailRes.json()
    assert.equal(detailRes.status, 200)
    assert.equal(detailBody.data.job.description, 'Full detailed job description for backend role.')
    assert.deepEqual(detailBody.data.job.requirements, ['Node.js', 'MongoDB'])
    assert.equal('email' in detailBody.data.job.employer, false)

    // Employer listing retains description and requirements for editing
    const empListRes = await fetch(`${baseUrl}/api/jobs/employer/me`, {
      headers: { Cookie: empCookie },
    })
    const empListBody = await empListRes.json()
    assert.equal(empListRes.status, 200)
    assert.equal(empListBody.data.jobs[0].description, 'Full detailed job description for backend role.')

    // Maximum page limit rejected
    const hugePageRes = await fetch(`${baseUrl}/api/jobs?page=1001`)
    assert.equal(hugePageRes.status, 400)
  })

  it('safely migrates legacy indexes in dry-run and apply modes without losing unique constraints or data', async () => {
    // Seed a record and simulate legacy Phase 5.2.1 Job indexes
    const employer = await User.create({
      name: 'Migration Employer',
      email: 'migrate@example.com',
      password: 'Password123!',
      role: USER_ROLES.EMPLOYER,
    })
    const job = await Job.create({
      title: 'Migrated Job',
      company: 'Acme',
      location: 'Remote',
      type: 'Remote',
      salary: '$1000',
      description: 'Testing controlled index migration safety.',
      employer: employer._id,
    })

    // Drop current non-unique Job indexes and recreate old legacy ones
    await Job.collection.dropIndexes()
    await Job.collection.createIndex({ status: 1, featured: 1, createdAt: -1 })
    await Job.collection.createIndex({ type: 1, status: 1 })
    await Job.collection.createIndex({ title: 1, company: 1, location: 1 })
    await Job.collection.createIndex({ employer: 1, createdAt: -1 })

    // Dry run identifies diff without mutating indexes
    const dryReport = await inspectAndMigrateIndexes({ apply: false })
    const jobDry = dryReport.find((r) => r.model === 'Job')
    assert.ok(jobDry.toDrop.includes('status_1_featured_1_createdAt_-1'))
    assert.ok(jobDry.toDrop.includes('type_1_status_1'))
    assert.ok(jobDry.toDrop.includes('title_1_company_1_location_1'))
    assert.equal(jobDry.dropped.length, 0)

    // Apply builds new indexes and safely removes obsolete non-unique ones
    const applyReport = await inspectAndMigrateIndexes({ apply: true })
    const jobApplied = applyReport.find((r) => r.model === 'Job')
    assert.ok(jobApplied.dropped.includes('status_1_featured_1_createdAt_-1'))
    assert.ok(jobApplied.dropped.includes('type_1_status_1'))
    assert.ok(jobApplied.dropped.includes('title_1_company_1_location_1'))

    // Unique indexes and existing records remain intact
    const userApplied = applyReport.find((r) => r.model === 'User')
    const appApplied = applyReport.find((r) => r.model === 'Application')
    const uploadSessionDry = dryReport.find((r) => r.model === 'UploadSession')
    const uploadSessionApplied = applyReport.find((r) => r.model === 'UploadSession')
    assert.ok(uploadSessionDry, 'UploadSession must be included in inspectAndMigrateIndexes')
    assert.ok(uploadSessionApplied, 'UploadSession must be included in apply migration report')
    assert.ok(userApplied.uniqueIndexesPreserved.includes('email_1'))
    assert.ok(appApplied.uniqueIndexesPreserved.includes('job_1_applicant_1'))
    assert.ok(uploadSessionApplied.uniqueIndexesPreserved.includes('sessionId_1'))

    const uploadSessionIndexes = await mongoose.connection
      .collection('uploadsessions')
      .indexes()
    const expiresTtlIdx = uploadSessionIndexes.find((idx) => idx.key?.expiresAt === 1)
    assert.ok(expiresTtlIdx, 'UploadSession TTL expiresAt index must be synced')
    assert.equal(expiresTtlIdx.expireAfterSeconds, 86400)
    assert.equal(await Job.countDocuments({ _id: job._id }), 1)
  })

  it('eliminates blocking SORT stages on optimized query patterns via IXSCAN', async () => {
    await Promise.all([User.syncIndexes(), Job.syncIndexes(), Application.syncIndexes()])

    const employers = []
    const seekers = []
    for (let i = 0; i < 10; i += 1) {
      employers.push(new mongoose.Types.ObjectId())
      seekers.push(new mongoose.Types.ObjectId())
    }

    const types = ['Full Time', 'Part Time', 'Remote', 'Contract', 'Internship']
    const statuses = ['open', 'open', 'open', 'closed', 'archived']
    const baseTime = Date.now() - 500 * 60000
    const jobDocs = []

    for (let i = 0; i < 500; i += 1) {
      jobDocs.push({
        _id: new mongoose.Types.ObjectId(),
        title: `Engineer ${i}`,
        company: `Company ${i % 10}`,
        location: i % 2 === 0 ? 'Dhaka, Bangladesh' : 'Remote',
        type: types[i % types.length],
        salary: '$1000',
        description: 'Build scalable web systems and APIs.',
        featured: i % 20 === 0,
        status: statuses[i % statuses.length],
        employer: employers[i % employers.length],
        createdAt: new Date(baseTime + i * 60000),
        updatedAt: new Date(baseTime + i * 60000),
      })
    }
    await Job.collection.insertMany(jobDocs)

    const appDocs = []
    const appStatuses = ['pending', 'reviewed', 'shortlisted', 'rejected', 'hired']
    for (let i = 0; i < 50; i += 1) {
      for (let s = 0; s < 10; s += 1) {
        appDocs.push({
          _id: new mongoose.Types.ObjectId(),
          job: jobDocs[i]._id,
          applicant: seekers[s],
          name: `Seeker ${s}`,
          email: `s${s}@example.com`,
          phone: '+8801700000000',
          coverLetter: 'Cover letter text.',
          resume: {
            filename: `f-${i}-${s}.pdf`,
            originalName: 'cv.pdf',
            mimeType: 'application/pdf',
            size: 1000,
            path: `/tmp/f-${i}-${s}.pdf`,
          },
          status: appStatuses[(i + s) % appStatuses.length],
          createdAt: new Date(baseTime + (i * 10 + s) * 1000),
          updatedAt: new Date(baseTime + (i * 10 + s) * 1000),
        })
      }
    }
    await Application.collection.insertMany(appDocs)

    const assertNoBlockingSort = async (cursor, maxKeys) => {
      const exp = await cursor.explain('executionStats')
      const stages = collectPlanStages(exp.queryPlanner.winningPlan)
      assert.equal(stages.includes('COLLSCAN'), false, `Unexpected COLLSCAN: ${stages.join(' -> ')}`)
      assert.equal(stages.includes('SORT'), false, `Unexpected blocking SORT: ${stages.join(' -> ')}`)
      assert.ok(stages.includes('IXSCAN'), `Expected IXSCAN: ${stages.join(' -> ')}`)
      assert.ok(
        exp.executionStats.totalKeysExamined <= maxKeys,
        `Examined ${exp.executionStats.totalKeysExamined} keys (limit ${maxKeys})`
      )
    }

    await assertNoBlockingSort(
      Job.collection.find({ status: 'open' }).sort({ featured: -1, createdAt: -1 }).limit(10),
      10
    )
    await assertNoBlockingSort(
      Job.collection.find({ status: 'open', featured: true }).sort({ featured: -1, createdAt: -1 }).limit(3),
      3
    )
    await assertNoBlockingSort(
      Job.collection.find({ status: 'open', type: 'Remote' }).sort({ featured: -1, createdAt: -1 }).limit(10),
      10
    )
    await assertNoBlockingSort(
      Job.collection.find({ employer: employers[0] }).sort({ createdAt: -1 }).limit(6),
      6
    )
    await assertNoBlockingSort(
      Job.collection.find({ employer: employers[0], status: 'open' }).sort({ createdAt: -1 }).limit(6),
      6
    )
    await assertNoBlockingSort(
      Application.collection.find({ applicant: seekers[0] }).sort({ createdAt: -1 }).limit(6),
      6
    )
    await assertNoBlockingSort(
      Application.collection.find({ applicant: seekers[0], status: 'shortlisted' }).sort({ createdAt: -1 }).limit(6),
      6
    )
    await assertNoBlockingSort(
      Application.collection.find({ job: jobDocs[0]._id }).sort({ createdAt: -1 }).limit(50),
      10
    )
    await assertNoBlockingSort(
      Application.collection.find({ job: jobDocs[0]._id, status: 'pending' }).sort({ createdAt: -1 }).limit(50),
      10
    )
  })
})
