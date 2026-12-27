'use strict'

/**
 * Hosting companies load the start file the old way, with require(), and wait until it listens. The app itself is
 * made of modern modules and has to look at its database first. So the door opens here at once, and whoever comes
 * early waits behind it until the app has started.
 */
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const page = require('./page.cjs')

const root = path.dirname(__dirname)
process.env.NODE_ENV = 'production'
process.env.HOSTED = '1'
process.env.TRUST_PROXY ||= '1'
process.env.DATA_DIR ||= path.join(root, 'data')

// Where messages of an app end up differs from one hosting company to the next. A copy is always kept in the data folder.
const log = path.join(process.env.DATA_DIR, 'log.txt')
try {
  fs.mkdirSync(process.env.DATA_DIR, { recursive: true, mode: 0o700 })
  if ((fs.statSync(log, { throwIfNoEntry: false })?.size ?? 0) > 1_000_000) fs.renameSync(log, path.join(process.env.DATA_DIR, 'log-old.txt'))
} catch {}
const note = (text) => {
  try {
    fs.appendFileSync(log, `${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC  ${String(text).trimEnd()}\n`, { mode: 0o600 })
  } catch {}
}
const write = process.stderr.write.bind(process.stderr)
process.stderr.write = (text, ...rest) => {
  note(text)
  return write(text, ...rest)
}
process.on('uncaughtExceptionMonitor', (error) => note(error?.stack ?? error))
// One broken connection must never take the whole app down with it.
process.on('unhandledRejection', (error) => {
  // Node.js prepares its own fetch along with everything else. Where memory is limited that can fail, and nothing here uses it.
  if (!String(error?.stack).includes('lazyllhttp')) console.error('Unhandled:', error)
})

// Node.js 20 does not have this yet.
Map.groupBy ??= (items, keyOf) => {
  const groups = new Map()
  for (const item of items) {
    const key = keyOf(item)
    if (groups.has(key)) groups.get(key).push(item)
    else groups.set(key, [item])
  }
  return groups
}

let answer = null
const early = []
const open = (handler) => {
  answer = handler
  for (const [request, response] of early.splice(0)) handler(request, response)
}
const server = http.createServer((request, response) => (answer ? answer(request, response) : early.push([request, response])))
// Large files over slow connections need longer than the five minutes Node.js allows.
server.requestTimeout = 30 * 60_000
server.listen(process.env.PORT || 3000)

import('./hosted.js')
  .then(({ start }) => start({ server, root, page }))
  .then(open, (error) => {
    console.error('The app could not start:', error)
    open((_request, response) => {
      response.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(
        page('This site could not start', [
          'If it is your site: some of its files may be missing. Extract the zip file once more in File Manager, then press Restart in Setup Node.js App. Your data stays.',
          'If that does not help, the reason is written in the file data/log.txt in the folder of the app.',
        ]),
      )
    })
  })
