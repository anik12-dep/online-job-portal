import { Router } from 'express'
import {
  createJob,
  deleteJob,
  getJobById,
  listEmployerJobs,
  listJobs,
  updateJob,
} from '../controllers/job.controller.js'
import {
  applyToJob,
  listJobApplications,
} from '../controllers/application.controller.js'
import { authenticate, authorize } from '../middleware/auth.middleware.js'
import { uploadLimiter } from '../middleware/rateLimit.middleware.js'
import { sanitizeRequest } from '../middleware/sanitize.middleware.js'
import { uploadResume, validateUploadedResume } from '../middleware/upload.middleware.js'
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate.middleware.js'
import { USER_ROLES } from '../models/User.js'
import {
  applyJobParamSchema,
  applyJobSchema,
  applyJobWithSessionSchema,
  paginationQuerySchema,
} from '../validators/application.validator.js'
import {
  createJobSchema,
  employerJobsQuerySchema,
  jobIdParamSchema,
  listJobsQuerySchema,
  updateJobSchema,
} from '../validators/job.validator.js'

const router = Router()

// Public listing and employer-scoped listing (defined before /:id)
router.get('/', validateQuery(listJobsQuerySchema), listJobs)
router.get(
  '/employer/me',
  authenticate,
  authorize(USER_ROLES.EMPLOYER, USER_ROLES.ADMIN),
  validateQuery(employerJobsQuerySchema),
  listEmployerJobs
)

router.get('/:id', validateParams(jobIdParamSchema), getJobById)

router.post(
  '/',
  authenticate,
  authorize(USER_ROLES.EMPLOYER, USER_ROLES.ADMIN),
  validateBody(createJobSchema),
  createJob
)

router.patch(
  '/:id',
  authenticate,
  authorize(USER_ROLES.EMPLOYER, USER_ROLES.ADMIN),
  validateParams(jobIdParamSchema),
  validateBody(updateJobSchema),
  updateJob
)

router.delete(
  '/:id',
  authenticate,
  authorize(USER_ROLES.EMPLOYER, USER_ROLES.ADMIN),
  validateParams(jobIdParamSchema),
  deleteJob
)

const validateApplicationBody = validateBody(applyJobSchema)
const validateSessionApplicationBody = validateBody(applyJobWithSessionSchema)

function handleApplicationInput(req, res, next) {
  if (req.is('multipart/form-data')) {
    return uploadResume(req, res, (uploadErr) => {
      if (uploadErr) return next(uploadErr)
      return validateUploadedResume(req, res, (valErr) => {
        if (valErr) return next(valErr)
        return sanitizeRequest(req, res, (sanErr) => {
          if (sanErr) return next(sanErr)
          return validateApplicationBody(req, res, next)
        })
      })
    })
  }

  return validateSessionApplicationBody(req, res, next)
}

// Job-scoped application routes
router.post(
  '/:jobId/apply',
  authenticate,
  authorize(USER_ROLES.JOB_SEEKER),
  uploadLimiter,
  validateParams(applyJobParamSchema),
  handleApplicationInput,
  applyToJob
)

router.get(
  '/:jobId/applications',
  authenticate,
  authorize(USER_ROLES.EMPLOYER, USER_ROLES.ADMIN),
  validateParams(applyJobParamSchema),
  validateQuery(paginationQuerySchema),
  listJobApplications
)

export default router
