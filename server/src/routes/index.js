import { Router } from 'express'
import healthRoutes from './health.routes.js'
import authRoutes from './auth.routes.js'
import jobRoutes from './job.routes.js'
import applicationRoutes from './application.routes.js'
import uploadRoutes from './upload.routes.js'

const router = Router()

router.use('/health', healthRoutes)
router.use('/auth', authRoutes)
router.use('/jobs', jobRoutes)
router.use('/applications', applicationRoutes)
router.use('/uploads', uploadRoutes)

export default router
