import fs from 'node:fs'
import nodemailer from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer'
import { db } from '../db/index.ts'
import { randomToken } from '../lib/crypto.ts'
import { AppError, badRequest } from '../lib/errors.ts'
import { extension } from '../lib/files.ts'
import { roughText } from '../lib/dom.ts'
import { textToHtml } from '../lib/escape.ts'
import { html, isTooComplex } from '../lib/html-jobs.ts'
import { settings } from '../lib/settings.ts'
import { deleteUploads, getUpload, getUploads, saveUpload, uploadPath } from '../lib/uploads.ts'
import type { Address, Draft, ReplyContext, ServerSettings, Upload } from '../../shared/types.ts'
import { getAccount, listAccounts, setStatus, withCredentials, type AccountRow } from './accounts.ts'
import { mailError } from './errors.ts'
import { withFolder } from './imap.ts'
import { getMessage, recipientsOf, type MessageRow } from './list.ts'
import { applyAction, markAnswered } from './actions.ts'
import { attachmentBuffer, partsOf, quoteIntro, readBody, streamAttachment, visibleFiles } from './read.ts'
import { folderByRole, folderOf, syncFolder } from './sync.ts'
import { eitherWay, smtpOptions } from './verify.ts'
import { deleteDraft } from './drafts.ts'
import { openStoredFile } from '../storage/index.ts'
import { cut } from '../lib/text.ts'

export interface SendInput {
  draftId?: number
  accountId: number
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  html: string
  attachments: string[]
  reply: ReplyContext | null
}

interface Picture { name: string; mime: string; data: Buffer }

/** Fetches a picture that the message shows but that only exists inside this app. */
async function loadPicture(userId: number, url: string): Promise<Picture | null> {
  const data = url.match(/^data:(image\/[\w.+-]+)(?:;[^,]*?)?(;base64)?,(.*)$/is)
  if (data) {
    const mime = data[1]!.toLowerCase()
    return { mime, name: `image.${mime.split('/')[1]!.replace('jpeg', 'jpg').replace('svg+xml', 'svg')}`, data: Buffer.from(data[2] ? data[3]! : decodeURIComponent(data[3]!), data[2] ? 'base64' : 'utf8') }
  }
  const upload = url.match(/^\/api\/uploads\/([\w-]+)/)
  if (upload) {
    const found = await getUpload(userId, upload[1]!).catch(() => null)
    return found && { mime: found.mime, name: found.name, data: await fs.promises.readFile(uploadPath(found.id)) }
  }
  const inMail = url.match(/^\/api\/mail\/messages\/(\d+)\/attachments\/([\d.]+)/)
  if (inMail) {
    const row = await getMessage(userId, Number(inMail[1])).catch(() => null)
    if (!row) return null
    const { data: bytes, file } = await attachmentBuffer(row, inMail[2]!)
    return { mime: file.mime, name: file.name, data: bytes }
  }
  const stored = url.match(/^\/api\/files\/content\?(?:.*&(?:amp;)?)?id=([^&]+)/)
  if (stored) {
    const file = await openStoredFile(userId, decodeURIComponent(stored[1]!)).catch(() => null)
    return file && { mime: file.mime, name: file.name, data: file.data }
  }
  return null
}

const allowance = () => settings().limits.attachmentMb * 1024 * 1024
const own = (account: AccountRow) => account.email.split('@')[1]!

export async function sendMessage(user: { id: number; name: string }, input: SendInput): Promise<{ rejected: string[] }> {
  const account = await getAccount(user.id, input.accountId)
  const people = [...input.to, ...input.cc, ...input.bcc]
  if (!people.length) throw badRequest('Add at least one recipient.')
  const attachments = await getUploads(user.id, input.attachments)
  if (attachments.length !== input.attachments.length) throw badRequest('One of the attachments is no longer available. Remove it and attach it again.')
  // Pictures that only exist inside this app travel along as attachments, each once.
  const pictures: (Picture & { cid: string })[] = []
  const cids = new Map<string, string>()
  for (const url of /data:|\/api\//i.test(input.html) ? await html.localPictures(input.html) : []) {
    const picture = await loadPicture(user.id, url.trim())
    if (!picture) continue
    const cid = `picture${pictures.length + 1}.${randomToken(6)}@${own(account)}`
    pictures.push({ ...picture, cid })
    cids.set(url, cid)
  }
  const size = attachments.reduce((sum, a) => sum + a.size, 0) + pictures.reduce((sum, p) => sum + p.data.length, 0)
  if (size > allowance()) throw badRequest(`The attachments add up to more than ${settings().limits.attachmentMb} MB. Share large files as a Google Drive link instead.`)

  const content = await html.prepareOutgoing(input.html, cids)

  const messageId = `<${randomToken(18)}@${own(account)}>`
  const from = { name: account.display_name || user.name, address: account.email }
  const addresses = (list: Address[]) => list.map((a) => ({ name: a.name, address: a.email }))
  const mail = new MailComposer({
    from,
    to: addresses(input.to),
    cc: addresses(input.cc),
    bcc: addresses(input.bcc),
    subject: input.subject,
    messageId,
    date: new Date(),
    ...(input.reply && input.reply.kind !== 'draft' && input.reply.inReplyTo ? { inReplyTo: input.reply.inReplyTo, references: input.reply.references.join(' ') } : {}),
    html: content.html,
    text: content.text,
    attachments: [
      ...pictures.map((p) => ({ cid: p.cid, content: p.data, contentType: p.mime, filename: p.name, contentDisposition: 'inline' as const })),
      ...attachments.map((a) => ({ filename: a.name, path: uploadPath(a.id), contentType: a.mime })),
    ],
  }).compile()
  // Blind copies are stripped from what recipients get, but kept in the sender's own Sent folder.
  const outgoing = await mail.build()
  mail.keepBcc = true
  const copy = input.bcc.length ? await mail.build() : outgoing

  const info = await deliver(account, { from: account.email, to: people.map((p) => p.email) }, outgoing)
  await afterSending(user.id, account, input, { messageId, size: outgoing.length, attachments, copy }).catch((error) => console.error('Sent, but the follow-up steps failed:', error))
  return { rejected: info.rejected }
}

