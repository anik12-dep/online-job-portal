import { Router } from 'express'
import { createResumeUploadSession } from '../controllers/upload.controller.js'
import { authenticate, authorize } from '../middleware/auth.middleware.js'
import { uploadLimiter } from '../middleware/rateLimit.middleware.js'
import { validateBody } from '../middleware/validate.middleware.js'
import { USER_ROLES } from '../models/User.js'
import { createUploadSessionSchema } from '../validators/upload.validator.js'

const router = Router()

router.post(
  '/resume-session',
  authenticate,
  authorize(USER_ROLES.JOB_SEEKER),
  uploadLimiter,
  validateBody(createUploadSessionSchema),
  createResumeUploadSession
)

export default router
