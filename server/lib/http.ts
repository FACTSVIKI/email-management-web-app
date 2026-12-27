import fs from 'node:fs'
import path from 'node:path'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import multer, { MulterError, type StorageEngine } from 'multer'
import { DATA_PART, type FormInfo } from '../../shared/transport.ts'
import { badRequest } from './errors.ts'
import { dirs, remove } from './files.ts'
import { randomBytes } from './random.ts'
import { Undash } from './transport.ts'

export type ReceivedFile = Express.Multer.File

/** The person signed in. Only used behind requireUser or requireSession, so it is always there. */
export const me = (req: Request) => req.user!

/** What the page says about the files that follow. All of a small form can arrive at once, so the files wait for this. */
const described = new WeakMap<Request, Promise<FormInfo['files']>>()

async function describe(req: Request, part: NodeJS.ReadableStream): Promise<FormInfo['files']> {
  try {
    const { fields, files } = JSON.parse((await buffer(part)).toString('utf8')) as FormInfo
    Object.assign(req.body, fields)
    return files.map((f) => ({ name: String(f.name), type: String(f.type) || 'application/octet-stream', dashed: f.dashed === true }))
  } catch {
    throw badRequest('That upload could not be read. Try again.')
  }
}

/** Files go to the temporary folder, under the name and type that came along with them. */
const storage: StorageEngine = {
  _handleFile(req, file, done) {
    const save = async () => {
      if (file.fieldname === DATA_PART) {
        const files = describe(req, file.stream)
        described.set(req, files)
        await files
        return {}
      }
      const info = (await described.get(req))?.shift()
      const target = path.join(dirs.tmp, randomBytes(16).toString('hex'))
      const out = fs.createWriteStream(target, { mode: 0o600 })
      try {
        await (info?.dashed ? pipeline(file.stream, new Undash(), out) : pipeline(file.stream, out))
      } catch (error) {
        await remove(target)
        throw error
      }
      return { path: target, size: out.bytesWritten, ...(info ? { originalname: info.name, mimetype: info.type } : {}) }
    }
    save().then((saved) => done(null, saved), done)
  },
  _removeFile(_req, file, done) {
    void (file.path ? remove(file.path) : Promise.resolve()).then(() => done(null))
  },
}

/**
 * Takes files from a form and keeps them in the temporary folder while the request runs.
 * Whatever has not been moved somewhere else by the end is removed again.
 */
export function receiveFiles(field: string, options: { count: number; megabytes: () => number }): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const megabytes = options.megabytes()
    const upload = multer({ storage, defParamCharset: 'utf8', limits: { fileSize: Math.floor(megabytes * 1024 * 1024), files: options.count + 1, fields: 40, fieldSize: 200_000 } })
    res.on('close', () => {
      for (const file of received(req)) void remove(file.path)
    })
    upload.fields([{ name: DATA_PART, maxCount: 1 }, { name: field, maxCount: options.count }])(req, res, (error: unknown) => {
      req.files = (req.files as Record<string, ReceivedFile[]> | undefined)?.[field] ?? []
      if (error instanceof MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') return next(badRequest(`Files can be up to ${megabytes} MB each.`))
        if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest(options.count === 1 ? 'Send one file at a time.' : `Send up to ${options.count} files at a time.`))
        return next(badRequest('That upload could not be read. Try again.'))
      }
      next(error)
    })
  }
}

export const received = (req: Request): ReceivedFile[] => (Array.isArray(req.files) ? req.files : [])
export function oneFile(req: Request): ReceivedFile {
  const file = received(req)[0]
  if (!file) throw badRequest('Choose a file first.')
  return file
}