async function deliver(account: AccountRow, envelope: { from: string; to: string[] }, raw: Buffer): Promise<{ rejected: string[] }> {
  const server = { host: account.smtp_host, port: account.smtp_port, security: account.smtp_security }
  const hand = (to: ServerSettings) =>
    withCredentials(account, async (login) => {
      const transport = nodemailer.createTransport({
        ...(await smtpOptions(to)),
        auth: 'pass' in login ? login : { type: 'OAuth2', user: login.user, accessToken: login.accessToken },
      })
      try {
        return await transport.sendMail({ envelope, raw })
      } finally {
        transport.close()
      }
    })
  try {
    const { result: info, server: used } = await eitherWay(server, hand)
    // The way that works here is the one to take from now on.
    if (used !== server) await db.update('mail_accounts', { smtp_port: used.port, smtp_security: used.security }, { id: account.id }).catch(() => {})
    return { rejected: ((info.rejected ?? []) as (string | { address: string })[]).map((r) => (typeof r === 'string' ? r : r.address)) }
  } catch (error) {
    const e = error as { code?: string; rejected?: string[]; response?: string; responseCode?: number }
    if (e.code === 'EENVELOPE' && e.rejected?.length) throw new AppError(422, 'recipients_refused', `The mail server refused ${e.rejected.join(', ')}. ${(e.response ?? '').slice(0, 200)}`.trim())
    const problem = mailError(error, account, server, 'outgoing')
    if (problem.code === 'mail_auth' || problem.code === 'google_expired') await setStatus(account, 'auth_error', problem.message)
    throw problem
  }
}

async function afterSending(userId: number, account: AccountRow, input: SendInput, sent: { messageId: string; size: number; attachments: Upload[]; copy: Buffer }): Promise<void> {
  const people = [...input.to, ...input.cc, ...input.bcc]
  await db.insert('sent_messages', {
    user_id: userId, account_id: account.id, message_id: sent.messageId, from_email: account.email, subject: cut(input.subject, 1000),
    recipients: people.map((p) => p.email), attachment_count: sent.attachments.length, size: sent.size,
  })
  for (const person of people)
    await db.run(
      `INSERT INTO contacts (user_id, email, name) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE uses = uses + 1, last_used_at = UTC_TIMESTAMP(3), name = IF(VALUES(name) = '', name, VALUES(name))`,
      [userId, person.email, cut(person.name, 160)],
    )
  void keepCopy(account, sent.messageId, sent.copy).catch((error) => console.error(`Could not save a sent copy for mailbox ${account.id}:`, error.message))
  if (input.reply) {
    const source = await getMessage(userId, input.reply.sourceId).catch(() => null)
    if (source && input.reply.kind === 'reply') void markAnswered(source).catch(() => {})
    if (source && input.reply.kind === 'draft') void applyAction(userId, [source.id], 'delete').catch(() => {})
  }
  if (input.draftId) await deleteDraft(userId, input.draftId)
  const inline = [...input.html.matchAll(/\/api\/uploads\/([\w-]+)/g)].map((m) => m[1]!)
  await deleteUploads(userId, [...sent.attachments.map((a) => a.id), ...inline])
}

