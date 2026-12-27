import { Router } from 'express'
import { strToU8, zip } from 'fflate'
import type { DataColumn, DataField, DatasetInfo } from '../../shared/types.ts'
import { describeDevice, type UserRow } from '../auth/sessions.ts'
import { db, isDuplicate, json, type Row } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { badRequest, invalid, notFound } from '../lib/errors.ts'
import { disconnect } from '../lib/events.ts'
import { fileHeaders } from '../lib/files.ts'
import { me } from '../lib/http.ts'
import { notify } from '../lib/notify.ts'
import { settings } from '../lib/settings.ts'
import { deleteUser, removeFiles } from '../lib/users.ts'
import { email, id, parse, z } from '../lib/validate.ts'
import { dropDocuments } from '../lib/verification.ts'
import { findAccount, removeAccount } from '../mail/accounts.ts'
import { deleteDraft } from '../mail/drafts.ts'
import { MailboxStore } from '../storage/mailbox.ts'
import { likeText, PAGE_SIZE } from './common.ts'

type Values = Record<string, unknown>
interface Dataset {
  key: string
  label: string
  description: string
  from: string
  /** Column key to SQL. The first one must be the id. */
  select: Record<string, string>
  columns: DataColumn[]
  search: string[]
  order: string
  page?: string
  add?: { fields: DataField[]; run: (values: Values, by: UserRow) => Promise<string> }
  edit?: { fields: DataField[]; run: (id: number, values: Values) => Promise<void> }
  remove?: { note: string; run: (id: string, by: UserRow) => Promise<string> }
  /** Last touches before a row is shown or exported. */
  shape?: (row: Row) => Row
}

const text = (key: string, label: string): DataColumn => ({ key, label, kind: 'text' })
const date = (key: string, label: string): DataColumn => ({ key, label, kind: 'date' })
const number = (key: string, label: string): DataColumn => ({ key, label, kind: 'number' })
const bool = (key: string, label: string): DataColumn => ({ key, label, kind: 'bool' })
const field = (key: string, label: string, type: DataField['type'] = 'text', required = true): DataField => ({ key, label, type, required })
const OWNER = "CONCAT(u.name, ' <', u.email, '>')"
const found = async (sql: string, value: unknown, what: string) => {
  const row = await db.one(sql, [value])
  if (!row) throw notFound(what)
  return row
}

