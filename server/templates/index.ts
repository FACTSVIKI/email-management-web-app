import { MOST, readDesign, renderDesign, type Design } from '../../shared/blocks.ts'
import type { Template, TemplateSummary } from '../../shared/types.ts'
import { db, json, type Row } from '../db/index.ts'
import { invalid, notFound } from '../lib/errors.ts'
import { html as inHelper } from '../lib/html-jobs.ts'
import { cleanTemplate } from '../lib/html.ts'
import { parse, z } from '../lib/validate.ts'
import { library } from './library.ts'
import { MAX_HTML } from './import.ts'
import { cut } from '../lib/text.ts'

export const templateInput = z.object({
  name: z.string({ error: 'Name the template.' }).trim().min(1, 'Name the template.').max(160, 'Use 160 characters or fewer.'),
  category: z.string().trim().max(80).default(''),
  subject: z.string().trim().max(500, 'Use 500 characters or fewer.').default(''),
  source: z.enum(['blocks', 'html', 'import']),
  html: z.string().max(MAX_HTML, 'That template is too large. Use smaller pictures.').default(''),
  design: z.unknown().optional(),
  published: z.boolean().optional(),
})
export type TemplateInput = z.infer<typeof templateInput>

const LIGHT = 'id, user_id, name, category, subject, source, published, uses, sort_order, updated_at'

export const toSummary = (row: Row): TemplateSummary => ({ id: row.id, owner: row.user_id === null ? 'library' : 'me', name: row.name, category: row.category, subject: row.subject, source: row.source, published: Boolean(row.published), uses: row.uses, updatedAt: row.updated_at.toISOString() })
export const toTemplate = (row: Row): Template => ({ ...toSummary(row), html: row.html, design: json(row.design, null) })

/** A person's own templates, then the ready-made ones. */
export async function listTemplates(userId: number): Promise<TemplateSummary[]> {
  const rows = await db.rows(`SELECT ${LIGHT} FROM templates WHERE user_id = ? OR (user_id IS NULL AND published = 1) ORDER BY user_id IS NULL, IF(user_id IS NULL, sort_order, 0), updated_at DESC, id DESC`, [userId])
  return rows.map(toSummary)
}
export const listLibrary = async () => (await db.rows(`SELECT ${LIGHT} FROM templates WHERE user_id IS NULL ORDER BY sort_order, id`)).map(toSummary)

/** Blocks are drawn here again, so the saved HTML always matches the saved design. */
async function content(input: TemplateInput): Promise<{ html: string; design: unknown }> {
  if (input.source === 'blocks') {
    const design = readDesign(input.design)
    if (!design) throw invalid({ design: 'This template has no blocks.' })
    if ((input.design as Design).blocks.length > MOST.blocks) throw invalid({ design: `A template can have up to ${MOST.blocks} blocks.` })
    const html = await inHelper.cleanTemplate(renderDesign(design, { title: input.name }))
    if (html.length > MAX_HTML) throw invalid({ html: 'That template is too large. Use smaller pictures.' })
    return { html, design }
  }
  if (!input.html.trim()) throw invalid({ html: 'Add some HTML first.' })
  return { html: await inHelper.cleanTemplate(input.html), design: null }
}

export async function saveTemplate(owner: number | null, raw: unknown, options: { id?: number; by: number }): Promise<Template> {
  const input = parse(templateInput, raw)
  const data = { name: input.name, category: input.category, subject: input.subject, source: input.source, ...(await content(input)), published: input.published }
  let id = options.id
  if (id) {
    if (!(await db.one('SELECT id FROM templates WHERE id = ? AND user_id <=> ?', [id, owner]))) throw notFound('That template')
    await db.update('templates', { ...data, design: data.design ?? null }, { id })
  } else {
    const last = owner === null ? await db.value('SELECT MAX(sort_order) FROM templates WHERE user_id IS NULL') : 0
    id = await db.insert('templates', { ...data, user_id: owner, created_by: options.by, sort_order: (last ?? 0) + 1 })
  }
  return toTemplate((await db.one('SELECT * FROM templates WHERE id = ?', [id]))!)
}

export async function copyTemplate(row: Row, owner: number | null, by: number): Promise<Template> {
  const last = owner === null ? await db.value('SELECT MAX(sort_order) FROM templates WHERE user_id IS NULL') : 0
  const id = await db.insert('templates', {
    user_id: owner, name: row.user_id === owner ? cut(`${row.name} (copy)`, 160) : row.name, category: row.category, subject: row.subject, source: row.source, html: row.html,
    design: json(row.design, null), created_by: by, sort_order: (last ?? 0) + 1,
  })
  return toTemplate((await db.one('SELECT * FROM templates WHERE id = ?', [id]))!)
}

export async function seedLibrary(): Promise<number> {
  if (await db.value('SELECT COUNT(*) FROM templates WHERE user_id IS NULL')) return 0
  const items = library()
  for (const [i, item] of items.entries())
    await db.insert('templates', { user_id: null, name: item.name, category: item.category, subject: item.subject, source: 'blocks', html: cleanTemplate(renderDesign(item.design, { title: item.name })), design: item.design, sort_order: i + 1 })
  return items.length
}
