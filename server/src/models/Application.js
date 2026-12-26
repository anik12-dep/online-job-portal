import mongoose from 'mongoose'

export const APPLICATION_STATUSES = Object.freeze([
  'pending',
  'reviewed',
  'shortlisted',
  'rejected',
  'hired',
])

const resumeSchema = new mongoose.Schema(
  {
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
    size: {
      type: Number,
      required: true,
      min: 1,
    },
    path: {
      type: String,
      default: null,
    },
    storageProvider: {
      type: String,
      enum: ['local', 'gridfs', 's3'],
      default: 'local',
    },
    objectKey: {
      type: String,
      default: null,
    },
  },
  { _id: false }
)

const applicationSchema = new mongoose.Schema(
  {
    job: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Job',
      required: [true, 'Job reference is required'],
    },
    applicant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Applicant reference is required'],
    },
    name: {
      type: String,
      required: [true, 'Applicant name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [100, 'Name cannot exceed 100 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address'],
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true,
      minlength: [5, 'Phone number must be at least 5 characters'],
      maxlength: [30, 'Phone number cannot exceed 30 characters'],
    },
    coverLetter: {
      type: String,
      required: [true, 'Cover letter is required'],
      trim: true,
      minlength: [10, 'Cover letter must be at least 10 characters'],
      maxlength: [5000, 'Cover letter cannot exceed 5000 characters'],
    },
    resume: {
      type: resumeSchema,
      required: [true, 'Resume file is required'],
    },
    status: {
      type: String,
      enum: {
        values: APPLICATION_STATUSES,
        message: 'Invalid application status',
      },
      default: 'pending',
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        if (ret.resume) {
          // Do not expose internal server filesystem path or object storage key
          delete ret.resume.path
          delete ret.resume.objectKey
        }
        delete ret.__v
        return ret
      },
    },
  }
)

// Prevent duplicate applications for the same job by the same applicant
applicationSchema.index({ job: 1, applicant: 1 }, { unique: true })
applicationSchema.index({ job: 1, createdAt: -1 })
applicationSchema.index({ job: 1, status: 1, createdAt: -1 })
applicationSchema.index({ applicant: 1, createdAt: -1 })
applicationSchema.index({ applicant: 1, status: 1, createdAt: -1 })

export const Application = mongoose.model('Application', applicationSchema)
