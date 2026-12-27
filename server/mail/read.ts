import type { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { json } from '../db/index.ts'
import { notFound } from '../lib/errors.ts'
import { roughText } from '../lib/dom.ts'
import { escapeHtml, textToHtml } from '../lib/escape.ts'
import { html, isTooComplex } from '../lib/html-jobs.ts'
import type { MessageDetail } from '../../shared/types.ts'
import { findAccount, type AccountRow } from './accounts.ts'
import { withFolder } from './imap.ts'
import { getMessage, recipientsOf, toListItem, verifiedSenders, type MessageRow } from './list.ts'
import { decodeCharset, type FilePart, type Parts } from './structure.ts'
import { folderOf } from './sync.ts'

export const partsOf = (row: Pick<MessageRow, 'parts'>): Parts => json<Parts>(row.parts, { segments: [], files: [] })
export const attachmentUrl = (messageId: number, part: string) => `/api/mail/messages/${messageId}/attachments/${part}`

interface Body { html: string | null; text: string | null; hasRemoteContent: boolean; usedCids: string[]; textOnly?: boolean }

/** Recently opened messages, kept in memory only: message text is never written to the database. */
const recent = new Map<string, Body>()
const RECENT = 150
function remember(key: string, body: Body) {
  recent.delete(key)
  recent.set(key, body)
  if (recent.size > RECENT) recent.delete(recent.keys().next().value!)
}

async function place(row: MessageRow): Promise<{ account: AccountRow; path: string }> {
  const [account, folder] = await Promise.all([findAccount(row.account_id), folderOf(row.folder_id)])
  if (!account || !folder) throw notFound('That message')
  return { account, path: folder.path }
}

export async function readBody(row: MessageRow): Promise<Body> {
  const key = `${row.folder_id}:${row.uid}`
  const cached = recent.get(key)
  if (cached) {
    remember(key, cached)
    return cached
  }
  const parts = partsOf(row)
  const { account, path } = await place(row)
  const wanted = [...new Set(parts.segments.flatMap((s) => [s.html?.part, s.text?.part]).filter((p): p is string => Boolean(p)))]
  const content = new Map<string, Buffer>()
  if (wanted.length) {
    const result = await withFolder(account, 'work', path, (client) => client.downloadMany(String(row.uid), wanted, { uid: true }), { readOnly: true })
    for (const [part, value] of Object.entries(result ?? {})) if (value.content) content.set(part, value.content)
    if (!content.size) throw notFound('That message')
  }
  const read = (part: { part: string; charset: string } | undefined) => {
    const data = part && content.get(part.part)
    return data ? decodeCharset(data, part.charset) : null
  }
  const segments = parts.segments.map((s) => ({ html: read(s.html), text: read(s.text) }))
  const text = segments.map((s) => s.text ?? '').filter(Boolean).join('\n\n') || null
  let body: Body
  if (segments.some((s) => s.html)) {
    // Several text parts in a row (Apple Mail does this around pictures) are shown one after another.
    const source = segments.map((s) => s.html ?? (s.text ? `<div>${textToHtml(s.text)}</div>` : '')).join('\n')
    const pictures = new Map(parts.files.filter((f) => f.cid).map((f) => [f.cid!, `${attachmentUrl(row.id, f.part)}?inline=1`]))
    try {
      body = { ...(await html.cleanMail(source, pictures)), text }
    } catch (error) {
      if (!isTooComplex(error)) throw error
      body = { html: null, text: text ?? roughText(source), hasRemoteContent: false, usedCids: [], textOnly: true }
    }
  } else body = { html: null, text: text ?? '', hasRemoteContent: false, usedCids: [] }
  remember(key, body)
  return body
}

export const visibleFiles = (parts: Parts, usedCids: string[]): FilePart[] => parts.files.filter((f) => !(f.cid && usedCids.includes(f.cid)))

export async function openMessage(userId: number, id: number): Promise<MessageDetail> {
  const row = await getMessage(userId, id)
  const [body, verified] = await Promise.all([readBody(row), verifiedSenders([row])])
  const people = recipientsOf(row)
  return {
    ...toListItem(row, verified),
    cc: people.cc,
    bcc: people.bcc,
    replyTo: people.replyTo,
    messageId: row.message_id,
    folderRole: row.folder_role,
    size: row.size,
    html: body.html,
    text: body.text,
    hasRemoteContent: body.hasRemoteContent,
    textOnly: Boolean(body.textOnly),
    attachments: visibleFiles(partsOf(row), body.usedCids).map((f) => ({ part: f.part, name: f.name, mime: f.mime, size: f.size, inline: f.inline })),
  }
}

export function findFile(row: MessageRow, part: string): FilePart {
  const file = partsOf(row).files.find((f) => f.part === part)
  if (!file) throw notFound('That attachment')
  return file
}

/** Hands over one attachment as a stream, so large files are never held in memory. */
export async function streamAttachment<T>(row: MessageRow, part: string, use: (content: Readable, file: FilePart) => Promise<T>): Promise<T> {
  const file = findFile(row, part)
  const { account, path } = await place(row)
  return withFolder(
    account,
    'work',
    path,
    async (client) => {
      const found = await client.download(String(row.uid), part, { uid: true, decodeText: false })
      if (!found.content) throw notFound('That attachment')
      return use(found.content, file)
    },
    { readOnly: true, retry: false },
  )
}

export const attachmentBuffer = (row: MessageRow, part: string) => streamAttachment(row, part, async (content, file) => ({ data: await buffer(content), file }))

/** The complete message as the mail server has it, for saving as an .eml file. */
export async function rawMessage(row: MessageRow): Promise<Buffer> {
  const { account, path } = await place(row)
  return withFolder(
    account,
    'work',
    path,
    async (client) => {
      const found = await client.download(String(row.uid), undefined, { uid: true })
      if (!found.content) throw notFound('That message')
      return buffer(found.content)
    },
    { readOnly: true },
  )
}

/** The moment in the writer's own time zone, or in UTC when that is not known. */
function spokenDate(date: Date, timeZone?: string): string {
  const zone = { timeZone: timeZone || 'UTC' }
  try {
    const day = date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', ...zone })
    return `${day} at ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...zone })}${timeZone ? '' : ' UTC'}`
  } catch {
    // A time zone this server does not know.
    return spokenDate(date)
  }
}

/** How a message reads when it is quoted under a reply or passed on. */
export function quoteIntro(row: MessageRow, kind: 'reply' | 'forward', timeZone?: string): string {
  const when = spokenDate(row.date, timeZone)
  const sender = row.from_name ? `${row.from_name} <${row.from_email}>` : row.from_email
  if (kind === 'reply') return `On ${when}, ${escapeHtml(sender)} wrote:`
  const list = (people: { name: string; email: string }[]) => escapeHtml(people.map((p) => (p.name ? `${p.name} <${p.email}>` : p.email)).join(', '))
  const { to, cc } = recipientsOf(row)
  return ['---------- Forwarded message ----------', `From: ${escapeHtml(sender)}`, `Date: ${when}`, `Subject: ${escapeHtml(row.subject)}`, `To: ${list(to)}`, ...(cc.length ? [`Cc: ${list(cc)}`] : [])].join('<br>')
}
