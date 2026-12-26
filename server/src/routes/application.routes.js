import { Router } from 'express'
import {
  downloadApplicationResume,
  listMyApplications,
  updateApplicationStatus,
} from '../controllers/application.controller.js'
import { authenticate, authorize } from '../middleware/auth.middleware.js'
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate.middleware.js'
import { USER_ROLES } from '../models/User.js'
import {
  applicationIdParamSchema,
  downloadResumeQuerySchema,
  paginationQuerySchema,
  updateApplicationStatusSchema,
} from '../validators/application.validator.js'

const router = Router()

router.get(
  '/me',
  authenticate,
  authorize(USER_ROLES.JOB_SEEKER),
  validateQuery(paginationQuerySchema),
  listMyApplications
)

router.patch(
  '/:id/status',
  authenticate,
  authorize(USER_ROLES.EMPLOYER, USER_ROLES.ADMIN),
  validateParams(applicationIdParamSchema),
  validateBody(updateApplicationStatusSchema),
  updateApplicationStatus
)

router.get(
  '/:id/resume',
  authenticate,
  validateParams(applicationIdParamSchema),
  validateQuery(downloadResumeQuerySchema),
  downloadApplicationResume
)

export default router
