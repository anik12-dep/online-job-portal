import { Router } from 'express'
import {
  getHealth,
  getLiveness,
  getMetrics,
  getReadiness,
} from '../controllers/health.controller.js'
import { authenticate, authorize } from '../middleware/auth.middleware.js'
import { USER_ROLES } from '../models/User.js'

const router = Router()

router.get('/', getHealth)
router.get('/live', getLiveness)
router.get('/ready', getReadiness)
router.get('/metrics', authenticate, authorize(USER_ROLES.ADMIN), getMetrics)

export default router
