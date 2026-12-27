import { isOnline, onPresence } from '../lib/events.ts'
import { findAccount, listAccounts, type AccountRow } from './accounts.ts'
import { closeConnections, withClient } from './imap.ts'
import { listFolders, syncFolder, syncFolders } from './sync.ts'

/** Keeps the inboxes of people who are online up to date, using the server's own new-mail signal. */
class Watcher {
  private stopped = false
  private wake: (() => void) | null = null
  private pending = false
  private known = new WeakSet<object>()

  constructor(private readonly accountId: number) {
    void this.run()
  }

  stop() {
    this.stopped = true
    this.nudge()
  }
  nudge() {
    this.pending = true
    this.wake?.()
  }

  private pause(ms: number): Promise<void> {
    if (this.pending) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms)
      const self = this
      function done() {
        clearTimeout(timer)
        self.wake = null
        resolve()
      }
      this.wake = done
    })
  }

  private async run() {
    let foldersAt = 0
    let wait = 15_000
    while (!this.stopped) {
      this.pending = false
      try {
        const account = await findAccount(this.accountId)
        if (!account || this.stopped) return
        if (Date.now() - foldersAt > 300_000) {
          await syncFolders(account, 'watch')
          foldersAt = Date.now()
        }
        const inbox = (await listFolders(account.id)).find((f) => f.role === 'inbox')
        if (inbox) {
          await syncFolder(account, inbox.id, 'watch')
          await withClient(account, 'watch', async (client) => {
            if (!this.known.has(client)) {
              this.known.add(client)
              for (const event of ['exists', 'expunge', 'flags', 'close']) client.on(event, () => this.nudge())
            }
            // Staying in the inbox lets the server announce new mail the moment it arrives.
            if (!client.mailbox || client.mailbox.path !== inbox.path) await client.mailboxOpen(inbox.path, { readOnly: true })
          })
        }
        wait = 15_000
        this.pending = false
        await this.pause(90_000)
        // Several signals often arrive together; one sync covers them all.
        if (!this.stopped) await new Promise((r) => setTimeout(r, 250))
      } catch {
        // The reason is stored on the account and shown there; try again later, less and less often.
        this.pending = false
        await this.pause(wait)
        wait = Math.min(wait * 2, 600_000)
      }
    }
  }
}

const watchers = new Map<number, Watcher>()
const leaving = new Map<number, NodeJS.Timeout>()

export async function startWatching(account: AccountRow): Promise<void> {
  if (isOnline(account.user_id) && !watchers.has(account.id)) watchers.set(account.id, new Watcher(account.id))
}

export function stopWatching(accountId: number): void {
  watchers.get(accountId)?.stop()
  watchers.delete(accountId)
}

export const nudge = (accountId: number) => watchers.get(accountId)?.nudge()

onPresence((userId, online) => {
  clearTimeout(leaving.get(userId))
  leaving.delete(userId)
  if (online) void listAccounts(userId).then((accounts) => accounts.forEach((a) => void startWatching(a)), () => {})
  // A page reload looks like leaving for a second, so wait before letting go of the connections.
  else
    leaving.set(
      userId,
      setTimeout(() => {
        leaving.delete(userId)
        void listAccounts(userId).then(async (accounts) => {
          for (const account of accounts) {
            stopWatching(account.id)
            await closeConnections(account.id)
          }
        }, () => {})
      }, 60_000).unref(),
    )
})

export function stopAllWatching(): void {
  for (const id of [...watchers.keys()]) stopWatching(id)
}
