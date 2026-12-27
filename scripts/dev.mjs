// Starts the server and the interface for development. Both reload when a file changes.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const envFile = path.resolve(process.env.ENV_FILE || path.join(root, '.env'))
if (!fs.existsSync(envFile) && !process.env.DB_HOST) {
  console.error('There is no .env file yet. Run "npm run setup" first.')
  process.exit(1)
}
if (fs.existsSync(envFile)) process.loadEnvFile(envFile)

const env = { ...process.env, NODE_ENV: 'development' }
const bin = (name, file) => path.join(root, 'node_modules', name, file)
const parts = [
  spawn(process.execPath, ['--watch-path=server', '--watch-path=shared', '--watch-preserve-output', '--import', 'tsx', 'server/index.ts'], { cwd: root, env, stdio: 'inherit' }),
  spawn(process.execPath, [bin('vite', 'bin/vite.js')], { cwd: root, env, stdio: 'inherit' }),
]
let stopping = false
const stop = (code = 0) => {
  if (stopping) return
  stopping = true
  for (const part of parts) part.kill('SIGTERM')
  setTimeout(() => process.exit(code), 1500).unref()
}
// When one of the two ends, the other is of no use.
for (const part of parts) part.on('exit', (code) => stop(code ?? 0))
process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())
