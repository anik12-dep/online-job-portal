import fs from 'node:fs/promises'
import path from 'node:path'
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { env } from '../config/env.js'
import {
  ensureResumeUploadDir,
  resolveSafeResumePath,
  safeUnlink,
} from '../utils/fileSecurity.js'
import { logger } from '../utils/logger.js'

function createDefaultS3Client(config) {
  return new S3Client({
    region: config.S3_REGION,
    ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT, forcePathStyle: true } : {}),
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    },
  })
}

export function createStorageService(config = env, s3ClientOverride = null) {
  const provider = config.RESUME_STORAGE_PROVIDER || 'local'
  let s3Client = s3ClientOverride

  const getS3Client = () => {
    if (!s3Client) {
      s3Client = createDefaultS3Client(config)
    }
    return s3Client
  }

  return {
    provider,

    async saveResume({ buffer, filename, mimeType }) {
      if (provider === 's3') {
        const objectKey = `resumes/${path.basename(filename)}`
        await getS3Client().send(
          new PutObjectCommand({
            Bucket: config.S3_BUCKET,
            Key: objectKey,
            Body: buffer,
            ContentType: mimeType,
            ServerSideEncryption: 'AES256',
          })
        )
        return {
          storageProvider: 's3',
          objectKey,
          path: null,
        }
      }

      await ensureResumeUploadDir()
      const safePath = resolveSafeResumePath(filename)
      if (!safePath) {
        throw new Error('Invalid destination path for resume upload')
      }
      await fs.writeFile(safePath, buffer)
      return {
        storageProvider: 'local',
        objectKey: null,
        path: safePath,
      }
    },

    async getResumeDownload(resumeMeta) {
      const targetProvider =
        resumeMeta?.storageProvider || (resumeMeta?.objectKey ? 's3' : 'local')

      if (targetProvider === 's3') {
        if (!resumeMeta?.objectKey || !config.S3_BUCKET) {
          return null
        }
        const response = await getS3Client().send(
          new GetObjectCommand({
            Bucket: config.S3_BUCKET,
            Key: resumeMeta.objectKey,
          })
        )
        if (!response?.Body) {
          return null
        }
        return {
          type: 'stream',
          stream: response.Body,
          contentLength: response.ContentLength,
        }
      }

      const safePath = resolveSafeResumePath(resumeMeta?.filename)
      if (!safePath) {
        return null
      }

      try {
        await fs.access(safePath)
      } catch {
        return null
      }

      return {
        type: 'file',
        filePath: safePath,
      }
    },

    async deleteResume(resumeMeta) {
      if (!resumeMeta) return

      const targetProvider =
        resumeMeta.storageProvider || (resumeMeta.objectKey ? 's3' : 'local')

      if (targetProvider === 's3') {
        if (!resumeMeta.objectKey || !config.S3_BUCKET) return
        try {
          await getS3Client().send(
            new DeleteObjectCommand({
              Bucket: config.S3_BUCKET,
              Key: resumeMeta.objectKey,
            })
          )
        } catch (error) {
          logger.error('Failed to delete resume object from S3', {
            errorMessage: error.message,
          })
        }
        return
      }

      const targetPath = resumeMeta.path || resolveSafeResumePath(resumeMeta.filename)
      await safeUnlink(targetPath)
    },
  }
}

export const storageService = createStorageService()
