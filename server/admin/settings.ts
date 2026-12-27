import fs from 'node:fs'
import { Router } from 'express'
import { audit } from '../lib/audit.ts'
import { randomToken } from '../lib/crypto.ts'
import { badRequest, conflict, invalid } from '../lib/errors.ts'
import { dirs, inside, remove } from '../lib/files.ts'
import { me, oneFile, receiveFiles } from '../lib/http.ts'
import { privateSettings, publicSettings, saveAddress, saveGoogle, saveSite, saveSmtp, settings } from '../lib/settings.ts'
import { sendSystemMail } from '../lib/system-mail.ts'
import { color, email, parse, siteAddress, z } from '../lib/validate.ts'
import { mailError } from '../mail/errors.ts'
import { checkReach } from '../mail/reach.ts'
import { mailPicture } from '../storage/thumbs.ts'

export const adminSettingsRoutes = Router()

const label = z.string({ error: 'Enter a label.' }).trim().min(1, 'Enter a label.').max(60)
const key = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/, 'Use small letters, numbers and _.')
const nav = z.array(z.object({ key, label, hidden: z.boolean() })).max(30)
const site = z.object({
  brand: z.object({
    name: z.string().trim().min(1, 'Enter a name.').max(40, 'Use 40 characters or fewer.'),
    tagline: z.string().trim().max(160),
    accent: color,
    folds: z.tuple([color, color, color, color]),
    blur: z.number().min(0).max(80),
    tint: z.number().min(0).max(100),
    corners: z.enum(['sharp', 'soft', 'round']),
  }),
  registration: z.object({ mode: z.enum(['open', 'approval', 'closed']), google: z.boolean() }),
  security: z.object({ minPasswordLength: z.number().int().min(8, 'At least 8.').max(64, 'At most 64.'), requireTwoFactor: z.enum(['off', 'admins', 'everyone']), sessionDays: z.number().int().min(1, 'At least 1 day.').max(365, 'At most 365 days.') }),
  providers: z.object({ gmail: z.boolean(), yahoo: z.boolean(), yandex: z.boolean(), custom: z.boolean() }),
  limits: z.object({ accountsPerUser: z.number().int().min(1, 'At least 1.').max(200, 'At most 200.'), attachmentMb: z.number().int().min(1, 'At least 1 MB.').max(50, 'Mail services refuse more than about 50 MB.'), fileMb: z.number().int().min(1, 'At least 1 MB.').max(2000, 'At most 2000 MB.') }),
  verification: z.object({ enabled: z.boolean(), instructions: z.string().trim().max(2000), requireDocument: z.boolean(), categories: z.array(label).max(30) }),
  templateCategories: z.array(label).max(40),
  profileFields: z
    .array(z.object({ key, label, type: z.enum(['text', 'textarea', 'number', 'date', 'select', 'url', 'phone']), options: z.array(z.string().trim().min(1).max(120)).max(100), required: z.boolean(), onSignUp: z.boolean() }))
    .max(40)
    .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, 'Two fields have the same name.')
    .refine((fields) => fields.every((f) => f.type !== 'select' || f.options.length), 'A list to choose from needs at least one option.'),
  nav: z.object({ user: nav, admin: nav }),
  dashboard: z.array(z.object({ key, hidden: z.boolean(), wide: z.boolean() })).max(30),
})

const all = () => ({ site: settings(), private: privateSettings(), public: publicSettings() })

adminSettingsRoutes.get('/', (_req, res) => {
  res.json(all())
})

adminSettingsRoutes.put('/', async (req, res) => {
  const { brand, ...rest } = parse(site.partial(), req.body)
  // Hiding the way back to this page would lock everyone out of it.
  if (rest.nav?.admin.some((item) => (item.key === 'customize' || item.key === 'settings') && item.hidden)) throw badRequest('Customize and Settings have to stay in the admin menu.')
  await saveSite({ ...rest, ...(brand ? { brand: { ...brand, logo: settings().brand.logo } } : {}) })
  await audit(req, 'settings.changed', Object.keys(req.body as object).join(', '))
  res.json(all())
})

