import { Router } from 'express'
import { db, tx } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { notFound } from '../lib/errors.ts'
import { me } from '../lib/http.ts'
import { id, parse, z } from '../lib/validate.ts'
import { copyTemplate, listLibrary, saveTemplate, toTemplate } from '../templates/index.ts'

/** Ready-made templates that every user sees. */
export const adminTemplateRoutes = Router()

const one = async (value: unknown) => {
  const row = await db.one('SELECT * FROM templates WHERE id = ?', [parse(id, value)])
  if (!row) throw notFound('That template')
  return row
}

adminTemplateRoutes.get('/', async (_req, res) => {
  res.json(await listLibrary())
})

adminTemplateRoutes.post('/', async (req, res) => {
  const template = await saveTemplate(null, req.body, { by: me(req).id })
  await audit(req, 'library.created', template.name)
  res.status(201).json(template)
})

adminTemplateRoutes.post('/order', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(id).max(1000) }), req.body)
  await tx(async (t) => {
    for (const [i, templateId] of ids.entries()) await t.run('UPDATE templates SET sort_order = ?, updated_at = updated_at WHERE id = ? AND user_id IS NULL', [i + 1, templateId])
  })
  res.json({ ok: true })
})

adminTemplateRoutes.put('/:id', async (req, res) => {
  const template = await saveTemplate(null, req.body, { id: parse(id, req.params.id), by: me(req).id })
  await audit(req, 'library.edited', template.name)
  res.json(template)
})

adminTemplateRoutes.patch('/:id', async (req, res) => {
  const row = await one(req.params.id)
  const { published } = parse(z.object({ published: z.boolean() }), req.body)
  await db.update('templates', { published }, { id: row.id })
  await audit(req, published ? 'library.shown' : 'library.hidden', row.name)
  res.json(toTemplate(await one(row.id)))
})

/** Copies any template into the library, including one that a user made. */
adminTemplateRoutes.post('/:id/copy', async (req, res) => {
  const template = await copyTemplate(await one(req.params.id), null, me(req).id)
  await audit(req, 'library.created', template.name)
  res.status(201).json(template)
})

adminTemplateRoutes.delete('/:id', async (req, res) => {
  const row = await one(req.params.id)
  await db.run('DELETE FROM templates WHERE id = ?', [row.id])
  await audit(req, row.user_id === null ? 'library.deleted' : 'template.deleted', row.name, row.user_id)
  res.json({ ok: true })
})
