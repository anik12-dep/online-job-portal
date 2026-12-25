import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectDB, disconnectDB } from '../config/db.js'
import { User } from '../models/User.js'
import { Job } from '../models/Job.js'
import { Application } from '../models/Application.js'
import { UploadSession } from '../models/UploadSession.js'

const MODELS = [User, Job, Application, UploadSession]

async function listExistingIndexes(model) {
  try {
    return await model.collection.indexes()
  } catch (error) {
    if (error.codeName === 'NamespaceNotFound' || error.code === 26) {
      return []
    }
    throw error
  }
}

/**
 * Inspects and optionally migrates MongoDB indexes without blindly dropping
 * unique constraints or running destructive startup drops.
 *
 * @param {{ apply?: boolean }} [options]
 */
export async function inspectAndMigrateIndexes({ apply = false } = {}) {
  const report = []

  for (const model of MODELS) {
    const existing = await listExistingIndexes(model)
    const existingByName = new Map(existing.map((idx) => [idx.name, idx]))
    const diff = await model.diffIndexes()

    const safeToDrop = diff.toDrop.filter((indexName) => {
      if (indexName === '_id_') return false
      const meta = existingByName.get(indexName)
      return !meta?.unique
    })

    const dropped = []
    if (apply) {
      // Build replacement indexes first so live queries stay indexed during migration
      if (diff.toCreate.length > 0) {
        await model.createIndexes()
      }

      for (const indexName of safeToDrop) {
        await model.collection.dropIndex(indexName)
        dropped.push(indexName)
      }
    }

    const finalIndexes = apply ? await listExistingIndexes(model) : existing

    report.push({
      model: model.modelName,
      existingCount: existing.length,
      toCreate: diff.toCreate,
      toDrop: safeToDrop,
      dropped,
      uniqueIndexesPreserved: finalIndexes.filter((idx) => idx.unique).map((idx) => idx.name),
    })
  }

  return report
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isCliEntry) {
  const apply = process.argv.includes('--apply')
  try {
    const conn = await connectDB()
    if (!conn) {
      console.error('[db:indexes] Cannot sync indexes because MONGO_URI is not configured or unreachable.')
      process.exit(1)
    }

    const summary = await inspectAndMigrateIndexes({ apply })
    console.log(
      JSON.stringify(
        {
          mode: apply ? 'apply' : 'dry-run',
          summary,
        },
        null,
        2
      )
    )
    await disconnectDB()
    process.exit(0)
  } catch (error) {
    console.error('[db:indexes] Index migration failed:', error)
    await disconnectDB()
    process.exit(1)
  }
}
