import fs from 'node:fs'
import { Router, type Request } from 'express'
import { db } from '../db/index.ts'
import { badRequest, notFound } from '../lib/errors.ts'
import { me, oneFile, received, receiveFiles } from '../lib/http.ts'
import { limit } from '../lib/ratelimit.ts'
import { id, parse, z } from '../lib/validate.ts'
import { importFile, importUrl, type Imported } from '../templates/import.ts'
import { copyTemplate, listTemplates, saveTemplate, toTemplate } from '../templates/index.ts'

export const templateRoutes = Router()

async function readable(req: Request) {
  const row = await db.one('SELECT * FROM templates WHERE id = ? AND (user_id = ? OR (user_id IS NULL AND (published = 1 OR ? = 1)))', [parse(id, req.params.id), me(req).id, me(req).role === 'admin' ? 1 : 0])
  if (!row) throw notFound('That template')
  return row
}

templateRoutes.get('/', async (req, res) => {
  res.json(await listTemplates(me(req).id))
})

/** Reads a template from a file or a web page and hands it back for a look, before anything is saved. */
export async function readImport(req: Request): Promise<Imported> {
  limit(`import:${me(req).id}`, 40, 600)
  if (received(req).length) return importFile(await fs.promises.readFile(oneFile(req).path), oneFile(req).originalname)
  const { url } = parse(z.object({ url: z.string().trim().max(2000).optional() }), req.body)
  if (!url) throw badRequest('Choose a file or enter a web address.')
  return importUrl(/^https?:\/\//i.test(url) ? url : `https://${url}`)
}
templateRoutes.post('/import', receiveFiles('file', { count: 1, megabytes: () => 25 }), async (req, res) => {
  res.json(await readImport(req))
})

templateRoutes.get('/:id', async (req, res) => {
  res.json(toTemplate(await readable(req)))
})

templateRoutes.post('/', async (req, res) => {
  res.status(201).json(await saveTemplate(me(req).id, req.body, { by: me(req).id }))
})

templateRoutes.put('/:id', async (req, res) => {
  res.json(await saveTemplate(me(req).id, req.body, { id: parse(id, req.params.id), by: me(req).id }))
})

templateRoutes.post('/:id/duplicate', async (req, res) => {
  res.status(201).json(await copyTemplate(await readable(req), me(req).id, me(req).id))
})

templateRoutes.post('/:id/used', async (req, res) => {
  const row = await readable(req)
  // Setting updated_at to itself keeps "last edited" from changing when a template is merely used.
  await db.run('UPDATE templates SET uses = uses + 1, updated_at = updated_at WHERE id = ?', [row.id])
  res.json({ ok: true })
})

templateRoutes.delete('/:id', async (req, res) => {
  const { affected } = await db.run('DELETE FROM templates WHERE id = ? AND user_id = ?', [parse(id, req.params.id), me(req).id])
  if (!affected) throw notFound('That template')
  res.json({ ok: true })
})
