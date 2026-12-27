import mysql from 'mysql2/promise'
import { config } from '../config.ts'
import { sha256 } from '../lib/crypto.ts'
import { connect, Db, serverOptions } from './index.ts'
import { migrations, NOW, TABLE } from './tables.ts'

/** Creates the database itself when the account is allowed to, so a fresh server needs no manual step. */
async function ensureDatabase() {
  // Hosting companies let nobody do that. Databases are made in their panel.
  if (config.hosted) return
  try {
    const connection = await mysql.createConnection(serverOptions)
    try {
      await connection.query(`CREATE DATABASE IF NOT EXISTS \`${config.db.database.replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
    } finally {
      await connection.end()
    }
  } catch (error) {
    const code = (error as { code?: string }).code
    // An account limited to one existing database cannot create it; the pool will report any real problem.
    if (code !== 'ER_DBACCESS_DENIED_ERROR' && code !== 'ER_ACCESS_DENIED_ERROR') throw error
  }
}

export async function migrate(): Promise<string[]> {
  await ensureDatabase()
  const applied: string[] = []
  // Locks are shared by everyone on the MySQL server, and there may be more than one of these apps.
  const lock = `nightpost_${sha256(config.db.database).slice(0, 24)}`
  const { connection, release } = await connect()
  try {
    await connection.query('SELECT GET_LOCK(?, 60)', [lock])
    await connection.query(`CREATE TABLE IF NOT EXISTS migrations (id VARCHAR(100) PRIMARY KEY, applied_at ${NOW}) ${TABLE}`)
    const done = new Set((await new Db(connection).rows<{ id: string }>('SELECT id FROM migrations')).map((r) => r.id))
    for (const migration of migrations) {
      if (done.has(migration.id)) continue
      for (const statement of migration.statements) await connection.query(statement)
      await connection.query('INSERT INTO migrations (id) VALUES (?)', [migration.id])
      applied.push(migration.id)
    }
  } finally {
    await connection.query('SELECT RELEASE_LOCK(?)', [lock]).catch(() => {})
    release()
  }
  return applied
}
