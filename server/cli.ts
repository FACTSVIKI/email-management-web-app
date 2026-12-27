import { db, pool } from './db/index.ts'
import { hashPassword, randomPassword } from './lib/crypto.ts'
import { prepare } from './setup.ts'
import { removeTwoFactor } from './auth/two-factor.ts'

/** For whoever runs the server, when the admin panel itself is out of reach. */
const HELP = `
  npm run admin -- create <email> [name]     Add an administrator (or make a user one)
  npm run admin -- password <email>          Give someone a new temporary password
  npm run admin -- two-factor-off <email>    Turn off 2-step verification for someone
  npm run admin -- list                      Show the administrators
`

async function main([command, rawEmail, ...rest]: string[]) {
  const email = rawEmail?.trim().toLowerCase()
  await prepare()
  if (command === 'list') {
    for (const admin of await db.rows("SELECT name, email, status FROM users WHERE role = 'admin' ORDER BY id")) console.log(`${admin.email}  ${admin.name}  ${admin.status}`)
    return
  }
  if (!email || !['create', 'password', 'two-factor-off'].includes(command ?? '')) return console.log(HELP)
  const user = await db.one<{ id: number }>('SELECT id FROM users WHERE email = ?', [email])
  if (command === 'create' && user) {
    await db.update('users', { role: 'admin', status: 'active' }, { id: user.id })
    return console.log(`${email} is now an administrator.`)
  }
  if (command !== 'create' && !user) {
    process.exitCode = 1
    return console.error(`There is no user with the address ${email}.`)
  }
  if (command === 'two-factor-off') {
    await removeTwoFactor(user!.id)
    return console.log(`2-step verification is off for ${email}.`)
  }
  const password = randomPassword()
  const password_hash = await hashPassword(password)
  if (user) {
    await db.update('users', { password_hash, must_change_password: true }, { id: user.id })
    await db.run('DELETE FROM sessions WHERE user_id = ?', [user.id])
  } else await db.insert('users', { name: rest.join(' ') || 'Administrator', email, password_hash, role: 'admin', must_change_password: true })
  console.log(`${email}\nTemporary password: ${password}`)
}

await main(process.argv.slice(2)).finally(() => pool.end())
process.exit()
