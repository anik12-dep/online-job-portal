import { Job, JOB_STATUSES } from '../models/Job.js'
import { Application } from '../models/Application.js'
import { USER_ROLES } from '../models/User.js'
import { ApiError } from '../utils/ApiError.js'
import { asyncHandler } from '../utils/asyncHandler.js'

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function assertJobOwnershipOrAdmin(job, user) {
  const isOwner = job.employer.equals(user._id)
  const isAdmin = user.role === USER_ROLES.ADMIN

  if (!isOwner && !isAdmin) {
    throw new ApiError(403, 'You do not have permission to manage this job')
  }
}

export const listJobs = asyncHandler(async (req, res) => {
  const { search, location, type, featured, status, page, limit } = req.validatedQuery

  const filter = {
    status: status ?? JOB_STATUSES.OPEN,
  }

  if (type) {
    filter.type = type
  }

  if (featured !== undefined) {
    filter.featured = featured
  }

  if (location) {
    filter.location = new RegExp(escapeRegExp(location), 'i')
  }

  if (search) {
    const searchRegex = new RegExp(escapeRegExp(search), 'i')
    filter.$or = [
      { title: searchRegex },
      { company: searchRegex },
      { location: searchRegex },
      { description: searchRegex },
    ]
  }

  const skip = (page - 1) * limit

  const [jobs, total] = await Promise.all([
    Job.find(filter)
      .select('-description -requirements -__v')
      .sort({ featured: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('employer', 'name profile.companyName')
      .lean(),
    Job.countDocuments(filter),
  ])

  const totalPages = Math.ceil(total / limit) || 1

  res.status(200).json({
    success: true,
    message: 'Jobs fetched successfully',
    data: {
      jobs,
      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    },
  })
})

export const getJobById = asyncHandler(async (req, res) => {
  const { id } = req.validatedParams

  const job = await Job.findOne({ _id: id, status: { $ne: JOB_STATUSES.ARCHIVED } })
    .select('-__v')
    .populate('employer', 'name profile.companyName')
    .lean()
  if (!job) {
    throw new ApiError(404, 'Job not found')
  }

  res.status(200).json({
    success: true,
    message: 'Job fetched successfully',
    data: { job },
  })
})

export const listEmployerJobs = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.validatedQuery
  const skip = (page - 1) * limit
  const filter = { employer: req.user._id }
  if (status) {
    filter.status = status
  }

  const [jobs, total] = await Promise.all([
    Job.find(filter)
      .select('-__v')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Job.countDocuments(filter),
  ])

  const totalPages = Math.ceil(total / limit) || 1

  res.status(200).json({
    success: true,
    message: 'Employer jobs fetched successfully',
    data: {
      jobs,
      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    },
  })
})

export const createJob = asyncHandler(async (req, res) => {
  if (req.body.featured !== undefined && req.user.role !== USER_ROLES.ADMIN) {
    throw new ApiError(403, 'Employers cannot control featured job status')
  }

  const jobPayload = {
    ...req.body,
    employer: req.user._id,
    featured: req.user.role === USER_ROLES.ADMIN ? Boolean(req.body.featured) : false,
  }

  const job = await Job.create(jobPayload)

  res.status(201).json({
    success: true,
    message: 'Job created successfully',
    data: { job },
  })
})

export const updateJob = asyncHandler(async (req, res) => {
  const { id } = req.validatedParams

  const job = await Job.findById(id)
  if (!job) {
    throw new ApiError(404, 'Job not found')
  }

  assertJobOwnershipOrAdmin(job, req.user)

  if (job.status === JOB_STATUSES.ARCHIVED) {
    throw new ApiError(400, 'Archived jobs cannot be modified')
  }

  if (req.body.featured !== undefined && req.user.role !== USER_ROLES.ADMIN) {
    throw new ApiError(403, 'Employers cannot control featured job status')
  }

  Object.assign(job, req.body)
  await job.save()

  res.status(200).json({
    success: true,
    message: 'Job updated successfully',
    data: { job },
  })
})

export const deleteJob = asyncHandler(async (req, res) => {
  const { id } = req.validatedParams

  const job = await Job.findById(id)
  if (!job) {
    throw new ApiError(404, 'Job not found')
  }

  assertJobOwnershipOrAdmin(job, req.user)

  if (job.status !== JOB_STATUSES.ARCHIVED) {
    job.status = JOB_STATUSES.ARCHIVED
    job.archivedAt = new Date()
    job.archivedBy = req.user._id
    await job.save()
  }

  const preservedApplicationsCount = await Application.countDocuments({ job: job._id })

  res.status(200).json({
    success: true,
    message: 'Job archived successfully',
    data: {
      job,
      preservedApplicationsCount,
    },
  })
})
