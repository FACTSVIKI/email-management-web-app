import fs from 'node:fs'
import path from 'node:path'
import compression from 'compression'
import express, { type Express, type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import { AppError } from './lib/errors.ts'

/** What every answer goes through and how the pages are served. On shared hosting this also runs before there are settings, so nothing here may load them. */
export function protect(app: Express, secure: () => boolean): void {
  app.disable('x-powered-by')
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          // The PDF viewer decodes some pictures with WebAssembly. No other generated code may run.
          scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          // Pictures in mail and templates can come from anywhere, once the reader allows them.
          imgSrc: ["'self'", 'data:', 'blob:', 'https:', 'http:'],
          mediaSrc: ["'self'", 'blob:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", 'blob:', 'data:'],
          workerSrc: ["'self'", 'blob:'],
          frameSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      strictTransportSecurity: false,
      referrerPolicy: { policy: 'same-origin' },
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: false,
      originAgentCluster: false,
    }),
  )
  app.use((req, res, next) => {
    // Only for this very address: other sites under the same domain may not have a certificate.
    if (secure()) res.set('Strict-Transport-Security', 'max-age=2592000')
    // Browsers complain about these two on a page without https.
    if (secure() || req.secure) res.set({ 'Cross-Origin-Opener-Policy': 'same-origin', 'Origin-Agent-Cluster': '?1' })
    next()
  })
  app.use(compression({ filter: (req, res) => !/event-stream|zip|image\/(?!svg)|video|audio/.test(String(res.getHeader('Content-Type') ?? '')) && compression.filter(req, res) }))
}

/** The built interface. Every address that is not a file gets the same page, and the app takes it from there. */
export function servePages(app: Express, webDir: string, prepared: (page: string) => string): void {
  app.use('/assets', express.static(path.join(webDir, 'assets'), { immutable: true, maxAge: '1y', index: false, fallthrough: false }))
  app.use(express.static(webDir, { index: false, maxAge: '1h' }))
  const file = path.join(webDir, 'index.html')
  let page = '', readAt = 0
  // A new build replaces the files this page points to, so it is read again whenever it has changed.
  const current = () => {
    try {
      const { mtimeMs } = fs.statSync(file)
      if (mtimeMs !== readAt) [page, readAt] = [fs.readFileSync(file, 'utf8'), mtimeMs]
    } catch {
      // In the middle of a build there is no file for a moment. The last one is the best answer.
    }
    return page
  }
  current()
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.set('Cache-Control', 'no-cache').type('html').send(prepared(current()))
  })
}

/** From the disk, from its quota, and from MySQL. */
const FULL = new Set(['ENOSPC', 'EDQUOT', 'ER_DISK_FULL', 'ER_RECORD_FILE_FULL'])

/** Turns whatever went wrong into an answer that can be shown as it is. */
export function answerError(error: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) return next(error)
  if (error instanceof AppError) {
    if (error.status === 429) res.set('Retry-After', String(error.extra.retryAfter ?? 60))
    return void res.status(error.status).json({ error: { code: error.code, message: error.message, ...error.extra } })
  }
  const { status = 500, type, code = '' } = error as { status?: number; type?: string; code?: string }
  if (type === 'entity.too.large') return void res.status(413).json({ error: { code: 'too_large', message: 'That is too large to save. Use smaller pictures.' } })
  if (status >= 400 && status < 500) return void res.status(status).json({ error: { code: 'bad_request', message: 'The request could not be read.' } })
  if (FULL.has(code)) {
    console.error(`${req.method} ${req.path}: no disk space is left (${code}).`)
    return void res.status(507).json({ error: { code: 'storage_full', message: 'The disk space of this site is used up. Its administrator can delete files on the server or get more space from the hosting company.' } })
  }
  console.error(`${req.method} ${req.path} failed:`, error)
  res.status(500).json({ error: { code: 'server', message: 'Something went wrong on the server. Try again; if it keeps happening, tell your administrator.' } })
}

/** Puts data into the page, for the app to read before it draws anything. */
export const embed = (page: string, id: string, data: unknown) =>
  page.replace('</head>', () => `<script type="application/json" id="${id}">${JSON.stringify(data).replace(/</g, '\\u003c')}</script></head>`)
