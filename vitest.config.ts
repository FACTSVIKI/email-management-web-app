import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { defineConfig } from 'vitest/config'

// The tests use the MySQL server from the .env file, but a database and a data folder of their own.
const saved = fs.existsSync('.env') ? parseEnv(fs.readFileSync('.env', 'utf8')) : {}
const from = (key: string, fallback: string) => process.env[key] || saved[key] || fallback

export default defineConfig({
  resolve: { alias: { '@shared': path.resolve('shared'), '@': path.resolve('web/src') } },
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/database.ts',
    testTimeout: 20_000,
    hookTimeout: 40_000,
    env: {
      ENV_FILE: 'tests/none.env',
      NODE_ENV: 'test',
      TZ: 'UTC',
      APP_URL: 'http://localhost:3999',
      APP_SECRET: 'only-for-tests-0123456789-abcdefghijklmnop',
      DATA_DIR: path.join(os.tmpdir(), 'nightpost-tests'),
      DB_HOST: from('DB_HOST', '127.0.0.1'),
      DB_PORT: from('DB_PORT', '3306'),
      DB_USER: from('DB_USER', 'nightpost'),
      DB_PASSWORD: from('DB_PASSWORD', ''),
      DB_SSL: from('DB_SSL', ''),
      DB_TRUST_NETWORK: from('DB_TRUST_NETWORK', ''),
      DB_NAME: process.env.TEST_DB_NAME || `${from('DB_NAME', 'nightpost')}_test`,
      ADMIN_NAME: 'Morgan Lee',
      ADMIN_EMAIL: 'admin@example.com',
      ADMIN_PASSWORD: 'Harbor-Lantern-42',
      SMTP_HOST: '',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      ALLOW_PRIVATE_MAIL_HOSTS: '',
      TRUST_PROXY: '1',
    },
  },
})