adminSettingsRoutes.post('/logo', receiveFiles('file', { count: 1, megabytes: () => 4 }), async (req, res) => {
  const file = oneFile(req)
  const picture = await mailPicture(await fs.promises.readFile(file.path), file.mimetype)
  if (!picture || !/^image\/(png|jpeg|gif)$/.test(picture.mime)) throw badRequest('That picture could not be read. Use a PNG, SVG, JPEG or WebP.')
  const previous = settings().brand.logo
  const name = `${randomToken(9)}.${picture.mime.split('/')[1]!.replace('jpeg', 'jpg')}`
  await fs.promises.writeFile(inside(dirs.brand, name), picture.data, { mode: 0o600 })
  await saveSite({ brand: { ...settings().brand, logo: name } })
  if (previous) await remove(inside(dirs.brand, previous))
  await audit(req, 'settings.changed', 'logo')
  res.json(all())
})

adminSettingsRoutes.delete('/logo', async (req, res) => {
  const previous = settings().brand.logo
  await saveSite({ brand: { ...settings().brand, logo: null } })
  if (previous) await remove(inside(dirs.brand, previous))
  await audit(req, 'settings.changed', 'logo')
  res.json(all())
})

/* ---------- Connections ---------- */

/** Whether the big mail services can be reached from here at all. */
adminSettingsRoutes.get('/reach', async (_req, res) => {
  res.json(await checkReach())
})

adminSettingsRoutes.put('/address', async (req, res) => {
  if (!privateSettings().address.canChange) throw conflict('The address is set as APP_URL, which wins over this page.')
  const { url } = parse(z.object({ url: siteAddress }), req.body)
  await saveAddress(url)
  await audit(req, 'settings.changed', `address: ${url}`)
  res.json(all())
})

const smtp = z.object({
  host: z.string().trim().toLowerCase().max(190),
  port: z.coerce.number().int().min(1).max(65535),
  security: z.enum(['tls', 'starttls', 'none']),
  user: z.string().trim().max(190),
  password: z.string().max(500).optional(),
  from: z.union([z.literal(''), email]),
})

adminSettingsRoutes.put('/smtp', async (req, res) => {
  if (privateSettings().smtp.fromEnv) throw conflict('Outgoing mail is set on the server, which wins over this page.')
  const input = parse(smtp, req.body)
  const before = privateSettings().smtp
  if (before.hasPassword && !input.password && input.user && (input.host !== before.host || (input.security === 'none' && before.security !== 'none')))
    throw invalid({ password: 'Enter the password again. The saved one is only used with the server it was saved for.' })
  await saveSmtp({ ...input, password: input.password || undefined })
  await audit(req, 'settings.changed', 'outgoing mail')
  res.json(all())
})

adminSettingsRoutes.post('/smtp/test', async (req, res) => {
  const { to } = parse(z.object({ to: email.optional() }), req.body)
  const target = to ?? me(req).email
  try {
    await sendSystemMail({ to: target, subject: `Test from ${settings().brand.name}`, heading: 'It works', lines: ['This site can send mail. Password resets and notices will arrive like this one.'] })
  } catch (error) {
    const { host, port } = privateSettings().smtp
    throw mailError(error, 'custom', { host, port }, 'outgoing')
  }
  res.json({ ok: true, to: target })
})

adminSettingsRoutes.put('/google', async (req, res) => {
  if (privateSettings().google.fromEnv) throw conflict('Google sign-in is set on the server, which wins over this page.')
  const input = parse(z.object({ clientId: z.string().trim().max(300).refine((v) => !v || v.endsWith('.apps.googleusercontent.com'), 'A client ID ends with .apps.googleusercontent.com.'), clientSecret: z.string().trim().max(300).optional() }), req.body)
  await saveGoogle({ clientId: input.clientId, clientSecret: input.clientSecret || undefined })
  await audit(req, 'settings.changed', 'Google sign-in')
  res.json(all())
})
