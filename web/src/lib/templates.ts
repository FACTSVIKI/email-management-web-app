import { useQuery } from '@tanstack/react-query'
import type { Template, TemplateSummary } from '@shared/types'
import { api } from './api'
import { queries } from './query'

export const useTemplates = () => useQuery({ queryKey: ['templates', 'list'], queryFn: () => api.get<TemplateSummary[]>('/templates'), staleTime: 60_000 })
/** The date is part of the key, so an edited template is fetched again. */
export const templateQuery = (t: Pick<TemplateSummary, 'id' | 'updatedAt'>, from = '/templates') => ({ queryKey: ['templates', 'one', t.id, t.updatedAt], queryFn: () => api.get<Template>(`${from}/${t.id}`), staleTime: Infinity })
/** Lists only: a single template is kept under the time of its last change, so an old copy is never asked for again. */
export const reloadTemplates = () => queries.invalidateQueries({ queryKey: ['templates'], predicate: ({ queryKey }) => queryKey[1] !== 'one' })

/** Whose templates are being worked on: one's own, the ready-made ones, or those of a person an administrator helps. */
export interface TemplateScope {
  /** Where a template is read from, and where it is saved. */
  load: string
  save: string
  /** The page the editor belongs to. Templates open at `<home>/<id>`. */
  home: string
  kind: 'mine' | 'library' | 'person'
}
export const MINE: TemplateScope = { load: '/templates', save: '/templates', home: '/templates', kind: 'mine' }
export const LIBRARY: TemplateScope = { load: '/templates', save: '/admin/templates', home: '/admin/templates', kind: 'library' }

/** What an import or a copy brought along. It waits here for the editor, because it can be too large for the address. */
export const incoming: { current: { name: string; html: string } | null } = { current: null }
