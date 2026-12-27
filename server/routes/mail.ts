import { Router } from 'express'
import { zip } from 'fflate'
import { db } from '../db/index.ts'
import { badRequest } from '../lib/errors.ts'
import { fileHeaders, safeName } from '../lib/files.ts'
import { me } from '../lib/http.ts'
import { limit } from '../lib/ratelimit.ts'
import { id, parse, z } from '../lib/validate.ts'
import { listAccounts, toAccount } from '../mail/accounts.ts'
import { applyAction } from '../mail/actions.ts'
import { deleteDraft, getDraft, listDrafts, saveDraft } from '../mail/drafts.ts'
import { messageInput } from '../mail/input.ts'
import { getMessage, listMessages, refreshNow, suggestRecipients } from '../mail/list.ts'
import { attachmentBuffer, findFile, openMessage, partsOf, rawMessage, streamAttachment } from '../mail/read.ts'
import { sendMessage, startFrom } from '../mail/send.ts'
import { foldersOf, toFolder, type FolderRow } from '../mail/sync.ts'
import { recentFile, sendLocal } from '../storage/cache.ts'
import { bare, openSpace, outward, toTemporaryFile } from '../storage/index.ts'
import type { MailSummary } from '../../shared/types.ts'
import { cut } from '../lib/text.ts'

export const mailRoutes = Router()
const role = z.enum(['inbox', 'sent', 'drafts', 'trash', 'spam', 'archive', 'all', 'starred'])

/** Everything the sidebar shows: mailboxes, their folders and unread counts. */
mailRoutes.get('/summary', async (req, res) => {
  const accounts = await listAccounts(me(req).id)
  const [folders, drafts] = await Promise.all([
    Promise.all(accounts.map((account) => foldersOf(account).catch((): FolderRow[] => []))),
    db.value('SELECT COUNT(*) FROM drafts WHERE user_id = ?', [me(req).id]),
  ])
  const summary: MailSummary = { accounts: accounts.map(toAccount), folders: folders.flat().map(toFolder), drafts: drafts ?? 0 }
  res.json(summary)
})

const view = { accountId: id.optional(), folderId: id.optional(), role: role.optional() }

mailRoutes.get('/messages', async (req, res) => {
  const query = parse(
    z.object({ ...view, filter: z.enum(['unread', 'starred']).optional(), q: z.string().trim().max(300).optional().transform((q) => q || undefined), cursor: z.string().max(60).optional(), limit: z.coerce.number().int().min(10).max(100).default(40) }),
    req.query,
  )
  res.json(await listMessages(me(req).id, query))
})

mailRoutes.post('/refresh', async (req, res) => {
  limit(`refresh:${me(req).id}`, 90, 60)
  res.json({ problems: await refreshNow(me(req).id, parse(z.object(view), req.body)) })
})

mailRoutes.get('/messages/:id', async (req, res) => {
  res.json(await openMessage(me(req).id, parse(id, req.params.id)))
})

const VIEW = 400_000
mailRoutes.get('/messages/:id/raw', async (req, res) => {
  const row = await getMessage(me(req).id, parse(id, req.params.id))
  const name = `${cut(safeName(row.subject, 'message'), 120)}.eml`
  const raw = await rawMessage(row)
  res.set(fileHeaders(name, 'message/rfc822', false))
  // For reading, the beginning is enough: after it come the attachments, as endless lines of letters.
  if (!req.query.view || raw.length <= VIEW) return void res.send(raw)
  res.send(Buffer.concat([raw.subarray(0, VIEW), Buffer.from('\n\nThe rest is not shown here. Download the message to see all of it.\n')]))
})

mailRoutes.get('/messages/:id/attachments.zip', async (req, res) => {
  const row = await getMessage(me(req).id, parse(id, req.params.id))
  const files = partsOf(row).files.filter((f) => !(f.inline && f.cid))
  if (!files.length) throw badRequest('This message has no attachments.')
  if (files.reduce((sum, f) => sum + f.size, 0) > 80 * 1024 * 1024) throw badRequest('These attachments are too large to pack together. Download them one by one.')
  const content: Record<string, Uint8Array> = {}
  for (const file of files) {
    let name = file.name
    for (let n = 2; name in content; n++) name = file.name.replace(/(\.[^.]*)?$/, (ext) => ` (${n})${ext}`)
    content[name] = (await attachmentBuffer(row, file.part)).data
  }
  // Most attachments are compressed already; packing them again would only cost time.
  const packed = await new Promise<Uint8Array>((resolve, reject) => zip(content, { level: 0 }, (error, data) => (error ? reject(error) : resolve(data))))
  res.set(fileHeaders(`${cut(safeName(row.subject, 'attachments'), 100)}.zip`, 'application/zip', false)).send(Buffer.from(packed))
})

