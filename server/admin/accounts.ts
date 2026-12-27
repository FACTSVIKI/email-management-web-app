import { Router, type Request } from 'express'
import type { AdminAccount } from '../../shared/types.ts'
import { db, type Row } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { me } from '../lib/http.ts'
import { notify } from '../lib/notify.ts'
import { removeFiles } from '../lib/users.ts'
import { id, parse, z } from '../lib/validate.ts'
import { accountOr404, grantTick, removeTick } from '../lib/verification.ts'
import { findAccount, removeAccount, setStatus, toAccount, updateAccount, type AccountRow } from '../mail/accounts.ts'
import { forgetFailures, withClient } from '../mail/imap.ts'
import { accountChanges } from '../mail/input.ts'
import { likeText, paged } from './common.ts'

/** Every mailbox on the site. Passwords and tokens never leave the server; mail contents are not shown. */
export const adminAccountRoutes = Router()

const SELECT = 'SELECT a.*, u.name AS user_name, u.email AS user_email FROM mail_accounts a JOIN users u ON u.id = a.user_id'
const toAdminAccount = (row: AccountRow & Row): AdminAccount => ({ ...toAccount(row), user: { id: row.user_id, name: row.user_name, email: row.user_email } })
const account = (req: Request) => accountOr404(parse(id, req.params.id))
const again = async (accountId: number) => toAdminAccount((await db.one<AccountRow & Row>(`${SELECT} WHERE a.id = ?`, [accountId]))!)

adminAccountRoutes.get('/', async (req, res) => {
  const query = parse(
    z.object({ q: z.string().trim().max(200).default(''), provider: z.enum(['gmail', 'yahoo', 'yandex', 'custom']).optional(), status: z.enum(['ok', 'problem']).optional(), verified: z.enum(['yes', 'no']).optional(), page: z.coerce.number().int().min(1).default(1) }),
    req.query,
  )
  const where = ['1 = 1']
  const params: unknown[] = []
  if (query.q) {
    where.push('(a.email LIKE ? OR a.display_name LIKE ? OR u.name LIKE ? OR u.email LIKE ?)')
    params.push(...Array(4).fill(likeText(query.q)))
  }
  if (query.provider) where.push('a.provider = ?') && params.push(query.provider)
  if (query.status) where.push(query.status === 'ok' ? "a.status = 'ok'" : "a.status <> 'ok'")
  if (query.verified) where.push(`a.verified_at IS ${query.verified === 'yes' ? 'NOT ' : ''}NULL`)
  res.json(await paged<AccountRow & Row, AdminAccount>({ select: SELECT, count: 'SELECT COUNT(*) FROM mail_accounts a JOIN users u ON u.id = a.user_id', where, params, order: 'a.id DESC', page: query.page }, toAdminAccount))
})

adminAccountRoutes.patch('/:id', async (req, res) => {
  const row = await account(req)
  const input = parse(accountChanges, req.body)
  const { skipCheck } = parse(z.object({ skipCheck: z.boolean().default(false) }), req.body)
  await updateAccount(row, input, { skipCheck })
  await audit(req, input.password !== undefined ? 'account.password_updated' : 'account.edited', row.email, row.user_id)
  if (input.password !== undefined && row.user_id !== me(req).id) await notify(row.user_id, 'account', `The password for ${row.email} was updated`, 'An administrator updated the saved password for this mailbox.', '/settings/mailboxes')
  res.json(await again(row.id))
})

adminAccountRoutes.post('/:id/test', async (req, res) => {
  const row = await account(req)
  forgetFailures(row.id)
  const problem = await withClient(row, 'work', (client) => client.noop()).then(
    () => null,
    (error: Error) => error.message,
  )
  if (!problem) await setStatus((await findAccount(row.id))!, 'ok')
  res.json({ ok: !problem, problem, account: await again(row.id) })
})

adminAccountRoutes.delete('/:id', async (req, res) => {
  const row = await account(req)
  await removeFiles(row.id)
  await removeAccount(row)
  await audit(req, 'account.removed', row.email, row.user_id)
  if (row.user_id !== me(req).id) await notify(row.user_id, 'account', `${row.email} was disconnected`, 'An administrator removed this mailbox from the app. The mailbox itself was not changed.', '/settings/mailboxes')
  res.json({ ok: true })
})

/* ---------- Blue tick, given or taken directly ---------- */

adminAccountRoutes.post('/:id/verify', async (req, res) => {
  const row = await account(req)
  const input = parse(z.object({ name: z.string({ error: 'Enter the name to show with the tick.' }).trim().min(1, 'Enter the name to show with the tick.').max(160), note: z.string().trim().max(1000).default('') }), req.body)
  await grantTick(row, me(req).id, input.name, input.note)
  await audit(req, 'verification.granted', `${row.email} as ${input.name}`, row.user_id)
  res.json(await again(row.id))
})

adminAccountRoutes.delete('/:id/verify', async (req, res) => {
  const row = await account(req)
  const { note } = parse(z.object({ note: z.string().trim().max(1000).default('') }), req.body)
  await removeTick(row, note)
  await audit(req, 'verification.removed', row.email, row.user_id)
  res.json(await again(row.id))
})
