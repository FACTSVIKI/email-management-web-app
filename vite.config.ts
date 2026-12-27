import fs from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** The PDF viewer loads fonts and decoders by itself, so they have to be there under a fixed address. */
function pdfData(): Plugin {
  const source = path.resolve('node_modules/pdfjs-dist')
  const folders = ['cmaps', 'standard_fonts', 'wasm', 'iccs']
  return {
    name: 'pdf-data',
    configureServer(server) {
      server.middlewares.use('/pdf', (req, res, next) => {
        const file = path.join(source, decodeURIComponent((req.url ?? '').split('?')[0]!))
        if (!folders.some((f) => file.startsWith(path.join(source, f) + path.sep)) || !fs.existsSync(file)) return next()
        if (file.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm')
        fs.createReadStream(file).pipe(res)
      })
    },
    writeBundle({ dir }) {
      for (const folder of folders) fs.cpSync(path.join(source, folder), path.join(dir!, 'pdf', folder), { recursive: true })
    },
  }
}

export default defineConfig({
  root: 'web',
  plugins: [react(), pdfData()],
  resolve: { alias: { '@shared': path.resolve('shared'), '@': path.resolve('web/src') } },
  build: { outDir: '../dist/web', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 900 },
  // The server refuses writes that name another origin, so it has to see the address the browser really uses.
  server: { port: 5173, proxy: { '/api': { target: `http://localhost:${process.env.PORT || 3000}`, changeOrigin: false } } },
})