/** Every kind of record the site keeps. Passwords, tokens, 2-step secrets and message text are never part of any of them. */
const datasets: Dataset[] = [
  {
    key: 'users', label: 'Users', description: 'Names, sign-in addresses, roles and profile fields', page: '/admin/users',
    from: 'users u',
    select: { id: 'u.id', name: 'u.name', email: 'u.email', role: 'u.role', status: 'u.status', twoFactor: 'u.totp_enabled', custom: 'u.custom_fields', lastSignIn: 'u.last_login_at', created: 'u.created_at' },
    columns: [text('name', 'Name'), text('email', 'Email'), text('role', 'Role'), text('status', 'Status'), bool('twoFactor', '2-step verification'), date('lastSignIn', 'Last sign-in'), date('created', 'Joined')],
    search: ['u.name', 'u.email'], order: 'u.id DESC',
    remove: {
      note: 'Deletes the person and everything this app stores about them. Their mail at Gmail, Yahoo and so on is not touched.',
      async run(userId, by) {
        const user = (await found('SELECT * FROM users WHERE id = ?', userId, 'That user')) as UserRow
        if (user.id === by.id) throw badRequest('You can’t delete yourself here. Use Settings if you want to leave.')
        await deleteUser(user)
        return user.email
      },
    },
    shape({ custom, ...row }) {
      const values = json<Record<string, string>>(custom, {})
      return { ...row, ...Object.fromEntries(settings().profileFields.map((f) => [f.label, values[f.key] ?? ''])) }
    },
  },
  {
    key: 'mailboxes', label: 'Mailboxes', description: 'Connected addresses and when their saved credentials last changed', page: '/admin/accounts',
    from: 'mail_accounts a JOIN users u ON u.id = a.user_id',
    select: { id: 'a.id', user: OWNER, email: 'a.email', provider: 'a.provider', signIn: "IF(a.auth_type = 'oauth', 'Google sign-in', 'Password')", status: 'a.status', verified: 'a.verified_at IS NOT NULL', credentials: 'a.secret_updated_at', incoming: "CONCAT(a.imap_host, ':', a.imap_port)", outgoing: "CONCAT(a.smtp_host, ':', a.smtp_port)", added: 'a.created_at' },
    columns: [text('email', 'Address'), text('user', 'Owner'), text('provider', 'Service'), text('signIn', 'Signs in with'), text('status', 'Status'), bool('verified', 'Blue tick'), date('credentials', 'Credentials saved'), date('added', 'Added')],
    search: ['a.email', 'u.name', 'u.email'], order: 'a.id DESC',
    remove: {
      note: 'Disconnects the mailbox and deletes its saved credentials. The mailbox itself is not changed.',
      async run(accountId) {
        const account = await findAccount(Number(accountId))
        if (!account) throw notFound('That mailbox')
        await removeFiles(account.id)
        await removeAccount(account)
        return account.email
      },
    },
  },
  {
    key: 'contacts', label: 'Contacts', description: 'People each user has written to',
    from: 'contacts c JOIN users u ON u.id = c.user_id',
    select: { id: 'c.id', user: OWNER, name: 'c.name', email: 'c.email', uses: 'c.uses', lastUsed: 'c.last_used_at' },
    columns: [text('name', 'Name'), text('email', 'Email'), text('user', 'Belongs to'), number('uses', 'Times used'), date('lastUsed', 'Last used')],
    search: ['c.name', 'c.email', 'u.name', 'u.email'], order: 'c.id DESC',
    add: {
      fields: [field('userId', 'Belongs to', 'user'), field('name', 'Name', 'text', false), field('email', 'Email', 'email')],
      async run(values) {
        const input = parse(z.object({ userId: id, name: z.string().trim().max(160).default(''), email }), values)
        await saveContact(() => db.insert('contacts', { user_id: input.userId, name: input.name, email: input.email, uses: 0 }))
        return input.email
      },
    },
    edit: {
      fields: [field('name', 'Name', 'text', false), field('email', 'Email', 'email')],
      async run(contactId, values) {
        const input = parse(z.object({ name: z.string().trim().max(160).default(''), email }), values)
        await saveContact(() => db.update('contacts', { name: input.name, email: input.email }, { id: contactId }))
      },
    },
    remove: {
      note: 'Removes the contact from this person’s suggestions.',
      async run(contactId) {
        const row = await found('SELECT * FROM contacts WHERE id = ?', contactId, 'That contact')
        await db.run('DELETE FROM contacts WHERE id = ?', [row.id])
        return row.email
      },
    },
  },
  {
    key: 'templates', label: 'Users’ templates', description: 'Templates people made or imported themselves',
    from: 'templates t JOIN users u ON u.id = t.user_id',
    select: { id: 't.id', user: OWNER, name: 't.name', category: 't.category', subject: 't.subject', source: 't.source', uses: 't.uses', updated: 't.updated_at' },
    columns: [text('name', 'Name'), text('user', 'Owner'), text('category', 'Category'), text('subject', 'Subject'), number('uses', 'Times used'), date('updated', 'Last edited')],
    search: ['t.name', 't.subject', 'u.name', 'u.email'], order: 't.id DESC',
    edit: {
      fields: [field('name', 'Name'), field('category', 'Category', 'text', false), field('subject', 'Subject', 'text', false)],
      async run(templateId, values) {
        const input = parse(z.object({ name: z.string().trim().min(1, 'Enter a name.').max(160), category: z.string().trim().max(80).default(''), subject: z.string().trim().max(500).default('') }), values)
        await db.update('templates', input, { id: templateId })
      },
    },
    remove: {
      note: 'Deletes the template for its owner.',
      async run(templateId) {
        const row = await found('SELECT id, name FROM templates WHERE id = ? AND user_id IS NOT NULL', templateId, 'That template')
        await db.run('DELETE FROM templates WHERE id = ?', [row.id])
        return row.name
      },
    },
  },
  {
    key: 'files', label: 'Stored files', description: 'Files kept inside mailboxes. Names and sizes only',
    from: 'stored_files f JOIN mail_accounts a ON a.id = f.account_id JOIN users u ON u.id = a.user_id AND f.is_folder = 0',
    select: { id: 'f.id', user: OWNER, mailbox: 'a.email', name: 'f.name', type: 'f.mime', size: 'f.size', modified: 'f.updated_at' },
    columns: [text('name', 'Name'), text('mailbox', 'Kept in'), text('user', 'Owner'), text('type', 'Type'), { key: 'size', label: 'Size', kind: 'size' }, date('modified', 'Changed')],
    search: ['f.name', 'a.email', 'u.name', 'u.email'], order: 'f.id DESC',
    edit: {
      fields: [field('name', 'Name')],
      async run(fileId, values) {
        const input = parse(z.object({ name: z.string().trim().min(1, 'Enter a name.').max(200) }), values)
        const { store } = await storedFile(fileId)
        await store.update(String(fileId), { name: input.name })
      },
    },
    remove: {
      note: 'Moves the file to the bin of the mailbox it is kept in.',
      async run(fileId) {
        const { store, row } = await storedFile(Number(fileId))
        await store.trash(String(row.id))
        return row.name
      },
    },
  },
  {
    key: 'drafts', label: 'Drafts', description: 'Unsent messages. Who and when, not what they say',
    from: 'drafts d JOIN users u ON u.id = d.user_id LEFT JOIN mail_accounts a ON a.id = d.account_id',
    select: { id: 'd.id', user: OWNER, mailbox: 'a.email', attachments: 'JSON_LENGTH(d.attachments)', started: 'd.created_at', updated: 'd.updated_at' },
    columns: [text('user', 'Owner'), text('mailbox', 'Mailbox'), number('attachments', 'Attachments'), date('started', 'Started'), date('updated', 'Last edited')],
    search: ['u.name', 'u.email', 'a.email'], order: 'd.id DESC',
    remove: {
      note: 'Deletes the draft and its attachments.',
      async run(draftId) {
        const row = await found('SELECT d.id, d.user_id, u.email FROM drafts d JOIN users u ON u.id = d.user_id WHERE d.id = ?', draftId, 'That draft')
        await deleteDraft(row.user_id, row.id)
        return `Draft of ${row.email}`
      },
    },
  },
  {
    key: 'sent', label: 'Sent log', description: 'When messages went out and from where. Not who got them or what they said',
    from: 'sent_messages s JOIN users u ON u.id = s.user_id',
    select: { id: 's.id', user: OWNER, from: 's.from_email', recipients: 'JSON_LENGTH(s.recipients)', attachments: 's.attachment_count', size: 's.size', sent: 's.sent_at' },
    columns: [text('from', 'From'), text('user', 'User'), number('recipients', 'Recipients'), number('attachments', 'Attachments'), { key: 'size', label: 'Size', kind: 'size' }, date('sent', 'Sent')],
    search: ['s.from_email', 'u.name', 'u.email'], order: 's.id DESC',
    remove: {
      note: 'Removes the line from this log. The message itself is not affected.',
      async run(sentId) {
        const row = await found('SELECT id, from_email FROM sent_messages WHERE id = ?', sentId, 'That entry')
        await db.run('DELETE FROM sent_messages WHERE id = ?', [row.id])
        return `Log entry of ${row.from_email}`
      },
    },
  },
  {
    key: 'verification', label: 'Verifications', description: 'Requests for the blue tick and how they were answered', page: '/admin/verification',
    from: 'verification_requests r JOIN mail_accounts a ON a.id = r.account_id JOIN users u ON u.id = r.user_id',
    select: { id: 'r.id', user: OWNER, mailbox: 'a.email', name: 'r.full_name', category: 'r.category', status: 'r.status', asked: 'r.created_at', answered: 'r.reviewed_at' },
    columns: [text('mailbox', 'Address'), text('name', 'Name shown'), text('user', 'User'), text('category', 'Category'), text('status', 'Status'), date('asked', 'Asked'), date('answered', 'Answered')],
    search: ['a.email', 'r.full_name', 'u.name', 'u.email'], order: 'r.id DESC',
    remove: {
      note: 'Deletes the request and its documents. A blue tick that was already given stays.',
      async run(requestId) {
        const row = await found('SELECT r.*, a.email FROM verification_requests r JOIN mail_accounts a ON a.id = r.account_id WHERE r.id = ?', requestId, 'That request')
        await dropDocuments(row)
        await db.run('DELETE FROM verification_requests WHERE id = ?', [row.id])
        return row.email
      },
    },
  },
  {
    key: 'notifications', label: 'Notices', description: 'Messages people see under the bell. Add one to tell everyone something',
    from: 'notifications n JOIN users u ON u.id = n.user_id',
    select: { id: 'n.id', user: OWNER, title: 'n.title', body: 'n.body', read: 'n.read_at IS NOT NULL', created: 'n.created_at' },
    columns: [text('title', 'Title'), text('body', 'Message'), text('user', 'For'), bool('read', 'Read'), date('created', 'Sent')],
    search: ['n.title', 'n.body', 'u.name', 'u.email'], order: 'n.id DESC',
    add: {
      fields: [field('userId', 'Who sees it', 'audience'), field('title', 'Title'), field('body', 'Message', 'textarea', false)],
      async run(values) {
        const input = parse(z.object({ userId: z.union([z.literal('all'), id]), title: z.string({ error: 'Enter a title.' }).trim().min(1, 'Enter a title.').max(200), body: z.string().trim().max(1000).default('') }), values)
        const people = input.userId === 'all' ? await db.rows<{ id: number }>("SELECT id FROM users WHERE status = 'active'") : [{ id: input.userId }]
        for (const person of people) await notify(person.id, 'announcement', input.title, input.body)
        return `${input.title} (${people.length} ${people.length === 1 ? 'person' : 'people'})`
      },
    },
    remove: {
      note: 'Removes the notice for this person.',
      async run(noticeId) {
        const row = await found('SELECT id, title FROM notifications WHERE id = ?', noticeId, 'That notice')
        await db.run('DELETE FROM notifications WHERE id = ?', [row.id])
        return row.title
      },
    },
  },
  {
    key: 'sessions', label: 'Sign-ins', description: 'Devices that are signed in right now',
    from: 'sessions s JOIN users u ON u.id = s.user_id AND s.expires_at > UTC_TIMESTAMP(3)',
    select: { id: 'SHA2(s.id, 256)', user: OWNER, agent: 's.user_agent', ip: 's.ip', started: 's.created_at', lastSeen: 's.last_seen_at' },
    columns: [text('user', 'User'), text('device', 'Device'), text('ip', 'IP address'), date('started', 'Signed in'), date('lastSeen', 'Last active')],
    search: ['u.name', 'u.email', 's.ip'], order: 's.last_seen_at DESC',
    shape: ({ agent, ...row }) => ({ ...row, device: describeDevice(agent) }),
    remove: {
      note: 'Signs this device out.',
      async run(sessionId) {
        const row = await found('SELECT s.id, s.user_id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE SHA2(s.id, 256) = ?', sessionId, 'That sign-in')
        await db.run('DELETE FROM sessions WHERE id = ?', [row.id])
        disconnect(row.user_id)
        return row.email
      },
    },
  },
  {
    key: 'activity', label: 'Activity log', description: 'Who did what, and when', page: '/admin/activity',
    from: 'audit_log l',
    select: { id: 'l.id', who: 'l.actor_name', action: 'l.action', detail: 'l.detail', ip: 'l.ip', at: 'l.created_at' },
    columns: [text('who', 'Who'), text('action', 'What'), text('detail', 'Detail'), text('ip', 'IP address'), date('at', 'When')],
    search: ['l.actor_name', 'l.action', 'l.detail', 'l.ip'], order: 'l.id DESC',
  },
]

