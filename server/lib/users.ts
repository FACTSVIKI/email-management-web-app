import fs from 'node:fs'
import type { UserRow } from '../auth/sessions.ts'
import { db, json } from '../db/index.ts'
import { listAccounts, removeAccount } from '../mail/accounts.ts'
import { squarePicture } from '../storage/thumbs.ts'
import { randomToken } from './crypto.ts'
import { badRequest, conflict } from './errors.ts'
import { disconnect } from './events.ts'
import { dirs, inside, remove } from './files.ts'
import { uploadPath } from './uploads.ts'

/** Refuses a change that would leave the site without anyone who can run it. */
export async function keepOneAdmin(user: Pick<UserRow, 'id' | 'role' | 'status'>): Promise<void> {
  if (user.role !== 'admin' || user.status !== 'active') return
  const others = await db.value("SELECT COUNT(*) FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?", [user.id])
  if (!others) throw conflict('This is the only administrator. Make someone else an administrator first.', 'last_admin')
}

export async function saveAvatar(user: Pick<UserRow, 'id' | 'avatar'>, source: string): Promise<void> {
  const picture = await squarePicture(source, 256)
  if (!picture) throw badRequest('That picture could not be read. Use a JPEG, PNG, WebP or GIF.')
  const name = `${randomToken(12)}.webp`
  await fs.promises.writeFile(inside(dirs.avatars, name), picture, { mode: 0o600 })
  await db.update('users', { avatar: name }, { id: user.id })
  if (user.avatar) await remove(inside(dirs.avatars, user.avatar))
}

/** Removes a person with everything this app stores about them, on disk as well as in MySQL. */
export async function deleteUser(user: UserRow): Promise<void> {
  await keepOneAdmin(user)
  // Mailboxes first: this closes their connections and hands Google access back.
  for (const account of await listAccounts(user.id)) {
    await removeFiles(account.id)
    await removeAccount(account)
  }
  const uploads = await db.rows<{ id: string }>('SELECT id FROM uploads WHERE user_id = ?', [user.id])
  await db.run('DELETE FROM users WHERE id = ?', [user.id])
  for (const upload of uploads) await remove(uploadPath(upload.id))
  if (user.avatar) await remove(inside(dirs.avatars, user.avatar))
  disconnect(user.id)
}

/** Previews and verification documents that belong to one mailbox. The mailbox itself keeps its mail and files. */
export async function removeFiles(accountId: number): Promise<void> {
  const thumbs = await db.rows<{ thumb: string }>('SELECT thumb FROM stored_files WHERE account_id = ? AND thumb IS NOT NULL', [accountId])
  for (const { thumb } of thumbs) await remove(inside(dirs.thumbs, `${thumb}.webp`))
  const requests = await db.rows<{ documents: unknown }>('SELECT documents FROM verification_requests WHERE account_id = ?', [accountId])
  for (const request of requests) for (const document of json<{ file: string }[]>(request.documents, [])) await remove(inside(dirs.documents, document.file))
}
