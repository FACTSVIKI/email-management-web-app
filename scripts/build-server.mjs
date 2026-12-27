// Turns the TypeScript server into plain JavaScript in dist/server. Packages stay in node_modules.
import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'

const root = path.resolve(import.meta.dirname, '..')
const outdir = path.join(root, 'dist/server')
fs.rmSync(outdir, { recursive: true, force: true })
await build({
  absWorkingDir: root,
  entryPoints: { index: 'server/index.ts', cli: 'server/cli.ts', 'html-worker': 'server/lib/html-worker.ts' },
  outdir,
  bundle: true,
  packages: 'external',
  splitting: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  // Express and others look at this while running. Whoever sets it differently keeps that.
  banner: { js: "process.env.NODE_ENV ??= 'production'" },
  logLevel: 'warning',
})
console.log('Built the server into dist/server')
