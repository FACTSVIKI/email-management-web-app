// Asks a few questions, checks the answers against MySQL, writes the .env file and builds the app.
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import { Writable } from 'node:stream'
import { parseEnv } from 'node:util'

const root = path.resolve(import.meta.dirname, '..')
const envFile = path.join(root, '.env')
const quit = (text) => {
  console.error(`\n${text}`)
  process.exit(1)
}
if (Number(process.versions.node.split('.')[0]) < 22) quit(`Node.js 22 or newer is needed. This is ${process.version}.`)
const mysql = await import('mysql2/promise').then((m) => m.default, () => quit('Run "npm install" first.'))

/* ---------- Questions ---------- */

let hidden = false
const terminal = process.stdin.isTTY === true
const screen = new Writable({
  write(chunk, encoding, done) {
    if (!hidden) process.stdout.write(chunk, encoding)
    done()
  },
})
const rl = readline.createInterface({ input: process.stdin, output: screen, terminal })
// Answers can also come from a file or another program, and then they may all arrive at once.
const waiting = []
const early = []
rl.on('line', (line) => (waiting.length ? waiting.shift()(line) : early.push(line)))
rl.on('close', () => waiting.length && quit('Setup stopped. Nothing was changed.'))
rl.on('SIGINT', () => quit('Setup stopped. Nothing was changed.'))

const line = () => (early.length ? Promise.resolve(early.shift()) : new Promise((resolve) => waiting.push(resolve)))
async function ask(question, fallback = '', check = () => null) {
  for (;;) {
    process.stdout.write(`${question}${fallback ? ` [${fallback}]` : ''}: `)
    const answer = (await line()).trim() || fallback
    if (!terminal) process.stdout.write('\n')
    const problem = check(answer)
    if (!problem) return answer
    console.log(`  ${problem}`)
  }
}
async function secret(question) {
  process.stdout.write(`${question}: `)
  hidden = true
  const answer = await line()
  hidden = false
  process.stdout.write('\n')
  return answer
}
const yes = async (question, fallback = true) => /^y/i.test(await ask(`${question} (y/n)`, fallback ? 'y' : 'n'))

/* ---------- The old file ---------- */

const old = fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, 'utf8')) : null
console.log('\nThis prepares the app. Press Enter to take the answer in brackets.\n')
if (old && !(await yes('There is already a .env file. Write a new one?', false))) {
  rl.close()
  console.log('The file stays as it is.')
  process.exit(0)
}

/* ---------- MySQL ---------- */

