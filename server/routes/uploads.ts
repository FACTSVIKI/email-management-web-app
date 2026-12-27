import { Router } from 'express'
import { badRequest } from '../lib/errors.ts'
import { me, oneFile, receiveFiles } from '../lib/http.ts'
import { settings } from '../lib/settings.ts'
import { deleteUploads, getUpload, maxAttachment, saveUpload, uploadPath } from '../lib/uploads.ts'
import { id, parse, z } from '../lib/validate.ts'
import { getMessage } from '../mail/list.ts'
import { streamAttachment } from '../mail/read.ts'
import { sendLocal } from '../storage/cache.ts'
import { openFile } from '../storage/index.ts'

/** Attachments and pictures for a message that is being written. */
export const uploadRoutes = Router()

uploadRoutes.post('/', receiveFiles('file', { count: 1, megabytes: () => settings().limits.attachmentMb }), async (req, res) => {
  const file = oneFile(req)
  res.status(201).json(await saveUpload(me(req).id, { name: file.originalname, mime: file.mimetype }, { path: file.path }))
})

/** Attaches something that is already stored: a file from Files, or an attachment of another message. */
uploadRoutes.post('/from', async (req, res) => {
  const input = parse(z.union([z.object({ file: z.string().max(300) }), z.object({ messageId: id, part: z.string().max(20) })]), req.body)
  if ('file' in input) {
    const { store, id: fileId } = await openFile(me(req).id, input.file)
    const item = await store.stat(fileId)
    if (item.isFolder) throw badRequest('Folders can’t be attached. Pick the files inside it.')
    if (item.size > maxAttachment()) throw badRequest(`${item.name} is larger than the ${settings().limits.attachmentMb} MB allowed for attachments.`, { tooLarge: true })
    const source = await store.read(fileId)
    return void res.status(201).json(await saveUpload(me(req).id, source, { stream: source.stream }))
  }
  const row = await getMessage(me(req).id, input.messageId)
  res.status(201).json(await streamAttachment(row, input.part, (stream, f) => saveUpload(me(req).id, f, { stream })))
})

uploadRoutes.get('/:id', async (req, res) => {
  const upload = await getUpload(me(req).id, String(req.params.id))
  await sendLocal(res, { ...upload, path: uploadPath(upload.id) }, req.query.download !== '1')
})

uploadRoutes.delete('/:id', async (req, res) => {
  await deleteUploads(me(req).id, [String(req.params.id)])
  res.json({ ok: true })
})