async function saveContact(work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
  } catch (error) {
    if (isDuplicate(error)) throw invalid({ email: 'This person already has a contact with that address.' })
    throw error
  }
}
async function storedFile(fileId: number) {
  const row = await found('SELECT id, name, account_id FROM stored_files WHERE id = ?', fileId, 'That file')
  return { row, store: new MailboxStore((await findAccount(row.account_id))!) }
}

const dataset = (key: unknown): Dataset => {
  const match = datasets.find((d) => d.key === key)
  if (!match) throw notFound('That table')
  return match
}
const selectOf = (d: Dataset) => `SELECT ${Object.entries(d.select).map(([key, sql]) => `${sql} AS \`${key}\``).join(', ')} FROM ${d.from}`
const shapeRow = (d: Dataset) => (row: Row) => {
  const shaped = d.shape ? d.shape(row) : row
  for (const column of d.columns) if (column.kind === 'bool') shaped[column.key] = Boolean(shaped[column.key])
  return shaped
}

export const adminDataRoutes = Router()

adminDataRoutes.get('/', async (_req, res) => {
  const info = await Promise.all(
    datasets.map(async (d): Promise<DatasetInfo> => ({
      key: d.key, label: d.label, description: d.description, columns: d.key === 'users' ? [...d.columns, ...settings().profileFields.map((f) => text(f.label, f.label))] : d.columns, page: d.page ?? null, add: d.add?.fields ?? null, edit: d.edit?.fields ?? null, canDelete: Boolean(d.remove), deleteNote: d.remove?.note ?? '',
      count: (await db.value(`SELECT COUNT(*) FROM ${d.from}`)) ?? 0,
    })),
  )
  res.json(info)
})

/* ---------- Export ---------- */

async function allRows(d: Dataset): Promise<Row[]> {
  return (await db.rows(`${selectOf(d)} ORDER BY ${d.order} LIMIT 200000`)).map(shapeRow(d))
}
function toCsv(rows: Row[], columns: string[]): string {
  const cell = (value: unknown) => {
    let out = value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value)
    // Spreadsheets run text that starts like a formula, so it gets a harmless quote in front.
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(out)) out = `'${out}`
    return /[",\n\r]/.test(out) ? `"${out.replace(/"/g, '""')}"` : out
  }
  return '\ufeff' + [columns.map(cell).join(','), ...rows.map((row) => columns.map((c) => cell(row[c])).join(','))].join('\r\n') + '\r\n'
}
const columnsOf = (d: Dataset, rows: Row[]) => (rows[0] ? Object.keys(rows[0]) : ['id', ...d.columns.map((c) => c.key)])
const stamp = () => new Date().toISOString().slice(0, 10)

adminDataRoutes.get('/export.zip', async (req, res) => {
  const files: Record<string, Uint8Array> = {}
  for (const d of datasets) {
    const rows = await allRows(d)
    files[`csv/${d.key}.csv`] = strToU8(toCsv(rows, columnsOf(d, rows)))
    files[`json/${d.key}.json`] = strToU8(JSON.stringify(rows, null, 2))
  }
  files['README.txt'] = strToU8(`Export of ${settings().brand.name}, ${new Date().toISOString()}\r\n\r\nPasswords, access tokens, 2-step secrets and message text are not included.\r\n`)
  const packed = await new Promise<Uint8Array>((resolve, reject) => zip(files, (error, data) => (error ? reject(error) : resolve(data))))
  await audit(req, 'data.exported', 'Everything')
  res.set(fileHeaders(`export-${stamp()}.zip`, 'application/zip', false)).send(Buffer.from(packed))
})

adminDataRoutes.get('/:key/export', async (req, res) => {
  const d = dataset(req.params.key)
  const rows = await allRows(d)
  await audit(req, 'data.exported', d.label)
  if (req.query.format === 'json') return void res.set(fileHeaders(`${d.key}-${stamp()}.json`, 'application/json', false)).send(JSON.stringify(rows, null, 2))
  res.set(fileHeaders(`${d.key}-${stamp()}.csv`, 'text/csv', false)).send(toCsv(rows, columnsOf(d, rows)))
})

/* ---------- Looking and changing ---------- */

adminDataRoutes.get('/:key', async (req, res) => {
  const d = dataset(req.params.key)
  const query = parse(z.object({ q: z.string().trim().max(200).default(''), page: z.coerce.number().int().min(1).default(1) }), req.query)
  const where = query.q ? `WHERE (${d.search.map((c) => `${c} LIKE ?`).join(' OR ')})` : ''
  const params = query.q ? d.search.map(() => likeText(query.q)) : []
  const [rows, total] = await Promise.all([
    db.rows(`${selectOf(d)} ${where} ORDER BY ${d.order} LIMIT ? OFFSET ?`, [...params, PAGE_SIZE, (query.page - 1) * PAGE_SIZE]),
    db.value(`SELECT COUNT(*) FROM ${d.from} ${where}`, params),
  ])
  res.json({ items: rows.map(shapeRow(d)), total: total ?? 0, page: query.page, pages: Math.max(1, Math.ceil((total ?? 0) / PAGE_SIZE)) })
})

adminDataRoutes.post('/:key', async (req, res) => {
  const d = dataset(req.params.key)
  if (!d.add) throw badRequest('Records of this kind can’t be added here.')
  await audit(req, 'data.added', `${d.label}: ${await d.add.run((req.body ?? {}) as Values, me(req))}`)
  res.status(201).json({ ok: true })
})

adminDataRoutes.put('/:key/:id', async (req, res) => {
  const d = dataset(req.params.key)
  if (!d.edit) throw badRequest('Records of this kind can’t be edited.')
  const recordId = parse(id, req.params.id)
  if (!(await db.one(`${selectOf(d)} WHERE ${Object.values(d.select)[0]} = ?`, [recordId]))) throw notFound('That record')
  await d.edit.run(recordId, (req.body ?? {}) as Values)
  await audit(req, 'data.edited', `${d.label} ${recordId}`)
  res.json({ ok: true })
})

adminDataRoutes.delete('/:key/:id', async (req, res) => {
  const d = dataset(req.params.key)
  if (!d.remove) throw badRequest('Records of this kind can’t be deleted.')
  await audit(req, 'data.deleted', `${d.label}: ${await d.remove.run(String(req.params.id), me(req))}`)
  res.json({ ok: true })
})