console.log('MySQL')
const db = { host: '', port: 0, user: '', password: '', database: '' }
let connection
for (;;) {
  db.host = await ask('  Server', db.host || old?.DB_HOST || '127.0.0.1')
  db.port = Number(await ask('  Port', String(db.port || old?.DB_PORT || '3306'), (v) => (/^\d{2,5}$/.test(v) ? null : 'Type a number.')))
  db.user = await ask('  User', db.user || old?.DB_USER || 'root')
  const kept = old?.DB_USER === db.user && old.DB_HOST === db.host ? old.DB_PASSWORD : ''
  db.password = (await secret(`  Password (not shown while you type${kept ? ', empty keeps the one you have' : ''})`)) || kept
  const near = ['127.0.0.1', 'localhost', '::1'].includes(db.host)
  try {
    connection = await mysql.createConnection({ host: db.host, port: db.port, user: db.user, password: db.password, ...(near ? { allowPublicKeyRetrieval: true } : {}) })
    break
  } catch (error) {
    if (error.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED') {
      console.log('  This MySQL server is on another machine and the connection is not encrypted.')
      if (await yes('  Are both on a private network that you trust?', false)) {
        db.trust = true
        connection = await mysql.createConnection({ host: db.host, port: db.port, user: db.user, password: db.password, allowPublicKeyRetrieval: true }).catch((e) => console.log(`  ${e.message}`))
      } else {
        db.ssl = true
        connection = await mysql.createConnection({ host: db.host, port: db.port, user: db.user, password: db.password, ssl: { rejectUnauthorized: true } }).catch((e) => console.log(`  ${e.message}`))
      }
      if (connection) break
      Object.assign(db, { trust: false, ssl: false })
    } else if (error.code === 'ER_ACCESS_DENIED_ERROR' || error.code === 'ER_ACCESS_DENIED_NO_PASSWORD_ERROR') {
      console.log('  MySQL did not accept this user and password.')
      if (db.user === 'root' && near)
        console.log(`  On Ubuntu and Debian, root has no password and only works with sudo. Make a user for the app in another window, then enter that one here:

  sudo mysql -e "CREATE USER 'nightpost'@'localhost' IDENTIFIED BY 'choose-a-password'; GRANT ALL PRIVILEGES ON nightpost.* TO 'nightpost'@'localhost'"
`)
    } else if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN'].includes(error.code)) console.log(`  Nothing answers at ${db.host}:${db.port}. Is MySQL running?`)
    else console.log(`  ${error.message}`)
  }
}
const ident = (name) => '`' + name + '`'
db.database = await ask('  Name of the database', old?.DB_NAME || 'nightpost', (v) => (/^\w{1,48}$/.test(v) ? null : 'Use letters, digits and _ only.'))
try {
  await connection.query(`CREATE DATABASE IF NOT EXISTS ${ident(db.database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
} catch (error) {
  const [found] = await connection.query('SHOW DATABASES LIKE ?', [db.database])
  if (!found.length) quit(`The user "${db.user}" may not create the database. Create "${db.database}" yourself, or use another user. (${error.message})`)
}

const [[{ packet }]] = await connection.query('SELECT @@max_allowed_packet AS packet')
if (packet < 16 * 1024 * 1024)
  console.log(`
  This MySQL server accepts only ${Math.round(packet / 1024 / 1024)} MB at once, which is too little for templates and drafts with pictures.
  Set max_allowed_packet to 64M in its settings (my.cnf or my.ini; in XAMPP: Config, my.ini) and restart it.
`)

// The app should not work as root. If this user may create others, the app gets one that reaches its own tables only.
const [[{ who }]] = await connection.query('SELECT CURRENT_USER() AS who')
const from = who.slice(who.lastIndexOf('@') + 1)
if (db.user === 'root' && (await yes('  Create a MySQL user that can only reach this database?'))) {
  const name = `${db.database}_app`.slice(0, 32)
  const password = crypto.randomBytes(18).toString('base64url')
  try {
    await connection.query('CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?', [name, from, password])
    await connection.query('ALTER USER ?@? IDENTIFIED BY ?', [name, from, password])
    await connection.query(`GRANT ALL PRIVILEGES ON ${ident(db.database)}.* TO ?@?`, [name, from])
    const test = await mysql.createConnection({ host: db.host, port: db.port, user: name, password, database: db.database, ...(db.ssl ? { ssl: { rejectUnauthorized: true } } : { allowPublicKeyRetrieval: true }) })
    await test.end()
    Object.assign(db, { user: name, password })
    console.log(`  Created the user "${name}".`)
  } catch (error) {
    console.log(`  That did not work, so the app uses "${db.user}". (${error.message})`)
  }
}
// A database that was in use before still has its administrators, so there is nothing to ask about them.
const admins = await connection.query(`SELECT email FROM ${ident(db.database)}.users WHERE role = 'admin' AND status = 'active' ORDER BY id`).then(
  ([rows]) => rows.map((row) => row.email),
  () => [],
)
await connection.end()

/* ---------- The site and its first administrator ---------- */

console.log('\nYour site')
const address = (
  await ask('  Address people will open', old?.APP_URL || 'http://localhost:3000', (v) => (URL.canParse(v) && /^https?:$/.test(new URL(v).protocol) ? null : 'Type the whole address, starting with http:// or https://.'))
).replace(/\/+$/, '')
const url = new URL(address)
const local = ['localhost', '127.0.0.1'].includes(url.hostname)
const port = await ask('  Port the app listens on', local && url.port ? url.port : old?.PORT || '3000', (v) => (/^\d{2,5}$/.test(v) && Number(v) < 65536 ? null : 'Type a number.'))
const behind = !local && (await yes('  Does it run behind a web server such as Nginx, Caddy or Apache?'))

let name = '', email = '', password = '', made = false
if (!admins.length) {
  console.log('\nAdministrator')
  name = await ask('  Name', old?.ADMIN_NAME || 'Administrator')
  email = (await ask('  Email address to sign in with', old?.ADMIN_EMAIL || '', (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : 'Type a full email address.'))).toLowerCase()
  for (;;) {
    password = await secret('  Password, at least 10 characters (leave empty and one is made for you)')
    if (!password || password.length >= 10) break
    console.log('  That is too short.')
  }
  made = !password
  if (made) password = Array.from({ length: 4 }, () => crypto.randomBytes(3).toString('hex')).join('-')
}
rl.removeAllListeners('close')
rl.close()

/* ---------- The .env file ---------- */

const quote = (value) => {
  if (/^[\w@%+=:,./~-]*$/.test(value)) return value
  if (!value.includes("'")) return `'${value}'`
  if (!/["\\$]/.test(value)) return `"${value}"`
  if (!value.includes('`')) return '`' + value + '`'
  return quit('A password contains all three kinds of quotation marks. Pick one without them.')
}
// Losing the key makes saved mailbox passwords unreadable, so an existing one always stays.
const keyFile = path.join(root, 'data/secret.key')
const key = old?.APP_SECRET || (fs.existsSync(keyFile) ? '' : crypto.randomBytes(48).toString('base64url'))
if (admins.length && key && !old?.APP_SECRET)
  console.log(`
This database was used by an earlier installation. The mailbox passwords saved in it can only be read with
the APP_SECRET (or data/secret.key) of that installation. Without it, every mailbox has to be connected again.`)
const lines = [
  ['# Written by "npm run setup". Every possible setting is explained in .env.example.'],
  ['APP_URL', address],
  ['PORT', port],
  behind && ['TRUST_PROXY', '1'],
  key ? ['APP_SECRET', key] : ['# The secret key is kept in data/secret.key.'],
  [''],
  ['DB_HOST', db.host],
  ['DB_PORT', String(db.port)],
  ['DB_USER', db.user],
  ['DB_PASSWORD', db.password],
  ['DB_NAME', db.database],
  db.ssl && ['DB_SSL', 'true'],
  db.trust && ['DB_TRUST_NETWORK', 'true'],
  ...(admins.length ? [] : [[''], ['# Only used on the first start, to make the administrator.'], ['ADMIN_NAME', name], ['ADMIN_EMAIL', email], ['ADMIN_PASSWORD', password]]),
  [''],
  ...(old ? ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURITY', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ALLOW_PRIVATE_MAIL_HOSTS', 'DATA_DIR', 'HOST'].filter((k) => old[k]).map((k) => [k, old[k]]) : []),
].filter(Boolean)
if (old) fs.copyFileSync(envFile, `${envFile}.old`)
fs.writeFileSync(envFile, lines.map(([k, v]) => (v === undefined ? k : `${k}=${quote(v)}`)).join('\n') + '\n', { mode: 0o600 })
fs.chmodSync(envFile, 0o600)
console.log(`\nWrote ${envFile}${old ? ' (the old one is in .env.old)' : ''}`)

/* ---------- Building ---------- */

console.log('Building the app…')
const built = spawnSync('npm', ['run', 'build', '--silent'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' })
if (built.status) quit('The app could not be built. The messages above say why. Once that is solved, run "npm run build".')

console.log(`
Ready. Start it with:

  npm start

Then open ${address}
${
  admins.length
    ? `The administrator is still ${admins[0]}.
If the password is lost, make a new one with:

  npm run admin -- password ${admins[0]}`
    : `Sign in as ${email}${made ? `\nPassword:  ${password}` : ' with the password you chose.'}`
}
`)
