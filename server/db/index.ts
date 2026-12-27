import { setTimeout as pause } from 'node:timers/promises'
import mysql, { type Pool, type PoolConnection, type ResultSetHeader } from 'mysql2/promise'
import { config } from '../config.ts'
import { AppError } from '../lib/errors.ts'
import { Places } from './places.ts'
import { connectionOptions } from './server.ts'

/** How to reach the MySQL server, without naming a database. */
export const serverOptions = {
  ...connectionOptions(config.db),
  user: config.db.user,
  password: config.db.password,
}

export const pool: Pool = mysql.createPool({
  ...serverOptions,
  database: config.db.database,
  charset: 'utf8mb4_unicode_ci',
  timezone: 'Z',
  decimalNumbers: true,
  supportBigNumbers: true,
  // Objects handed to a placeholder are never expanded into `column = value` pairs.
  stringifyObjects: true,
  connectionLimit: config.db.connections,
  // Hosting companies limit how many connections an account may have, so those not needed are given back.
  ...(config.hosted ? { maxIdle: 2, idleTimeout: 20_000 } : {}),
  enableKeepAlive: true,
})
pool.on('connection', (connection) => {
  // Keep NOW() and CURRENT_TIMESTAMP in UTC, and refuse what doesn't fit, whatever the server itself is set to.
  ;(connection as unknown as { query(sql: string): void }).query("SET time_zone = '+00:00', sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'")
})

const REFUSED = new Set(['ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS', 'ER_USER_LIMIT_REACHED'])
const places = new Places(config.db.connections)
let held = 0
/** Hands over a connection that nobody else uses. Where the server allows only a few, this waits until one is free. */
export async function connect(): Promise<{ connection: PoolConnection; release(): void }> {
  const until = Date.now() + 10_000
  for (let wait = 200; ; wait = Math.min(wait * 2, 2000)) {
    await places.enter()
    try {
      const connection = await pool.getConnection()
      held++
      return {
        connection,
        release() {
          held--
          connection.release()
          places.leave()
        },
      }
    } catch (error) {
      const refused = REFUSED.has((error as { code?: string }).code ?? '')
      if (refused) places.refused()
      places.leave()
      if (!refused || Date.now() > until) throw error
      // With no connection here that could be passed on, something else has them all.
      if (!held) await pause(wait)
    }
  }
}

interface Executor {
  query(sql: string, params?: unknown[]): Promise<[unknown, unknown]>
}
const anyConnection: Executor = {
  async query(sql, params) {
    const { connection, release } = await connect()
    try {
      return await connection.query(sql, params)
    } finally {
      release()
    }
  },
}
/** The most the MySQL server accepts at once. Beyond that it hangs up without a word. */
let packetLimit = Infinity
export async function readPacketLimit(): Promise<number> {
  packetLimit = (await db.value('SELECT @@max_allowed_packet')) ?? Infinity
  return packetLimit
}
/** Roughly how many bytes values take up in a statement. */
export const sizeOf = (value: unknown): number =>
  typeof value === 'string' ? Buffer.byteLength(value) + 4 : Buffer.isBuffer(value) ? value.length + 4 : Array.isArray(value) ? value.reduce<number>((sum, item) => sum + sizeOf(item), 4) : 24
function fitsPacket(sql: string, params: unknown[]): boolean {
  const size = sql.length + sizeOf(params)
  // Escaping can double the size at most, so nearly everything passes without being written out here.
  return size * 2 < packetLimit || Buffer.byteLength(mysql.format(sql, params as never, true, 'Z')) < packetLimit - 64
}

export type Row = Record<string, any>

const ident = (name: string) => '`' + name.replace(/`/g, '') + '`'
function toSql(value: unknown): unknown {
  if (value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) return toJson(value)
  return value
}
/** For JSON columns. MySQL refuses a whole statement over half an emoji, which a text cut elsewhere can end with. */
export const toJson = (value: unknown): string => JSON.stringify(value, (_key, item) => (typeof item === 'string' ? item.toWellFormed() : item))

export class Db {
  constructor(private readonly executor: Executor) {}

  async rows<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    const [rows] = await this.executor.query(sql, params)
    return rows as T[]
  }
  async one<T = Row>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.rows<T>(sql, params))[0] ?? null
  }
  /** First column of the first row. */
  async value<T = number>(sql: string, params: unknown[] = []): Promise<T | null> {
    const row = await this.one<Row>(sql, params)
    return row ? (Object.values(row)[0] as T) : null
  }
  async run(sql: string, params: unknown[] = []): Promise<{ insertId: number; affected: number }> {
    if (!fitsPacket(sql, params)) throw new AppError(413, 'too_large', 'This is too large for the database of this site. Use smaller pictures, or ask your administrator to raise “max_allowed_packet” in MySQL.')
    const [result] = await this.executor.query(sql, params)
    const header = result as ResultSetHeader
    return { insertId: header.insertId, affected: header.affectedRows }
  }
  /** Column names come from code, never from a request. Undefined values are left to the column default. */
  async insert(table: string, data: Row): Promise<number> {
    const entries = Object.entries(data).filter(([, v]) => v !== undefined)
    const sql = `INSERT INTO ${ident(table)} (${entries.map(([k]) => ident(k)).join(', ')}) VALUES (${entries.map(() => '?').join(', ')})`
    return (await this.run(sql, entries.map(([, v]) => toSql(v)))).insertId
  }
  async update(table: string, data: Row, where: Row): Promise<number> {
    const set = Object.entries(data).filter(([, v]) => v !== undefined)
    if (!set.length) return 0
    const cond = Object.entries(where)
    if (!cond.length) throw new Error('update() needs a condition')
    const sql = `UPDATE ${ident(table)} SET ${set.map(([k]) => `${ident(k)} = ?`).join(', ')} WHERE ${cond.map(([k]) => `${ident(k)} = ?`).join(' AND ')}`
    return (await this.run(sql, [...set, ...cond].map(([, v]) => toSql(v)))).affected
  }
}

export const db = new Db(anyConnection)

export async function tx<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const { connection, release } = await connect()
  try {
    await connection.beginTransaction()
    const result = await work(new Db(connection))
    await connection.commit()
    return result
  } catch (error) {
    await connection.rollback().catch(() => {})
    throw error
  } finally {
    release()
  }
}

/** MySQL returns JSON columns parsed, MariaDB returns them as text. */
export function json<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback
  if (typeof value !== 'string') return value as T
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

const GONE = new Set(['PROTOCOL_CONNECTION_LOST', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ENOENT', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS', 'ER_USER_LIMIT_REACHED', 'ER_SERVER_SHUTDOWN', 'ER_CLIENT_INTERACTION_TIMEOUT'])
/** The database itself is out of reach for the moment, as opposed to a statement it refused. */
export const isDatabaseGone = (error: unknown) => {
  const { code, sqlState, fatal, syscall } = (error ?? {}) as { code?: string; sqlState?: string; fatal?: boolean; syscall?: string }
  return GONE.has(code ?? '') && (fatal === true || sqlState !== undefined || syscall === 'connect')
}

export const isDuplicate = (error: unknown) => (error as { code?: string })?.code === 'ER_DUP_ENTRY'
