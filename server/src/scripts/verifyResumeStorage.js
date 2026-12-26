import fs from 'node:fs/promises'
import mongoose from 'mongoose'
import { connectDB, disconnectDB } from '../config/db.js'
import { env } from '../config/env.js'
import { Application } from '../models/Application.js'
import { resolveSafeResumePath } from '../utils/fileSecurity.js'

/**
 * Explicit, non-destructive resume storage audit script.
 * Does NOT migrate or delete any records or files.
 */
async function auditResumeStorage() {
  await connectDB()

  try {
    const applications = await Application.find({})
      .select('resume createdAt')
      .lean()

    const summary = {
      totalApplications: applications.length,
      localRecords: 0,
      gridfsRecords: 0,
      s3Records: 0,
      localReadable: 0,
      localMissing: 0,
      gridfsReadable: 0,
      gridfsMissing: 0,
      s3MissingKey: 0,
      s3Configured: env.RESUME_STORAGE_PROVIDER === 's3' && Boolean(env.S3_BUCKET),
    }

    const missingLocalIds = []
    const bucket = mongoose.connection?.db
      ? new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'resumes' })
      : null

    for (const app of applications) {
      const resume = app.resume || {}
      const provider = resume.storageProvider || (resume.objectKey ? 's3' : 'local')

      if (provider === 'gridfs') {
        summary.gridfsRecords += 1
        if (bucket && resume.objectKey && mongoose.Types.ObjectId.isValid(resume.objectKey)) {
          const files = await bucket
            .find({ _id: new mongoose.Types.ObjectId(resume.objectKey) })
            .limit(1)
            .toArray()
          if (files.length > 0) {
            summary.gridfsReadable += 1
            continue
          }
        }
        summary.gridfsMissing += 1
        continue
      }

      if (provider === 's3') {
        summary.s3Records += 1
        if (!resume.objectKey) {
          summary.s3MissingKey += 1
        }
        continue
      }

      summary.localRecords += 1
      const safePath = resolveSafeResumePath(resume.filename)
      if (!safePath) {
        summary.localMissing += 1
        missingLocalIds.push(String(app._id))
        continue
      }

      try {
        await fs.access(safePath)
        summary.localReadable += 1
      } catch {
        summary.localMissing += 1
        missingLocalIds.push(String(app._id))
      }
    }

    console.log(
      JSON.stringify(
        {
          event: 'resume_storage_audit',
          activeProvider: env.RESUME_STORAGE_PROVIDER,
          summary,
          missingLocalApplicationCount: missingLocalIds.length,
        },
        null,
        2
      )
    )
  } finally {
    await disconnectDB()
  }
}

auditResumeStorage().catch((err) => {
  console.error('Resume storage audit failed:', err.message)
  process.exitCode = 1
})
