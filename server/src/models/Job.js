import mongoose from 'mongoose'

export const JOB_TYPES = Object.freeze([
  'Full Time',
  'Part Time',
  'Remote',
  'Contract',
  'Internship',
])

export const JOB_STATUSES = Object.freeze({
  OPEN: 'open',
  CLOSED: 'closed',
  ARCHIVED: 'archived',
})

const jobSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Job title is required'],
      trim: true,
      minlength: [2, 'Job title must be at least 2 characters'],
      maxlength: [120, 'Job title cannot exceed 120 characters'],
    },
    company: {
      type: String,
      required: [true, 'Company name is required'],
      trim: true,
      minlength: [2, 'Company name must be at least 2 characters'],
      maxlength: [120, 'Company name cannot exceed 120 characters'],
    },
    companyLogoKey: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    location: {
      type: String,
      required: [true, 'Location is required'],
      trim: true,
      minlength: [2, 'Location must be at least 2 characters'],
      maxlength: [120, 'Location cannot exceed 120 characters'],
    },
    type: {
      type: String,
      required: [true, 'Job type is required'],
      enum: {
        values: JOB_TYPES,
        message: 'Invalid job type',
      },
    },
    salary: {
      type: String,
      required: [true, 'Salary is required'],
      trim: true,
      maxlength: [80, 'Salary cannot exceed 80 characters'],
    },
    description: {
      type: String,
      required: [true, 'Job description is required'],
      trim: true,
      minlength: [10, 'Job description must be at least 10 characters'],
      maxlength: [5000, 'Job description cannot exceed 5000 characters'],
    },
    requirements: {
      type: [String],
      default: [],
    },
    featured: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: {
        values: Object.values(JOB_STATUSES),
        message: 'Job status must be open, closed, or archived',
      },
      default: JOB_STATUSES.OPEN,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    archivedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    employer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Employer reference is required'],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v
        return ret
      },
    },
  }
)

jobSchema.index({ status: 1, featured: -1, createdAt: -1 })
jobSchema.index({ status: 1, type: 1, featured: -1, createdAt: -1 })
jobSchema.index({ employer: 1, createdAt: -1 })
jobSchema.index({ employer: 1, status: 1, createdAt: -1 })

export const Job = mongoose.model('Job', jobSchema)
