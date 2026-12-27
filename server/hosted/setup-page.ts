import fs from 'node:fs'
import express, { type Express } from 'express'
import { defaultSettings } from '../../shared/settings.ts'
import type { SetupStart } from '../../shared/types.ts'
import { AppError, conflict, forbidden, invalid } from '../lib/errors.ts'
import { passwordProblem } from '../lib/password-rules.ts'
import { limit } from '../lib/ratelimit.ts'
import { jsonBody, unwrap } from '../lib/transport.ts'
import { email, name, parse, siteAddress, z } from '../lib/validate.ts'
import { checkReach } from '../mail/reach.ts'
import { answerError, embed, protect, servePages } from '../web.ts'
import { prefix, tryDatabase, type Login } from './database.ts'

export interface Admin {
  name: string
  email: string
  password: string
}
interface Options {
  webDir: string
  /** The key that saved mailbox passwords are locked with. It belongs to a database, so an old one needs its old key. */
  keyFile: string
  /** Set when the database is known already and only its administrator is missing. */
  known: Omit<Login, 'password'> | null
  finish(login: Login, admin: Admin | null, address: string): Promise<void>
}

const text = (message: string) => z.string({ error: message }).trim().min(1, message).max(200)
const loginInput = z.object({ database: text('Enter the name of the database.'), user: text('Enter the database user.'), password: text('Enter the password of the database user.') })
const adminInput = z.object({ name, email, password: z.string({ error: 'Choose a password.' }) })

/** What people see on the first visit: a page that asks for the database and the first administrator. */
export function createSetup({ webDir, keyFile, known, finish }: Options): Express {
  const app = express()
  app.set('trust proxy', 1)
  protect(app, () => false)

  const api = express.Router()
  // Asked by the page over https, to find out whether it can move there. That makes it another origin.
  api.get('/here', (_req, res) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }).json({ here: true })
  })
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next(req.get('X-Requested-With') === 'nightpost' ? undefined : forbidden('This request did not come from the app.'))
  })
  api.use(unwrap, jsonBody(0.1))

  /** Whoever gets here first could try out passwords, so the number of tries is small. */
  const check = async (ip: string | undefined, body: unknown) => {
    limit(`setup:${ip}`, 15, 600)
    limit('setup', 60, 600)
    return tryDatabase({ ...parse(loginInput, { ...(body as object), ...known }), ...known })
  }
  api.get('/reach', async (_req, res) => {
    res.json(await checkReach())
  })
  api.post('/database', async (req, res) => {
    const { hasAdmin } = await check(req.ip, req.body)
    res.json({ hasAdmin, needsKey: hasAdmin && !process.env.APP_SECRET && !fs.existsSync(keyFile) })
  })
  let busy = false
  api.post('/', async (req, res) => {
    const { login, hasAdmin } = await check(req.ip, req.body)
    const { address } = parse(z.object({ address: siteAddress }), req.body)
    const admin = hasAdmin ? null : parse(adminInput, req.body.admin)
    const problem = admin && passwordProblem(admin.password, defaultSettings.security.minPasswordLength, admin.email)
    if (problem) throw invalid({ password: problem })
    if (busy) throw conflict('The site is being set up already. Wait a moment, then reload the page.')
    busy = true
    try {
      await finish(login, admin, address)
    } finally {
      busy = false
    }
    res.json({ ok: true })
  })

  app.use('/api/setup', api)
  app.use('/api', (_req, _res, next) => next(new AppError(503, 'setup', 'This site has not been set up yet. Reload the page.')))
  const start: SetupStart = { prefix, database: known?.database ?? '', user: known?.user ?? '', known: known !== null, minPasswordLength: defaultSettings.security.minPasswordLength }
  servePages(app, webDir, (page) => embed(page, 'setup', start))
  app.use(answerError)
  return app
}
