import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import mongoose from 'mongoose'
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { env } from '../config/env.js'
import {
  MAX_RESUME_SIZE_BYTES,
  ensureResumeUploadDir,
  resolveSafeResumePath,
  safeUnlink,
  sanitizeDownloadFilename,
  verifyResumeBufferSignature,
} from '../utils/fileSecurity.js'
import { logger } from '../utils/logger.js'

function createDefaultS3Client(config) {
  return new S3Client({
    region: config.S3_REGION,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT, forcePathStyle: true } : {}),
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    },
  })
}

async function readStreamWithLimit(body, maxBytes) {
  if (!body) {
    return Buffer.alloc(0)
  }

  if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
    if (body.byteLength > maxBytes) {
      throw new Error('Uploaded object exceeds maximum allowed size')
    }
    return Buffer.from(body)
  }

  if (typeof body[Symbol.asyncIterator] === 'function') {
    const chunks = []
    let totalBytes = 0
    for await (const chunk of body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      totalBytes += buf.length
      if (totalBytes > maxBytes) {
        if (typeof body.destroy === 'function') {
          body.destroy()
        }
        throw new Error('Uploaded object exceeds maximum allowed size')
      }
      chunks.push(buf)
    }
    return Buffer.concat(chunks)
  }

  if (typeof body.transformToByteArray === 'function') {
    const bytes = await body.transformToByteArray()
    if (bytes.byteLength > maxBytes) {
      throw new Error('Uploaded object exceeds maximum allowed size')
    }
    return Buffer.from(bytes)
  }

  throw new Error('Unsupported S3 response body stream')
}

function getGridFsBucket() {
  if (mongoose.connection?.readyState !== 1 || !mongoose.connection?.db) {
    throw new Error('MongoDB connection is not ready for GridFS resume storage')
  }
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: 'resumes',
  })
}