/** Puts the message in Sent, unless the provider already did that itself. */
async function keepCopy(account: AccountRow, messageId: string, raw: Buffer): Promise<void> {
  const folder = await folderByRole(account, 'sent')
  if (!folder) return
  const present = () =>
    withFolder(account, 'work', folder.path, async (client) => ((await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []).length > 0, { readOnly: true })
  // Gmail files every message sent through it. Others differ, so give them a moment and then look.
  for (const delay of account.provider === 'gmail' ? [1500, 4000] : [1500]) {
    await new Promise((r) => setTimeout(r, delay))
    if (await present()) return syncFolder(account, folder.id)
  }
  if (account.provider !== 'gmail') await withFolder(account, 'work', folder.path, (client) => client.append(folder.path, raw, ['\\Seen']), { retry: false })
  await syncFolder(account, folder.id)
}

/* ---------- Replying and forwarding ---------- */

const prefixed = (subject: string, prefix: 'Re' | 'Fwd') => (new RegExp(prefix === 'Re' ? '^(re|aw|sv|antw|odp)(\\[\\d+\\])?\\s*:' : '^(fwd?|wg|tr)\\s*:', 'i').test(subject) ? subject : `${prefix}: ${subject}`)

async function referencesOf(row: MessageRow): Promise<string[]> {
  const account = (await db.one<AccountRow>('SELECT * FROM mail_accounts WHERE id = ?', [row.account_id]))!
  const folder = await folderOf(row.folder_id)
  if (!folder) return []
  const message = await withFolder(account, 'work', folder.path, (client) => client.fetchOne(String(row.uid), { headers: ['references'] }, { uid: true }), { readOnly: true })
  const header = message && message.headers ? message.headers.toString('latin1') : ''
  return (header.match(/<[^<>\s]+>/g) ?? []).slice(-20)
}

/** Everything the compose window needs to start a reply, a forward, or to continue a draft from another app. */
export async function startFrom(userId: number, id: number, mode: 'reply' | 'replyAll' | 'forward' | 'edit', timeZone?: string): Promise<Omit<Draft, 'id' | 'updatedAt'>> {
  const row = await getMessage(userId, id)
  const body = await readBody(row)
  const people = recipientsOf(row)
  const words = (text: string) => `<div>${textToHtml(text)}</div>`
  const content = body.html
    ? await html.quote(body.html).catch((error) => {
        if (!isTooComplex(error)) throw error
        return words(body.text ?? roughText(body.html!))
      })
    : words(body.text ?? '')
  const files = visibleFiles(partsOf(row), body.usedCids)
  const importFiles = async () => {
    const out: Upload[] = []
    let room = allowance()
    for (const file of files) {
      room -= file.size
      if (room < 0) throw badRequest(`The attachments of this message are larger than ${settings().limits.attachmentMb} MB, too large to send on.`)
      out.push(await streamAttachment(row, file.part, (stream, f) => saveUpload(userId, { name: f.name, mime: f.mime }, { stream })))
    }
    return out
  }

  if (mode === 'edit')
    return { accountId: row.account_id, to: people.to, cc: people.cc, bcc: people.bcc, subject: row.subject, html: content, attachments: await importFiles(), reply: { kind: 'draft', sourceId: row.id, inReplyTo: null, references: [] } }

  const kind = mode === 'forward' ? 'forward' : 'reply'
  const quote =
    kind === 'forward'
      ? `<div data-np="quote"><p style="color:#5f6368">${quoteIntro(row, 'forward', timeZone)}</p>${content}</div>`
      : `<div data-np="quote"><p style="color:#5f6368">${quoteIntro(row, 'reply', timeZone)}</p><blockquote style="margin:0 0 0 .8ex;border-left:2px solid #c9ccd1;padding-left:1ex">${content}</blockquote></div>`
  const references = row.message_id ? [...(await referencesOf(row).catch(() => [])), row.message_id] : []
  const reply: ReplyContext = { kind, sourceId: row.id, inReplyTo: kind === 'reply' ? row.message_id : null, references: kind === 'reply' ? references : [] }
  if (kind === 'forward') return { accountId: row.account_id, to: [], cc: [], bcc: [], subject: prefixed(row.subject, 'Fwd'), html: quote, attachments: await importFiles(), reply }

  const mine = new Set((await listAccounts(userId)).map((a) => a.email))
  // Replying to something this mailbox sent continues that conversation with the people it went to.
  const sentByMe = row.from_email === row.account_email
  const to = sentByMe && people.to.length ? people.to : people.replyTo.length ? people.replyTo : [{ name: row.from_name, email: row.from_email }]
  const taken = new Set([...to.map((a) => a.email), ...mine])
  const cc = mode === 'replyAll' ? [...(sentByMe ? [] : people.to), ...people.cc].filter((a) => !taken.has(a.email) && taken.add(a.email)) : []
  return { accountId: row.account_id, to: to.filter((a) => a.email), cc, bcc: [], subject: prefixed(row.subject, 'Re'), html: quote, attachments: [], reply }
}

export const isPicture = (name: string) => ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'].includes(extension(name))
