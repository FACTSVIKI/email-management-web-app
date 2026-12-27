import type { Readable } from 'node:stream'
import type { FileItem, FilePage } from '../../shared/types.ts'

export interface LocalFile {
  path: string
  size: number
  name: string
  mime: string
}

export interface FileQuery {
  folder: string
  q?: string
  type?: 'image' | 'pdf' | 'document' | 'video' | 'audio'
  sort?: 'name' | 'recent' | 'size'
  pageToken?: string
}

/** What the app needs from a place that stores files. Ids here are the store's own, without the space prefix. */
export interface Store {
  usage(): Promise<{ used: number | null; total: number | null; maxFileSize: number }>
  list(query: FileQuery): Promise<FilePage>
  stat(id: string): Promise<FileItem>
  read(id: string): Promise<{ name: string; mime: string; size: number | null; stream: Readable }>
  create(file: LocalFile, parentId: string): Promise<FileItem>
  replace(id: string, file: LocalFile): Promise<FileItem>
  update(id: string, change: { name?: string; parentId?: string }): Promise<FileItem>
  createFolder(name: string, parentId: string): Promise<FileItem>
  trash(id: string): Promise<void>
  thumb(id: string): Promise<{ mime: string; data: Buffer } | null>
  /** Makes the file viewable by anyone who has the link. Only some stores can do this. */
  shareLink?(id: string): Promise<string>
  refresh?(): Promise<void>
}