export function createStorageService(
  config = env,
  s3ClientOverride = null,
  presignerOverride = null
) {
  const provider = config.RESUME_STORAGE_PROVIDER || 'local'
  let s3Client = s3ClientOverride
  const signUrl = presignerOverride || getSignedUrl

  const getS3Client = () => {
    if (!s3Client) {
      s3Client = createDefaultS3Client(config)
    }
    return s3Client
  }

  return {
    provider,

    generatePendingObjectKey(extension) {
      const normalizedExt = String(extension || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9.]/g, '')
      return `uploads-pending/${crypto.randomUUID()}${normalizedExt}`
    },

    generateObjectKey(extension) {
      const normalizedExt = String(extension || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9.]/g, '')
      return `resumes/${crypto.randomUUID()}${normalizedExt}`
    },

    async createPresignedUploadUrl({ objectKey, mimeType, size, expiresIn }) {
      if (provider !== 's3' || !config.S3_BUCKET) {
        throw new Error('S3 storage is not configured for pre-signed uploads')
      }

      const ttl = expiresIn || config.S3_UPLOAD_URL_EXPIRES_SECONDS || 300
      const command = new PutObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: objectKey,
        ContentType: mimeType,
        ContentLength: size,
        ServerSideEncryption: 'AES256',
      })

      const uploadUrl = await signUrl(getS3Client(), command, { expiresIn: ttl })
      return {
        uploadUrl,
        expiresIn: ttl,
        requiredHeaders: {
          'Content-Type': mimeType,
          'x-amz-server-side-encryption': 'AES256',
        },
      }
    },

    async promoteUploadedObject({ sourceKey, destinationKey, mimeType }) {
      if (provider !== 's3' || !config.S3_BUCKET) {
        throw new Error('S3 storage is not configured for object promotion')
      }

      await getS3Client().send(
        new CopyObjectCommand({
          Bucket: config.S3_BUCKET,
          CopySource: `${config.S3_BUCKET}/${sourceKey}`,
          Key: destinationKey,
          ContentType: mimeType,
          MetadataDirective: 'REPLACE',
          ServerSideEncryption: 'AES256',
        })
      )

      await this.deleteResume({ storageProvider: 's3', objectKey: sourceKey })

      return {
        storageProvider: 's3',
        objectKey: destinationKey,
        path: null,
      }
    },

    async createPresignedDownloadUrl({ objectKey, downloadFilename, mimeType, expiresIn }) {
      if (!objectKey || !config.S3_BUCKET) {
        return null
      }

      const ttl = expiresIn || config.S3_DOWNLOAD_URL_EXPIRES_SECONDS || 120
      const safeName = sanitizeDownloadFilename(downloadFilename || 'resume')
      const command = new GetObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: objectKey,
        ResponseContentDisposition: `attachment; filename="${safeName}"`,
        ResponseContentType: mimeType || 'application/octet-stream',
      })

      const downloadUrl = await signUrl(getS3Client(), command, { expiresIn: ttl })
      return {
        downloadUrl,
        expiresIn: ttl,
      }
    },

    async verifyUploadedObject({ objectKey, expectedSize, expectedMimeType, extension }) {
      if (!objectKey || !config.S3_BUCKET) {
        return {
          valid: false,
          statusCode: 500,
          message: 'Object storage is not configured',
        }
      }

      let head
      try {
        head = await getS3Client().send(
          new HeadObjectCommand({
            Bucket: config.S3_BUCKET,
            Key: objectKey,
          })
        )
      } catch (error) {
        const status = error?.$metadata?.httpStatusCode
        if (error?.name === 'NotFound' || error?.name === 'NoSuchKey' || status === 404) {
          return {
            valid: false,
            statusCode: 400,
            message: 'Uploaded resume file was not found in storage. Please upload again.',
          }
        }
        throw error
      }

      const actualSize = Number(head?.ContentLength)
      if (
        !Number.isFinite(actualSize) ||
        actualSize <= 0 ||
        actualSize > MAX_RESUME_SIZE_BYTES ||
        actualSize !== Number(expectedSize)
      ) {
        await this.deleteResume({ storageProvider: 's3', objectKey })
        return {
          valid: false,
          statusCode: 400,
          message: 'Uploaded resume size does not match declared size or exceeds the 5 MB limit',
        }
      }

      const actualMime = head?.ContentType
        ? String(head.ContentType).split(';')[0].trim().toLowerCase()
        : null
      if (!actualMime || actualMime !== String(expectedMimeType).toLowerCase()) {
        await this.deleteResume({ storageProvider: 's3', objectKey })
        return {
          valid: false,
          statusCode: 400,
          message: 'Uploaded resume content type is missing or does not match declared MIME type',
        }
      }

      const ext = String(extension || '').toLowerCase()
      const isBoundedHeaderOnly = ext === '.pdf' || ext === '.doc'
      let verificationBuffer
      try {
        const getResp = await getS3Client().send(
          new GetObjectCommand({
            Bucket: config.S3_BUCKET,
            Key: objectKey,
            ...(isBoundedHeaderOnly ? { Range: 'bytes=0-63' } : {}),
          })
        )
        verificationBuffer = await readStreamWithLimit(
          getResp?.Body,
          isBoundedHeaderOnly ? 64 : MAX_RESUME_SIZE_BYTES
        )
      } catch (error) {
        await this.deleteResume({ storageProvider: 's3', objectKey })
        return {
          valid: false,
          statusCode: 400,
          message: error.message || 'Unable to verify uploaded resume content',
        }
      }

      if (!verifyResumeBufferSignature(verificationBuffer, ext)) {
        await this.deleteResume({ storageProvider: 's3', objectKey })
        return {
          valid: false,
          statusCode: 400,
          message: 'Uploaded resume file signature or archive structure is invalid',
        }
      }

      return {
        valid: true,
        actualSize,
        actualMime: actualMime || expectedMimeType,
      }
    },

    async saveResume({ buffer, filename, mimeType }) {
      if (provider === 'gridfs') {
        const bucket = getGridFsBucket()
        const uploadStream = bucket.openUploadStream(path.basename(filename), {
          metadata: { contentType: mimeType },
        })

        await pipeline(Readable.from(buffer), uploadStream)

        return {
          storageProvider: 'gridfs',
          objectKey: uploadStream.id.toString(),
          path: null,
        }
      }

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

      if (targetProvider === 'gridfs') {
        if (!resumeMeta?.objectKey || !mongoose.Types.ObjectId.isValid(resumeMeta.objectKey)) {
          return null
        }
        const bucket = getGridFsBucket()
        const fileId = new mongoose.Types.ObjectId(resumeMeta.objectKey)
        const files = await bucket.find({ _id: fileId }).limit(1).toArray()
        if (!files.length) {
          return null
        }
        return {
          type: 'stream',
          stream: bucket.openDownloadStream(fileId),
          contentLength: files[0].length,
        }
      }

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

      if (targetProvider === 'gridfs') {
        if (!resumeMeta.objectKey || !mongoose.Types.ObjectId.isValid(resumeMeta.objectKey)) {
          return
        }
        try {
          await getGridFsBucket().delete(new mongoose.Types.ObjectId(resumeMeta.objectKey))
        } catch (error) {
          if (!/FileNotFound|File not found/i.test(error?.message || '')) {
            logger.error('Failed to delete resume object from GridFS', {
              errorMessage: error.message,
            })
          }
        }
        return
      }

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
