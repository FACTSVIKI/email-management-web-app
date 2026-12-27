import { Router } from 'express'
import { pipeline } from 'node:stream/promises'
import { conflict } from '../lib/errors.ts'
import { fileHeaders, mimeFor, safeName } from '../lib/files.ts'
import { me, oneFile, receiveFiles } from '../lib/http.ts'
import { settings } from '../lib/settings.ts'
import { parse, z } from '../lib/validate.ts'
import { recentFile, sendLocal } from '../storage/cache.ts'
import { bare, copyFile, listSpaces, openFile, openSpace, outward, outwardPage, toTemporaryFile } from '../storage/index.ts'

export const fileRoutes = Router()
const space = z.string({ error: 'Choose where to look.' }).max(30)
const folder = z.string().max(300).default('root')
const ref = z.string({ error: 'Choose a file.' }).min(3, 'Choose a file.').max(400)
const fileMb = () => settings().limits.fileMb

fileRoutes.get('/spaces', async (req, res) => {
  res.json(await listSpaces(me(req).id))
})

fileRoutes.get('/', async (req, res) => {
  const query = parse(
    z.object({ space, folder, q: z.string().trim().max(200).optional(), type: z.enum(['image', 'pdf', 'document', 'video', 'audio']).optional(), sort: z.enum(['name', 'recent', 'size']).optional(), pageToken: z.string().max(2000).optional(), refresh: z.string().optional() }),
    req.query,
  )
  const store = await openSpace(me(req).id, query.space)
  if (query.refresh) await store.refresh?.()
  res.json(outwardPage(query.space, await store.list({ ...query, folder: bare(query.folder), q: query.q || undefined })))
})

fileRoutes.get('/stat', async (req, res) => {
  const { store, id, spaceId } = await openFile(me(req).id, parse(z.object({ id: ref }), req.query).id)
  res.json(outward(spaceId, await store.stat(id)))
})

fileRoutes.post('/upload', receiveFiles('file', { count: 1, megabytes: fileMb }), async (req, res) => {
  const input = parse(z.object({ space, folder }), req.body)
  const file = oneFile(req)
  const store = await openSpace(me(req).id, input.space)
  const name = safeName(file.originalname)
  res.status(201).json(outward(input.space, await store.create({ path: file.path, size: file.size, name, mime: mimeFor(name, file.mimetype) }, bare(input.folder))))
})

fileRoutes.post('/folder', async (req, res) => {
  const input = parse(z.object({ space, folder, name: z.string({ error: 'Name the folder.' }).trim().min(1, 'Name the folder.').max(200) }), req.body)
  res.status(201).json(outward(input.space, await (await openSpace(me(req).id, input.space)).createFolder(safeName(input.name, 'New folder'), bare(input.folder))))
})

fileRoutes.patch('/', async (req, res) => {
  const input = parse(z.object({ id: ref, name: z.string().trim().min(1, 'Enter a name.').max(200).optional(), folder: z.string().max(300).optional() }), req.body)
  const { store, id, spaceId } = await openFile(me(req).id, input.id)
  res.json(outward(spaceId, await store.update(id, { name: input.name && safeName(input.name), parentId: input.folder && bare(input.folder) })))
})

fileRoutes.post('/trash', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(ref).min(1).max(100) }), req.body)
  for (const item of ids) {
    const { store, id } = await openFile(me(req).id, item)
    await store.trash(id)
  }
  res.json({ ok: true })
})

fileRoutes.post('/copy', async (req, res) => {
  const input = parse(z.object({ id: ref, space, folder, name: z.string().trim().max(200).optional() }), req.body)
  res.status(201).json(await copyFile(me(req).id, input.id, input.space, bare(input.folder), input.name || undefined))
})

fileRoutes.post('/share-link', async (req, res) => {
  const { store, id } = await openFile(me(req).id, parse(z.object({ id: ref }), req.body).id)
  if (!store.shareLink) throw conflict('Files kept in a mailbox can’t be shared as a link. Attach the file instead, or copy it to Google Drive.')
  res.json({ url: await store.shareLink(id) })
})

fileRoutes.get('/content', async (req, res) => {
  const query = parse(z.object({ id: ref, download: z.string().optional() }), req.query)
  const { store, id } = await openFile(me(req).id, query.id)
  if (query.download) {
    const file = await store.read(id)
    res.set(fileHeaders(file.name, file.mime, false))
    if (file.size !== null) res.set('Content-Length', String(file.size))
    return void (await pipeline(file.stream, res).catch(() => {}))
  }
  const item = await store.stat(id)
  await sendLocal(res, await recentFile(`file:${query.id}:${item.modifiedAt}`, async () => toTemporaryFile(await store.read(id))), true)
})

/** Saves an edited file over the old version. */
fileRoutes.put('/content', receiveFiles('file', { count: 1, megabytes: fileMb }), async (req, res) => {
  const { store, id, spaceId } = await openFile(me(req).id, parse(z.object({ id: ref }), req.query).id)
  const file = oneFile(req)
  const current = await store.stat(id)
  if (current.isGoogleDoc) throw conflict('Google Docs, Sheets and Slides are edited in Google’s own editor.')
  res.json(outward(spaceId, await store.replace(id, { path: file.path, size: file.size, name: current.name, mime: mimeFor(current.name, file.mimetype) })))
})

fileRoutes.get('/thumb', async (req, res) => {
  const { store, id } = await openFile(me(req).id, parse(z.object({ id: ref }), req.query).id)
  const thumb = await store.thumb(id)
  if (!thumb) return void res.status(404).end()
  res.set({ 'Content-Type': thumb.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' }).send(thumb.data)
})
