// Makes nightpost-cpanel.zip: the app for shared hosting with cPanel. Everything it needs is inside, so nothing has to
// be installed or built over there. Run it with "npm run cpanel".
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { zipSync } from 'fflate'

const root = path.resolve(import.meta.dirname, '..')
const out = path.join(root, 'dist/cpanel')
const app = path.join(out, 'nightpost')
const { version, description } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const quit = (text) => {
  console.error(text)
  process.exit(1)
}
if (!fs.existsSync(path.join(root, 'dist/web/index.html'))) quit('Build the pages first: npm run build')

fs.rmSync(out, { recursive: true, force: true })
fs.cpSync(path.join(root, 'hosting/cpanel'), app, { recursive: true })
fs.cpSync(path.join(root, 'dist/web'), path.join(app, 'web'), { recursive: true })

/* ---------- The server, with its packages inside ---------- */

const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: { hosted: 'server/hosted.ts', 'html-worker': 'server/lib/html-worker.ts' },
  outdir: path.join(app, 'server'),
  bundle: true,
  external: ['sharp'],
  splitting: true,
  platform: 'node',
  format: 'esm',
  // CloudLinux 7 has nothing newer. Everything else runs with 22 or 24.
  target: 'node20.12',
  // Some packages are written the old way and expect these to be there.
  banner: {
    js: "import { createRequire as nightpostRequire } from 'node:module'\nconst require = nightpostRequire(import.meta.url), __filename = import.meta.filename, __dirname = import.meta.dirname",
  },
  metafile: true,
  logLevel: 'warning',
})

/* ---------- The picture library, which is a program for one kind of machine ---------- */

const sharp = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages['node_modules/sharp'].version
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nightpost-'))
fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ private: true, dependencies: { sharp } }))
const installed = spawnSync('npm', ['install', '--os=linux', '--cpu=x64', '--libc=glibc', '--ignore-scripts', '--no-package-lock', '--no-audit', '--no-fund', '--silent'], { cwd: work, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' })
if (installed.status) quit('The picture library could not be downloaded.')
fs.cpSync(path.join(work, 'node_modules'), path.join(app, 'server/node_modules'), { recursive: true, filter: (from) => path.basename(from) !== '.package-lock.json' })
fs.rmSync(work, { recursive: true, force: true })

/* ---------- Small files ---------- */

const write = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(app, name)), { recursive: true })
  fs.writeFileSync(path.join(app, name), text)
}
write('package.json', JSON.stringify({ name: 'nightpost', version, private: true, description, main: 'app.js', scripts: { start: 'node app.js' }, engines: { node: '>=20.12' } }, null, 2) + '\n')
write('server/package.json', JSON.stringify({ private: true, type: 'module' }) + '\n')
// Older versions of Notepad only know the line ends of Windows.
write('INSTALL.txt', fs.readFileSync(path.join(root, 'hosting/cpanel/INSTALL.txt'), 'utf8').replace(/\r?\n/g, '\r\n'))
// A new date here tells the web server to start the app again after an update.
write('tmp/restart.txt', `${new Date().toISOString()}\n`)

// Whoever passes on these packages has to pass on their licenses too.
const packages = [...new Set(Object.keys(metafile.inputs).flatMap((file) => file.match(/^node_modules\/(?:.+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)\//)?.[0] ?? []))].sort()
const license = (folder) => {
  const info = JSON.parse(fs.readFileSync(path.join(root, folder, 'package.json'), 'utf8'))
  const file = fs.readdirSync(path.join(root, folder)).find((name) => /^(licen[cs]e|copying)/i.test(name))
  return `${info.name} ${info.version} (${info.license ?? 'see below'})\n\n${file ? fs.readFileSync(path.join(root, folder, file), 'utf8').trim() : 'No license text is included in this package.'}`
}
write('server/LICENSES.txt', packages.map(license).join(`\n\n${'-'.repeat(80)}\n\n`) + '\n')

/* ---------- The zip file ---------- */

const files = {}
const now = new Date()
for (const entry of fs.readdirSync(out, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const full = path.join(entry.parentPath, entry.name)
  // Unix, and readable by the web server, whatever this machine does with permissions.
  files[path.relative(out, full).split(path.sep).join('/')] = [fs.readFileSync(full), { os: 3, attrs: 0o100644 << 16, mtime: now, level: 9 }]
}
const zip = path.join(root, 'nightpost-cpanel.zip')
fs.writeFileSync(zip, zipSync(files))
console.log(`Wrote ${zip}: ${Object.keys(files).length} files, ${(fs.statSync(zip).size / 1024 / 1024).toFixed(1)} MB`)
