import os from 'node:os'
import mysql, { type Connection, type RowDataPacket } from 'mysql2/promise'
import { connectionOptions, databaseServer } from '../db/server.ts'
import { tableNames } from '../db/tables.ts'
import { invalid, upstream, type AppError } from '../lib/errors.ts'
import { randomBytes } from '../lib/random.ts'

/** Tries out what someone typed into the setup page, before anything is saved. */
export interface Login {
  database: string
  user: string
  password: string
}

/** cPanel puts this in front of the name of every database and user. */
export const prefix = (() => {
  try {
    return `${os.userInfo().username}_`
  } catch {
    return ''
  }
})()

const codeOf = (error: unknown) => (error as { code?: string } | null)?.code ?? ''
export const isRefused = (error: unknown) => ['ER_ACCESS_DENIED_ERROR', 'ER_ACCESS_DENIED_NO_PASSWORD_ERROR'].includes(codeOf(error))
export const isClosed = (error: unknown) => ['ER_DBACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR'].includes(codeOf(error))

const rows = async <T>(connection: Connection, sql: string) => (await connection.query<RowDataPacket[]>(sql))[0] as T[]
const connect = (login: Login) => mysql.createConnection({ ...connectionOptions(databaseServer(true)), ...login, charset: 'utf8mb4_unicode_ci', connectTimeout: 10_000 })

/** Opens the database, also when the name of the account was left out of the names. Returns the names that worked. */
async function openDatabase(login: Login): Promise<{ login: Login; connection: Connection }> {
  const whole = (name: string) => (name.startsWith(prefix) ? name : prefix + name)
  const other = { ...login, user: whole(login.user), database: whole(login.database) }
  const attempts = other.user === login.user && other.database === login.database ? [login] : [login, other]
  let problem: unknown
  for (const attempt of attempts) {
    try {
      return { login: attempt, connection: await connect(attempt) }
    } catch (error) {
      // To be let in without reaching the database is further than not to be let in.
      if (!problem || (isRefused(problem) && isClosed(error))) problem = error
      if (!isRefused(error) && !isClosed(error)) break
    }
  }
  throw explain(problem)
}

/** Newer versions of cPanel call this screen by the first name, older ones by the second. */
export const SCREEN = 'Manage My Databases (older versions: MySQL Databases)'

function explain(error: unknown): unknown {
  if (isRefused(error)) return invalid({ user: 'MySQL doesn’t accept this user with this password.', password: `Check the password, or give the user a new one in cPanel under ${SCREEN}.` })
  if (isClosed(error))
    return invalid({ database: `The user can’t open a database with this name. Check the name. If it is right, add the user to it in cPanel under ${SCREEN} and tick ALL PRIVILEGES.` })
  if (['ENOENT', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EACCES'].includes(codeOf(error)))
    return upstream('No MySQL server answers here. If your hosting company names another server for it, add that as the variable DB_HOST in Setup Node.js App and press Restart.', 'no_database')
  return error
}

const NO_RIGHTS = `This user may not do everything in the database. In cPanel under ${SCREEN}, click the user beside the database, tick ALL PRIVILEGES and save.`

/** Does once what the app will have to do later: make tables that refer to each other, change them, remove them. */
async function checkRights(connection: Connection): Promise<AppError | null> {
  // Two of these checks can run at the same time.
  const one = `nightpost_check_${randomBytes(5).toString('hex')}`
  const two = `${one}_two`
  const clear = () => connection.query(`DROP TABLE IF EXISTS ${two}, ${one}`)
  try {
    await connection.query(`CREATE TABLE ${one} (id INT PRIMARY KEY) ENGINE=InnoDB`)
    await connection.query(`CREATE TABLE ${two} (id INT PRIMARY KEY, one INT NULL, data JSON NULL, at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), FOREIGN KEY (one) REFERENCES ${one} (id)) ENGINE=InnoDB`)
    await connection.query(`ALTER TABLE ${two} ADD COLUMN more INT NULL, ADD INDEX (more)`)
    await connection.query(`INSERT INTO ${one} (id) VALUES (1)`)
    await connection.query(`UPDATE ${one} SET id = 2`)
    await connection.query(`DELETE FROM ${one}`)
    await clear()
    return null
  } catch (error) {
    await clear().catch(() => {})
    if (/ACCESS_DENIED/.test(codeOf(error))) return invalid({ database: NO_RIGHTS })
    const { version } = (await rows<{ version: string }>(connection, 'SELECT VERSION() AS version'))[0]!
    console.error(`The database (${version}) refused a test table:`, error)
    return invalid({ database: `This database (${version}) can’t hold the tables of the app. MySQL 5.7.8 or MariaDB 10.2.7 is the oldest that can.` })
  }
}

/** Checks the login and what is in the database. Throws an explanation beside the field it is about. */
export async function tryDatabase(typed: Login): Promise<{ login: Login; hasAdmin: boolean; isInstalled: boolean }> {
  const { login, connection } = await openDatabase(typed)
  try {
    const tables = new Set((await rows<Record<string, string>>(connection, 'SHOW TABLES')).map((row) => Object.values(row)[0]!.toLowerCase()))
    // Other programs have a table of this name too, so it is what's in it that counts.
    const isInstalled = tables.has('migrations') && (await rows<{ id?: unknown }>(connection, 'SELECT * FROM migrations')).some((row) => row.id === '001_initial')
    if (!isInstalled && [...tableNames, 'migrations'].some((name) => tables.has(name)))
      throw invalid({ database: `Another program already uses this database. Make a new one for this app in cPanel under ${SCREEN}.` })
    const problem = await checkRights(connection)
    if (problem) throw problem
    return { login, isInstalled, hasAdmin: isInstalled && (await rows(connection, "SELECT id FROM users WHERE role = 'admin' LIMIT 1")).length > 0 }
  } finally {
    connection.destroy()
  }
}
