import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { env } from '../config/env.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const SERVER_ROOT = path.resolve(__dirname, '..', '..')
export const RESUME_UPLOAD_ROOT = env.RESUME_UPLOAD_DIR
  ? path.resolve(env.RESUME_UPLOAD_DIR)
  : path.resolve(SERVER_ROOT, 'uploads', 'resumes')
export const MAX_RESUME_SIZE_BYTES = 5 * 1024 * 1024 // 5 MB

export const ALLOWED_RESUME_TYPES = Object.freeze({
  '.pdf': {
    mimeTypes: ['application/pdf'],
    label: 'PDF',
  },
  '.doc': {
    mimeTypes: ['application/msword'],
    label: 'DOC',
  },
  '.docx': {
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    label: 'DOCX',
  },
})

const PDF_SIGNATURE = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-
const DOC_OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
const ZIP_LOCAL_HEADER = 0x04034b50
const ZIP_CENTRAL_HEADER = 0x02014b50
const ZIP_EOCD_HEADER = 0x06054b50

export async function ensureResumeUploadDir() {
  await fs.mkdir(RESUME_UPLOAD_ROOT, { recursive: true })
}

export function isPathInsideResumeRoot(targetPath) {
  const resolved = path.resolve(targetPath)
  return resolved.startsWith(RESUME_UPLOAD_ROOT + path.sep)
}

export function resolveSafeResumePath(filename) {
  const baseName = path.basename(String(filename || ''))
  if (!baseName || baseName === '.' || baseName === '..') {
    return null
  }
  const resolved = path.resolve(RESUME_UPLOAD_ROOT, baseName)
  return isPathInsideResumeRoot(resolved) ? resolved : null
}

export async function safeUnlink(filePath) {
  if (!filePath || !isPathInsideResumeRoot(filePath)) {
    return
  }
  try {
    await fs.unlink(filePath)
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('[upload] Failed to remove file:', error.message)
    }
  }
}

export function sanitizeDownloadFilename(originalName, fallbackExt = '.pdf') {
  const base = path.basename(String(originalName || 'resume'))
  const cleaned = base
    .replace(/[\r\n"\\/;:*?<>|]+/g, '_')
    .replace(/[^\x20-\x7e]/g, '_')
    .trim()

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `resume${fallbackExt}`
  }

  return cleaned.slice(0, 120)
}

function findZipEocdOffset(buffer) {
  const minOffset = Math.max(0, buffer.length - 65557)
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === ZIP_EOCD_HEADER) {
      const commentLen = buffer.readUInt16LE(offset + 20)
      if (offset + 22 + commentLen === buffer.length) {
        return offset
      }
    }
  }
  return -1
}

function extractZipEntryPayload(buffer, entry) {
  const localOffset = entry.localHeaderOffset
  if (localOffset + 30 > buffer.length) {
    return null
  }
  if (buffer.readUInt32LE(localOffset) !== ZIP_LOCAL_HEADER) {
    return null
  }

  const nameLen = buffer.readUInt16LE(localOffset + 26)
  const extraLen = buffer.readUInt16LE(localOffset + 28)
  const dataStart = localOffset + 30 + nameLen + extraLen
  const dataEnd = dataStart + entry.compressedSize

  if (dataEnd > buffer.length || dataStart > dataEnd) {
    return null
  }

  const compressedSlice = buffer.subarray(dataStart, dataEnd)

  try {
    if (entry.compressionMethod === 0) {
      return compressedSlice
    }
    if (entry.compressionMethod === 8) {
      return zlib.inflateRawSync(compressedSlice, { maxOutputLength: 5 * 1024 * 1024 })
    }
    return null
  } catch {
    return null
  }
}

export function isValidDocxArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 30) {
    return false
  }
  if (buffer.readUInt32LE(0) !== ZIP_LOCAL_HEADER) {
    return false
  }

  const eocdOffset = findZipEocdOffset(buffer)
  if (eocdOffset === -1) {
    return false
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  const cdSize = buffer.readUInt32LE(eocdOffset + 12)
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16)

  if (totalEntries === 0 || cdOffset + cdSize > eocdOffset) {
    return false
  }

  const entries = new Map()
  let cursor = cdOffset

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize) {
      return false
    }
    if (buffer.readUInt32LE(cursor) !== ZIP_CENTRAL_HEADER) {
      return false
    }

    const compressionMethod = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const fileNameLen = buffer.readUInt16LE(cursor + 28)
    const extraLen = buffer.readUInt16LE(cursor + 30)
    const commentLen = buffer.readUInt16LE(cursor + 32)
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42)

    const recordEnd = cursor + 46 + fileNameLen + extraLen + commentLen
    if (recordEnd > cdOffset + cdSize) {
      return false
    }

    const entryName = buffer.subarray(cursor + 46, cursor + 46 + fileNameLen).toString('utf8')

    // Reject path traversal entries inside archive
    if (
      !entryName ||
      entryName.startsWith('/') ||
      entryName.startsWith('\\') ||
      entryName.split(/[\\/]/).includes('..')
    ) {
      return false
    }

    if (localHeaderOffset + 30 > cdOffset || buffer.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_HEADER) {
      return false
    }

    entries.set(entryName, {
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    })

    cursor = recordEnd
  }

  const contentTypesEntry = entries.get('[Content_Types].xml')
  const documentXmlEntry = entries.get('word/document.xml')

  if (!contentTypesEntry || !documentXmlEntry) {
    return false
  }

  const contentTypesXml = extractZipEntryPayload(buffer, contentTypesEntry)
  const documentXml = extractZipEntryPayload(buffer, documentXmlEntry)

  if (!contentTypesXml || !documentXml) {
    return false
  }

  const contentTypesText = contentTypesXml.toString('utf8')
  const documentText = documentXml.toString('utf8')

  return contentTypesText.includes('<Types') && documentText.includes('<')
}

export function verifyResumeBufferSignature(buffer, ext) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return false
  }

  if (ext === '.pdf') {
    return buffer.length >= PDF_SIGNATURE.length && buffer.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE)
  }

  if (ext === '.doc') {
    return (
      buffer.length >= DOC_OLE_SIGNATURE.length &&
      buffer.subarray(0, DOC_OLE_SIGNATURE.length).equals(DOC_OLE_SIGNATURE)
    )
  }

  if (ext === '.docx') {
    return isValidDocxArchive(buffer)
  }

  return false
}

export async function verifyResumeFileSignature(filePath, ext) {
  const buffer = await fs.readFile(filePath)
  return verifyResumeBufferSignature(buffer, ext)
}
