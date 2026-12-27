import { useEffect, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import type { PrivateSettings, PublicSettings, SiteSettings } from '@shared/settings'
import type { Paged } from '@shared/types'
import { fromAddress, intoAddress } from './address'
import { api } from './api'
import { useDebounced } from './hooks'
import { queries } from './query'
import { useSite } from './site'

/** Everything on admin pages is asked for again. Something that was just deleted is left out, because its page may still be closing. */
export const reloadAdmin = (gone?: string | number) => queries.invalidateQueries({ queryKey: ['admin'], predicate: ({ queryKey }) => gone === undefined || String(queryKey[2]) !== String(gone) })

/** What this page is called in the menu, where an administrator can rename it. */
export const useLabel = (key: string) => useSite((s) => s.nav.admin.find((i) => i.key === key)?.label ?? '')

export interface AllSettings { site: SiteSettings; private: PrivateSettings; public: PublicSettings }
const settingsKey = ['admin', 'settings']
export const useSettings = () => useQuery({ queryKey: settingsKey, queryFn: () => api.get<AllSettings>('/admin/settings'), staleTime: 60_000 })
/** Every way of saving settings answers with all of them. The page around it changes along. */
export function putSettings(next: AllSettings): AllSettings {
  queries.setQueryData(settingsKey, next)
  useSite.setState(next.public)
  return next
}
export const saveSettings = async (changes: Partial<SiteSettings>) => putSettings(await api.put<AllSettings>('/admin/settings', changes))

/** A long list from the server. Search, filters and page number live in the address, so Back returns to the same place. */
export function useList<T>(path: string, filters: readonly string[] = []) {
  const [params, setParams] = useSearchParams()
  const q = fromAddress(params.get('q'))
  const [typed, setTyped] = useState(q)
  const settled = useDebounced(typed.trim())
  const page = Math.max(1, Number(params.get('page')) || 1)
  const values: Record<string, string> = Object.fromEntries(filters.map((name) => [name, params.get(name) ?? '']))
  const set = (changes: Record<string, string | number>) =>
    setParams((before) => {
      const next = new URLSearchParams(before)
      next.delete('page')
      for (const [name, value] of Object.entries(changes)) if (value) next.set(name, String(value)); else next.delete(name)
      return next
    }, { replace: true })
  useEffect(() => {
    if (settled !== q) set({ q: intoAddress(settled) })
  }, [settled])
  const query = useQuery({ queryKey: ['admin', 'list', path, { q, page, ...values }], queryFn: ({ signal }) => api.get<Paged<T>>(path, { q, page, ...values }, signal), placeholderData: keepPreviousData })
  // Deleting the last row of the last page leaves nothing there; the page before it has more.
  const pages = query.data?.pages ?? 1
  useEffect(() => {
    if (!query.isPlaceholderData && page > pages) set({ page: pages === 1 ? '' : pages })
  }, [page, pages, query.isPlaceholderData])
  return { ...query, q, typed, setTyped, page, values, set, narrowed: Boolean(q) || Object.values(values).some(Boolean), clear: () => { setTyped(''); set(Object.fromEntries(['q', ...filters].map((name) => [name, '']))) } }
}
export type List<T> = ReturnType<typeof useList<T>>