mailRoutes.get('/messages/:id/attachments/:part', async (req, res) => {
  const row = await getMessage(me(req).id, parse(id, req.params.id))
  const part = String(req.params.part)
  findFile(row, part)
  const file = await recentFile(`mail:${row.folder_id}:${row.uid}:${part}`, () => streamAttachment(row, part, (stream, f) => toTemporaryFile({ stream, name: f.name, mime: f.mime })))
  await sendLocal(res, file, req.query.inline === '1')
})

/** Keeps an attachment in the person's own file storage. */
mailRoutes.post('/messages/:id/attachments/:part/save', async (req, res) => {
  const row = await getMessage(me(req).id, parse(id, req.params.id))
  const input = parse(z.object({ space: z.string().max(30), folder: z.string().max(300).default('root') }), req.body)
  const store = await openSpace(me(req).id, input.space)
  const part = String(req.params.part)
  const file = await recentFile(`mail:${row.folder_id}:${row.uid}:${part}`, () => streamAttachment(row, part, (stream, f) => toTemporaryFile({ stream, name: f.name, mime: f.mime })))
  res.status(201).json(outward(input.space, await store.create(file, bare(input.folder))))
})

mailRoutes.post('/actions', async (req, res) => {
  const input = parse(
    z.object({ ids: z.array(id).min(1).max(500), action: z.enum(['read', 'unread', 'star', 'unstar', 'archive', 'trash', 'spam', 'inbox', 'move', 'delete']), folderId: id.optional() }),
    req.body,
  )
  res.json(await applyAction(me(req).id, input.ids, input.action, input.folderId))
})

/** Undo: puts messages back in the folders they came from. */
mailRoutes.post('/restore', async (req, res) => {
  const { items } = parse(z.object({ items: z.array(z.object({ id, folderId: id })).min(1).max(500) }), req.body)
  for (const [folderId, group] of Map.groupBy(items, (i) => i.folderId)) await applyAction(me(req).id, group.map((i) => i.id), 'move', folderId)
  res.json({ ok: true })
})

mailRoutes.get('/recipients', async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 100)
  res.json(q ? await suggestRecipients(me(req).id, q) : [])
})

/* ---------- Writing ---------- */

mailRoutes.post('/start', async (req, res) => {
  const input = parse(z.object({ id, mode: z.enum(['reply', 'replyAll', 'forward', 'edit']), timeZone: z.string().max(64).optional() }), req.body)
  res.json(await startFrom(me(req).id, input.id, input.mode, input.timeZone))
})

mailRoutes.post('/send', async (req, res) => {
  limit(`send:${me(req).id}`, 60, 600)
  const input = parse(messageInput.extend({ draftId: id.optional(), accountId: z.coerce.number({ error: 'Choose which mailbox to send from.' }).int().positive('Choose which mailbox to send from.') }), req.body)
  res.json(await sendMessage(me(req), input))
})

mailRoutes.get('/drafts', async (req, res) => {
  res.json(await listDrafts(me(req).id))
})
mailRoutes.get('/drafts/:id', async (req, res) => {
  res.json(await getDraft(me(req).id, parse(id, req.params.id)))
})
mailRoutes.post('/drafts', async (req, res) => {
  res.status(201).json(await saveDraft(me(req).id, parse(messageInput, req.body)))
})
mailRoutes.put('/drafts/:id', async (req, res) => {
  res.json(await saveDraft(me(req).id, parse(messageInput, req.body), parse(id, req.params.id)))
})
mailRoutes.delete('/drafts/:id', async (req, res) => {
  await deleteDraft(me(req).id, parse(id, req.params.id))
  res.json({ ok: true })
})
