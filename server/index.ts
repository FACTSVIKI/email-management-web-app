import fs from 'node:fs'
import path from 'node:path'
import { config, site } from './config.ts'
import { REQUEST_TIMEOUT, run } from './run.ts'
import { prepare } from './setup.ts'

async function connect() {
  // In Docker the database is often still starting when the app is.
  for (let attempt = 1; ; attempt++) {
    try {
      return await prepare()
    } catch (error) {
      const code = (error as { code?: string }).code ?? ''
      if (!['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ECONNRESET'].includes(code) || attempt >= 20) {
        if (code === 'ER_ACCESS_DENIED_ERROR') console.error(`MySQL refused the user "${config.db.user}". Check DB_USER and DB_PASSWORD in the .env file.`)
        else if (code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED') console.error(`MySQL at ${config.db.host} is on another machine and the connection is not encrypted. Set DB_SSL=true, or DB_TRUST_NETWORK=true if both are on a private network.`)
        else if (code === 'ECONNREFUSED' || code === 'ENOTFOUND') console.error(`No MySQL server answered at ${config.db.host}:${config.db.port}. Check DB_HOST and DB_PORT, and that MySQL is running.`)
        else console.error('The database could not be prepared:', error)
        process.exit(1)
      }
      if (attempt === 1) console.log(`Waiting for MySQL at ${config.db.host}:${config.db.port}…`)
      await new Promise((resolve) => setTimeout(resolve, 3000))
    }
  }
}

const { firstAdmin } = await connect()
// Next to this file once built; under dist when the server runs from its source.
const built = path.resolve(import.meta.dirname, import.meta.filename.endsWith('.ts') ? '../dist/web' : '../web')
const webDir = fs.existsSync(path.join(built, 'index.html')) ? built : null
const { app, stop } = await run(webDir)
const server = app.listen(config.port, config.host, () => {
  console.log(`Running at ${site.url}`)
  if (!webDir) console.log('Only the API is running. Use "npm run dev" for development, or "npm run build" first.')
  if (firstAdmin) {
    console.log(`\nAdministrator: ${firstAdmin.email}`)
    console.log(firstAdmin.password ? `Password:      ${firstAdmin.password}\nYou will be asked to choose your own when you sign in.\n` : 'Password:      the ADMIN_PASSWORD from your .env file\n')
  }
})
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${config.port} is already in use. Set another PORT in the .env file.` : error)
  process.exit(1)
})
server.requestTimeout = REQUEST_TIMEOUT
process.on('SIGTERM', () => void stop(server))
process.on('SIGINT', () => void stop(server))
// One broken connection must never take the whole app down with it.
process.on('unhandledRejection', (error) => console.error('Unhandled:', error))
