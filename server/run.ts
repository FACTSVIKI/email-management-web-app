import fs from 'node:fs'
import type { Server } from 'node:http'
import path from 'node:path'
import { createApp } from './app.ts'
import { pool } from './db/index.ts'
import { startJobs } from './jobs.ts'
import { dirs, remove } from './lib/files.ts'
import { html } from './lib/html-jobs.ts'
import { closeAllConnections } from './mail/imap.ts'
import { stopAllWatching } from './mail/watch.ts'

/** Large files over slow connections need longer than Node's five-minute default. */
export const REQUEST_TIMEOUT = 30 * 60_000

/** Starts everything besides the web server itself. The database has to be ready by then. */
export async function run(webDir: string | null) {
  // Left behind by uploads that never finished. A process that is just being replaced may still be using newer ones.
  const old = Date.now() - 3_600_000
  for (const name of await fs.promises.readdir(dirs.tmp)) {
    const file = path.join(dirs.tmp, name)
    const info = await fs.promises.stat(file).catch(() => null)
    if (info && info.mtimeMs < old) await remove(file)
  }
  const app = createApp(webDir)
  const jobs = startJobs()
  // Starts the helper for HTML now, so that the first message opens at once and a broken installation shows.
  html.cleanTemplate('<p></p>').catch((error) => console.error('The helper that reads HTML did not start, so messages can’t be opened:', error))
  let stopping = false
  /** Lets go of every connection within the given time, then ends the program. */
  const stop = async (server: Server, patience = 3000) => {
    if (stopping) return
    stopping = true
    clearInterval(jobs)
    stopAllWatching()
    server.close()
    server.closeAllConnections()
    const enough = new Promise((resolve) => setTimeout(resolve, patience))
    await Promise.race([closeAllConnections().then(() => pool.end()).catch(() => {}), enough])
    process.exit(0)
  }
  return { app, stop }
}
