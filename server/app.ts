import express, { type NextFunction, type Request, type Response } from 'express'
import { adminRoutes } from './admin/index.ts'
import { authRoutes } from './auth/routes.ts'
import { guardWrites, loadSession, requireUser } from './auth/sessions.ts'
import { config, site } from './config.ts'
import { isDatabaseGone } from './db/index.ts'
import { AppError } from './lib/errors.ts'
import { publicSettings } from './lib/settings.ts'
import { jsonBody, unwrap } from './lib/transport.ts'
import { accountRoutes } from './routes/accounts.ts'
import { fileRoutes } from './routes/files.ts'
import { mailRoutes } from './routes/mail.ts'
import { avatarRoutes, meRoutes } from './routes/me.ts'
import { eventRoutes, notificationRoutes } from './routes/notifications.ts'
import { publicRoutes } from './routes/public.ts'
import { templateRoutes } from './routes/templates.ts'
import { uploadRoutes } from './routes/uploads.ts'
import { verificationRoutes } from './routes/verification.ts'
import { answerError, embed, protect, servePages } from './web.ts'

export function createApp(webDir: string | null) {
  const app = express()
  app.set('trust proxy', config.trustProxy)
  protect(app, () => site.secure)

  const api = express.Router()
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  api.use(unwrap)
  api.use('/public', publicRoutes)
  api.use(loadSession, guardWrites)
  // Templates and messages can carry pictures inside them; everything else is small.
  const large = jsonBody(24)
  const small = jsonBody(0.5)
  api.use((req, res, next) => (/^\/(mail|templates|admin)(\/|$)/.test(req.path) && req.user ? large : small)(req, res, next))
  api.use('/auth', authRoutes)
  api.use('/me', meRoutes)
  api.use('/avatars', avatarRoutes)
  api.use('/accounts', requireUser, accountRoutes)
  api.use('/mail', requireUser, mailRoutes)
  api.use('/uploads', requireUser, uploadRoutes)
  api.use('/files', requireUser, fileRoutes)
  api.use('/templates', requireUser, templateRoutes)
  api.use('/verification', requireUser, verificationRoutes)
  api.use('/notifications', requireUser, notificationRoutes)
  api.use('/events', requireUser, eventRoutes)
  api.use('/admin', adminRoutes)
  api.use((_req, _res, next) => next(new AppError(404, 'not_found', 'There is nothing at this address.')))
  app.use('/api', api)

  if (webDir) servePages(app, webDir, withSettings)
  app.use(onError)
  return app
}

/** Puts the name, colors and logo into the page, so it never flashes the default look first. */
export function withSettings(page: string): string {
  const settings = publicSettings()
  const title = settings.brand.name.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
  return embed(page.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`), 'settings', settings)
}

function onError(error: unknown, req: Request, res: Response, next: NextFunction) {
  if (!isDatabaseGone(error)) return answerError(error, req, res, next)
  console.error(`${req.method} ${req.path}: the database did not answer (${(error as { code?: string }).code}).`)
  answerError(new AppError(503, 'database', 'The database is not answering right now. Try again in a moment.'), req, res, next)
}
