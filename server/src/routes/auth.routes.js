import { Router } from 'express'
import {
  getCurrentUser,
  login,
  logout,
  register,
} from '../controllers/auth.controller.js'
import { authenticate } from '../middleware/auth.middleware.js'
import { authLimiter } from '../middleware/rateLimit.middleware.js'
import { validateBody } from '../middleware/validate.middleware.js'
import { loginSchema, registerSchema } from '../validators/auth.validator.js'

const router = Router()

router.post('/register', authLimiter, validateBody(registerSchema), register)
router.post('/login', authLimiter, validateBody(loginSchema), login)
router.get('/me', authenticate, getCurrentUser)
router.post('/logout', logout)

export default router
