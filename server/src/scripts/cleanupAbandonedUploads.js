import { fileURLToPath } from 'node:url'
import { connectDB, disconnectDB } from '../config/db.js'
import { Application } from '../models/Application.js'
import { UploadSession } from '../models/UploadSession.js'
import { storageService } from '../services/storage.service.js'

/**
 * Repeatable, concurrency-safe cleanup for abandoned/expired/failed pending upload sessions.
 * Never deletes objects referenced by any created Application or legacy resume record.
 */
export async function cleanupAbandonedUploads({
  storage = storageService,
  now = new Date(),
  batchSize = 100,
} = {}) {
  const result = {
    processed: 0,
    deleted: 0,
    protectedSkipped: 0,
  }

  for (let i = 0; i < batchSize; i += 1) {
    const claimed = await UploadSession.findOneAndUpdate(
      {
        cleanedAt: null,
        $or: [
          { status: 'expired' },
          { status: 'failed' },
          { status: 'pending', expiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          cleanedAt: now,
        },
      },
      { returnDocument: 'after' }
    )

    if (!claimed) {
      break
    }

    result.processed += 1

    const referencedByApplication = await Application.exists({
      'resume.objectKey': claimed.objectKey,
    })

    if (referencedByApplication) {
      result.protectedSkipped += 1
      continue
    }

    if (storage.provider === 's3' && claimed.objectKey) {
      await storage.deleteResume({
        storageProvider: 's3',
        objectKey: claimed.objectKey,
      })
      result.deleted += 1
    }

    if (claimed.status === 'pending') {
      await UploadSession.updateOne(
        { _id: claimed._id, status: 'pending' },
        { $set: { status: 'expired' } }
      )
    }
  }

  return result
}

const isDirectExecution = process.argv[1] === fileURLToPath(import.meta.url)

if (isDirectExecution) {
  ;(async () => {
    await connectDB()
    try {
      const summary = await cleanupAbandonedUploads()
      console.log(JSON.stringify({ event: 'abandoned_upload_cleanup', summary }, null, 2))
    } finally {
      await disconnectDB()
    }
  })().catch((err) => {
    console.error('Abandoned upload cleanup failed:', err.message)
    process.exitCode = 1
  })
}
