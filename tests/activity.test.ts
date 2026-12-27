import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

const read = (folder: string): string[] => fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? read(path.join(folder, entry.name)) : [fs.readFileSync(path.join(folder, entry.name), 'utf8')]))

it('every logged action has a text in the activity log', () => {
  const texts = new Set([...fs.readFileSync('web/src/pages/admin/events.tsx', 'utf8').matchAll(/^ {2}'([a-z]+\.[a-z_]+)': '/gm)].map((m) => m[1]!))
  const logged = read('server').flatMap((source) => source.split('\n').filter((line) => /\baudit\(/.test(line)).flatMap((line) => [...line.matchAll(/'([a-z]+\.[a-z_]+)'/g)].map((m) => m[1]!)))
  // These are put together from the new status of a person.
  logged.push('user.approved', 'user.reactivated', 'user.suspended', 'user.pending')
  expect(new Set(logged).size).toBeGreaterThan(40)
  expect([...new Set(logged)].filter((action) => !texts.has(action))).toEqual([])
})
