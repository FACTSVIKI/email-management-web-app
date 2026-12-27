import { Transform } from 'node:stream'
import express, { type RequestHandler } from 'express'
import multer, { MulterError } from 'multer'
import { DATA_PART, fromHex, JSON_HEADER, METHOD_HEADER, undashing } from '../../shared/transport.ts'
import { badRequest } from './errors.ts'

const unreadable = () => badRequest('The request could not be read.')

/** Gives a request the method and the query it stands for. See shared/transport.ts for the reason. */
export const unwrap: RequestHandler = (req, _res, next) => {
  const method = req.get(METHOD_HEADER) ?? ''
  if (req.method === 'POST' && ['PUT', 'PATCH', 'DELETE'].includes(method)) req.method = method
  const at = req.url.indexOf('?_=')
  if (at < 0) return next()
  try {
    const params = JSON.parse(fromHex(req.url.slice(at + 3))) as Record<string, string>
    req.url = `${req.url.slice(0, at)}?${new URLSearchParams(params)}`
  } catch {
    return next(unreadable())
  }
  next()
}

/** Reads JSON, sent either as it is or as the only part of a form. */
export function jsonBody(megabytes: number): RequestHandler {
  const limit = Math.floor(megabytes * 1024 * 1024)
  const plain = express.json({ limit })
  const inForm = multer({ storage: multer.memoryStorage(), limits: { fileSize: limit, files: 1, fields: 0 } }).single(DATA_PART)
  return (req, res, next) => {
    const done = (error?: unknown) => {
      req.body ??= {}
      next(error)
    }
    if (req.get(JSON_HEADER) !== 'json') return plain(req, res, done)
    inForm(req, res, (error: unknown) => {
      if (error instanceof MulterError) return next(error.code === 'LIMIT_FILE_SIZE' ? Object.assign(new Error('too large'), { status: 413, type: 'entity.too.large' }) : unreadable())
      if (error) return next(error)
      try {
        req.body = JSON.parse(req.file!.buffer.toString('utf8'))
        req.file = undefined
      } catch {
        return next(unreadable())
      }
      done()
    })
  }
}

/** Takes the marks out of a file that was sent with them. */
export class Undash extends Transform {
  private readonly clean = undashing()
  override _transform(piece: Buffer, _encoding: string, done: (error: null, piece: Uint8Array) => void) {
    done(null, this.clean(piece))
  }
}
