import mysql from 'mysql2/promise'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    /** Whether there is a MySQL database that the tests may empty and fill. */
    database: boolean
  }
}

/** Empties the test database before the run. Without one, the tests that need it are skipped. */
export default async function setup(project: TestProject) {
  const env = project.config.env as Record<string, string>
  const name = env.DB_NAME!
  // Everything in it is deleted below, so a real database must never end up here.
  if (!/test/i.test(name)) throw new Error(`The tests only use a database with "test" in its name, not "${name}".`)
  let ready = false
  try {
    const near = ['127.0.0.1', 'localhost', '::1'].includes(env.DB_HOST!) || env.DB_TRUST_NETWORK === 'true'
    const connection = await mysql.createConnection({ host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER, password: env.DB_PASSWORD, ...(env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : { allowPublicKeyRetrieval: near }) })
    try {
      await connection.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`).catch(() => {})
      await connection.query(`USE \`${name}\``)
      const [tables] = await connection.query<mysql.RowDataPacket[]>('SHOW TABLES')
      await connection.query('SET FOREIGN_KEY_CHECKS = 0')
      for (const row of tables) await connection.query(`DROP TABLE \`${Object.values(row)[0]}\``)
      ready = true
    } finally {
      await connection.end()
    }
  } catch (error) {
    console.warn(`\nThe tests that need MySQL are skipped, because the database "${name}" can’t be used: ${(error as Error).message}\n`)
  }
  project.provide('database', ready)
}
