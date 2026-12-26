import mongoose from 'mongoose'

export const UPLOAD_SESSION_STATUSES = Object.freeze([
  'pending',
  'consumed',
  'expired',
  'failed',
])

const uploadSessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    applicant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    job: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Job',
      required: true,
      index: true,
    },
    objectKey: {
      type: String,
      required: true,
      trim: true,
    },
    filename: {
      type: String,
      required: true,
      trim: true,
    },
    originalName: {
      type: String,
      required: true,
      trim: true,
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
    },
    extension: {
      type: String,
      required: true,
      enum: ['.pdf', '.doc', '.docx'],
    },
    size: {
      type: Number,
      required: true,
      min: 1,
      max: 5 * 1024 * 1024,
    },
    storageProvider: {
      type: String,
      enum: ['s3'],
      default: 's3',
    },
    status: {
      type: String,
      enum: UPLOAD_SESSION_STATUSES,
      default: 'pending',
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
    cleanedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.objectKey
        delete ret._id
        delete ret.__v
        return ret
      },
    },
  }
)

uploadSessionSchema.index({ applicant: 1, sessionId: 1 })
uploadSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 })

export const UploadSession = mongoose.model('UploadSession', uploadSessionSchema)
