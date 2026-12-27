import fs from 'node:fs'
import type { RequestListener, Server } from 'node:http'
import path from 'node:path'
import { readConfig, writeConfig } from './hosted/config-file.ts'
import { isClosed, isRefused, type Login, SCREEN } from './hosted/database.ts'
import { createSetup, type Admin } from './hosted/setup-page.ts'
import { keepOutOtherRules } from './hosted/web-folder.ts'

/**
 * The app on shared hosting such as cPanel, started by hosting/cpanel/server/start.cjs. There is no terminal to answer
 * questions in, so everything is asked and explained in the browser. The settings of the app are fixed as soon as they
 * are loaded. That is why all of it is imported late, and why this program ends itself when they have to be read again:
 * the web server starts it anew for the next visitor.
 */
interface Start {
  server: Server
  root: string
  page(title: string, paragraphs: string[], refresh?: number): string
}

export async function start({ server, root, page }: Start): Promise<RequestListener> {
  const webDir = path.join(root, 'web')
  const dataDir = path.resolve(process.env.DATA_DIR!)
  const configFile = path.join(dataDir, 'config.txt')
  const changedAt = () => fs.statSync(configFile, { throwIfNoEntry: false })?.mtimeMs ?? 0
  const readAt = changedAt()

  let end: () => unknown = () => process.exit(0)
  let handler: RequestListener
  let leaving: NodeJS.Timeout | undefined
  process.on('SIGTERM', () => end())
  ;(globalThis as { PhusionPassenger?: NodeJS.EventEmitter }).PhusionPassenger?.on('exit', () => end())
  /** Ends the program once it has answered, so that the next visit finds it started afresh. */
  const say = (status: number, title: string, paragraphs: string[], refresh?: number): RequestListener => (req, res) => {
    res.on('close', () => (leaving ??= setTimeout(() => end(), 700)))
    const forApp = req.url?.startsWith('/api/')
    res.writeHead(status, { 'Content-Type': forApp ? 'application/json' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(forApp ? JSON.stringify({ error: { code: 'starting', message: `${title}. ${paragraphs[0]}` } }) : page(title, paragraphs, refresh))
  }

  async function run(): Promise<RequestListener> {
    const [{ run }, { createReset }] = await Promise.all([import('./run.ts'), import('./hosted/reset-password.ts')])
    const look = createReset(path.join(root, 'reset-password.txt'))
    const check = () => look().catch((error) => console.error('reset-password.txt could not be used:', error))
    await check()
    setInterval(check, 10_000).unref()
    const { app, stop } = await run(webDir)
    end = () => stop(server, 1500)
    return app
  }

  function setUp(known: Omit<Login, 'password'> | null): RequestListener {
    async function finish(login: Login, admin: Admin | null, address: string) {
      if (!known) Object.assign(process.env, { DB_NAME: login.database, DB_USER: login.user, DB_PASSWORD: login.password })
      try {
        const [{ prepareDatabase, makeFirstAdmin }, { hasAddress, saveAddress }] = await Promise.all([import('./setup.ts'), import('./lib/settings.ts')])
        const { hasAdmin } = await prepareDatabase()
        if (admin && !hasAdmin) await makeFirstAdmin(admin)
        if (!hasAddress()) await saveAddress(address)
        if (!known) writeConfig(configFile, { DB_NAME: login.database, DB_USER: login.user, DB_PASSWORD: login.password })
        handler = await run()
      } catch (error) {
        // The settings can't be loaded a second time, so another attempt needs a fresh start.
        leaving ??= setTimeout(() => end(), 700)
        throw error
      }
    }
    const app = createSetup({ webDir, keyFile: path.join(dataDir, 'secret.key'), known, finish })
    const moment = say(503, 'One moment', ['The site is starting.'], 1)
    // Some web servers start more than one of these programs. When one of them was used for the setup, the others follow.
    return (req, res) => (changedAt() === readAt ? app(req, res) : moment(req, res))
  }

  function broken(error: unknown): RequestListener {
    console.error('The app could not start:', error)
    const code = (error as { code?: string }).code ?? ''
    const where = 'The database user and its password are in the file data/config.txt in the folder of the app, unless you added them as variables in Setup Node.js App.'
    if (isRefused(error)) return say(503, 'The database doesn’t let this site in', ['MySQL refuses the database user or its password. If the password was changed in cPanel, this site needs the new one too.', where], 20)
    if (isClosed(error)) return say(503, 'The database can’t be opened', [`It was removed or renamed, or its user lost the right to use it. In cPanel, open ${SCREEN}, add the user to the database and tick ALL PRIVILEGES.`, where], 20)
    if (['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS', 'ER_USER_LIMIT_REACHED'].includes(code) && (error as { syscall?: string }).syscall !== 'open')
      return say(503, 'The database isn’t answering', ['This usually passes by itself. The page tries again every few seconds.'], 8)
    return say(500, 'This site could not start', ['If it is your site: the reason is written in the file data/log.txt in the folder of the app.'], 30)
  }

  async function first(): Promise<RequestListener> {
    const folder = process.env.PASSENGER_BASE_URI
    if (folder && folder !== '/')
      return say(500, 'This app needs an address of its own', [`It was put into the folder ${folder} of another site, where it can’t work. In cPanel, make a subdomain such as inbox.example.com under Domains. Then open Setup Node.js App, edit this application, choose the subdomain as Application URL and leave the field behind it empty.`])
    for (const [name, value] of Object.entries(readConfig(configFile))) process.env[name] ??= value
    const [database, user] = [process.env.DB_NAME?.trim(), process.env.DB_USER?.trim()]
    if (!database && !user) return setUp(null)
    if (!database || !user) return say(500, 'A database setting is missing', ['DB_NAME, DB_USER and DB_PASSWORD belong together. Add the missing one, or remove all three and this page will ask for them.'])
    try {
      const { prepareDatabase, makeFirstAdmin } = await import('./setup.ts')
      if (!(await prepareDatabase()).hasAdmin) {
        const { config } = await import('./config.ts')
        if (!config.admin.email || !config.admin.password) return setUp({ database, user })
        await makeFirstAdmin(config.admin)
      }
      return await run()
    } catch (error) {
      return broken(error)
    }
  }

  coverFiles(root, dataDir)
  keepOutOtherRules(root)
  handler = await first()
  return (req, res) => handler(req, res)
}

const MARK = '# Nightpost: files that are nobody else’s business'
/** When someone puts the app into the folder of a website, the web server would hand out some of its files. */
function coverFiles(root: string, dataDir: string): void {
  const file = path.join(root, '.htaccess')
  try {
    fs.chmodSync(dataDir, 0o700)
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    if (text.includes(MARK)) return
    const rule = `${MARK}\n<FilesMatch "^(app\\.js|package\\.json|reset-password\\.txt|stderr\\.log|INSTALL\\.txt|.*\\.zip)$">\n  <IfModule mod_authz_core.c>\n    Require all denied\n  </IfModule>\n  <IfModule !mod_authz_core.c>\n    Order allow,deny\n    Deny from all\n  </IfModule>\n</FilesMatch>\n`
    fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${rule}`)
  } catch (error) {
    console.error('The files of the app could not be protected:', error)
  }
}
