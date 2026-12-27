import { Router } from 'express'
import { tx } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { conflict } from '../lib/errors.ts'
import { me } from '../lib/http.ts'
import { limit } from '../lib/ratelimit.ts'
import { removeFiles } from '../lib/users.ts'
import { email, id, parse, z } from '../lib/validate.ts'
import { addAccount, getAccount, listAccounts, removeAccount, setStatus, toAccount, updateAccount } from '../mail/accounts.ts'
import { discover } from '../mail/discover.ts'
import { forgetFailures, withClient } from '../mail/imap.ts'
import { accountChanges, accountInput } from '../mail/input.ts'
import { syncFolders } from '../mail/sync.ts'

export const accountRoutes = Router()

accountRoutes.get('/', async (req, res) => {
  res.json((await listAccounts(me(req).id)).map(toAccount))
})

/** Works out which service an address belongs to, and its servers, so people rarely type any. */
accountRoutes.post('/discover', async (req, res) => {
  limit(`discover:${me(req).id}`, 40, 600)
  res.json(await discover(parse(z.object({ email }), req.body).email))
})

accountRoutes.post('/', async (req, res) => {
  limit(`connect:${me(req).id}`, 30, 900)
  const row = await addAccount(me(req).id, parse(accountInput, req.body))
  await audit(req, 'account.connected', row.email)
  // The folders are ready by the time the mailbox appears; mail follows in the background.
  await syncFolders(row).catch(() => {})
  res.status(201).json(toAccount(row))
})

accountRoutes.post('/order', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(id).max(200) }), req.body)
  await tx(async (t) => {
    for (const [i, accountId] of ids.entries()) await t.run('UPDATE mail_accounts SET sort_order = ? WHERE id = ? AND user_id = ?', [i, accountId, me(req).id])
  })
  res.json({ ok: true })
})

accountRoutes.patch('/:id', async (req, res) => {
  const account = await getAccount(me(req).id, Number(req.params.id))
  const input = parse(accountChanges, req.body)
  if (input.badgeInSignature && !account.verified_at) throw conflict('This address needs the blue tick first.')
  const row = await updateAccount(account, input)
  if (input.password !== undefined) await audit(req, 'account.password_updated', row.email)
  res.json(toAccount(row))
})

/** Signs in to the mailbox again and reports what the server says. */
accountRoutes.post('/:id/test', async (req, res) => {
  const account = await getAccount(me(req).id, Number(req.params.id))
  forgetFailures(account.id)
  await withClient(account, 'work', (client) => client.noop())
  await setStatus(account, 'ok')
  await syncFolders(account)
  res.json(toAccount(await getAccount(me(req).id, account.id)))
})

accountRoutes.delete('/:id', async (req, res) => {
  const account = await getAccount(me(req).id, Number(req.params.id))
  await removeFiles(account.id)
  await removeAccount(account)
  await audit(req, 'account.removed', account.email)
  res.json({ ok: true })
})
