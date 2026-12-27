import fs from 'node:fs'
import { Router } from 'express'
import { db } from '../db/index.ts'
import { notFound } from '../lib/errors.ts'
import { dirs, inside } from '../lib/files.ts'
import { limit } from '../lib/ratelimit.ts'
import { publicSettings, settings } from '../lib/settings.ts'

/** Open to everyone, signed in or not. */
export const publicRoutes = Router()

publicRoutes.get('/settings', (_req, res) => {
  res.json(publicSettings())
})

publicRoutes.get('/logo', (_req, res) => {
  const logo = settings().brand.logo
  if (!logo || !fs.existsSync(inside(dirs.brand, logo))) throw notFound('The logo')
  res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" })
  res.type(logo.split('.').pop()!)
  fs.createReadStream(inside(dirs.brand, logo)).pipe(res)
})

/** Lets anyone who received a mail check that the address really holds the blue tick. */
publicRoutes.get('/verified/:code', async (req, res) => {
  limit(`verified:${req.ip}`, 60, 60)
  const code = String(req.params.code).toUpperCase()
  const row = /^[A-Z0-9]{16}$/.test(code)
    ? await db.one<{ email: string; verified_name: string; verified_at: Date }>(
        "SELECT a.email, a.verified_name, a.verified_at FROM mail_accounts a JOIN users u ON u.id = a.user_id WHERE a.verified_code = ? AND a.verified_at IS NOT NULL AND u.status = 'active'",
        [code],
      )
    : null
  res.json(row ? { valid: true, email: row.email, name: row.verified_name, since: row.verified_at.toISOString() } : { valid: false })
})
