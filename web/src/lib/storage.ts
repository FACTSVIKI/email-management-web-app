import { useQuery } from '@tanstack/react-query'
import type { FileItem, StorageSpace } from '@shared/types'
import { api, withParams } from './api'
import { queries } from './query'

export const useSpaces = () => useQuery({ queryKey: ['files', 'spaces'], queryFn: () => api.get<StorageSpace[]>('/files/spaces'), staleTime: 120_000 })
export const reloadFiles = () => queries.invalidateQueries({ queryKey: ['files'] })

const NAMES = { gmail: 'Gmail storage', yahoo: 'Yahoo storage', yandex: 'Yandex storage', custom: 'Mailbox storage' } as const
export const spaceName = (space: Pick<StorageSpace, 'kind' | 'provider'>) => (space.kind === 'drive' ? 'Google Drive' : NAMES[space.provider])
/** Where people keep their files unless they say otherwise: Drive, then a Gmail mailbox, then any other one that works. */
export const usualSpace = (spaces: StorageSpace[] | undefined) => {
  const working = spaces?.filter((s) => !s.problem) ?? []
  return working.find((s) => s.kind === 'drive') ?? working.find((s) => s.provider === 'gmail') ?? working[0] ?? spaces?.[0]
}
export const spaceOf = (fileId: string) => fileId.slice(0, fileId.indexOf('~'))
export const rootOf = (space: string) => `${space}~root`

/** The date in the address makes the browser fetch a file again after it was changed. */
export const contentUrl = (file: Pick<FileItem, 'id' | 'modifiedAt'>) => withParams('/api/files/content', { id: file.id, v: Date.parse(file.modifiedAt) || undefined })
export const downloadUrl = (file: Pick<FileItem, 'id'>) => withParams('/api/files/content', { id: file.id, download: 1 })
export const thumbUrl = (file: Pick<FileItem, 'id' | 'modifiedAt'>) => withParams('/api/files/thumb', { id: file.id, v: Date.parse(file.modifiedAt) || undefined })
