import { Router } from 'express'
import { requireAdmin, requireUser } from '../auth/sessions.ts'
import { adminAccountRoutes } from './accounts.ts'
import { adminDataRoutes } from './data.ts'
import { adminTemplateRoutes } from './library.ts'
import { adminOverviewRoutes } from './overview.ts'
import { adminSettingsRoutes } from './settings.ts'
import { adminUserRoutes } from './users.ts'
import { adminVerificationRoutes } from './verification.ts'

export const adminRoutes = Router()
adminRoutes.use(requireUser, requireAdmin)
adminRoutes.use('/users', adminUserRoutes)
adminRoutes.use('/accounts', adminAccountRoutes)
adminRoutes.use('/verifications', adminVerificationRoutes)
adminRoutes.use('/templates', adminTemplateRoutes)
adminRoutes.use('/data', adminDataRoutes)
adminRoutes.use('/settings', adminSettingsRoutes)
adminRoutes.use(adminOverviewRoutes)
