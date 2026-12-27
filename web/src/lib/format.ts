/** Dates, sizes and names, written the way people in the browser's own language expect them. */

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const dayMonth = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const full = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const number = new Intl.NumberFormat()

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
const daysAgo = (date: Date) => Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000)

export const count = (value: number) => number.format(value)
export const plural = (n: number, one: string, many = `${one}s`) => `${number.format(n)} ${n === 1 ? one : many}`

/** Short form for lists: the time today, then the weekday, then the date. */
export function listDate(value: string): string {
  const date = new Date(value)
  const days = daysAgo(date)
  if (days <= 0) return time.format(date)
  if (days === 1) return relative.format(-1, 'day').replace(/^./, (c) => c.toUpperCase())
  if (days < 7) return weekday.format(date)
  return date.getFullYear() === new Date().getFullYear() ? dayMonth.format(date) : dayMonthYear.format(date)
}
export const fullDate = (value: string) => full.format(new Date(value))
export const shortDate = (value: string) => dayMonthYear.format(new Date(value))
export const dateTime = (value: string) => `${dayMonthYear.format(new Date(value))}, ${time.format(new Date(value))}`

export function ago(value: string): string {
  const seconds = (Date.now() - new Date(value).getTime()) / 1000
  if (seconds < 50) return 'just now'
  if (seconds < 3000) return relative.format(-Math.max(1, Math.round(seconds / 60)), 'minute')
  if (seconds < 79_000) return relative.format(-Math.round(seconds / 3600), 'hour')
  const days = daysAgo(new Date(value))
  if (days < 28) return relative.format(-days, 'day')
  return shortDate(value)
}

/** Heading for a run of messages or notices. */
export function dayGroup(value: string): string {
  const days = daysAgo(new Date(value))
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? 'This week' : days < 31 ? 'This month' : 'Earlier'
}

export function size(bytes: number | null): string {
  if (bytes === null) return ''
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1).replace(/\.0$/, '') : Math.round(value)} ${units[unit]}`
}

export const nameOf = (person: { name: string; email: string }) => person.name || person.email || 'Unknown sender'
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name
export const extensionOf = (name: string) => name.match(/\.([^.\\/]+)$/)?.[1]?.toLowerCase() ?? ''
export const baseName = (name: string) => name.replace(/\.[^.]+$/, '')

export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s@.]/gu, ' ').trim().split(/[\s@.]+/).filter(Boolean)
  return (words.length > 1 && !name.includes('@') ? words[0]![0]! + words.at(-1)![0]! : (words[0]?.[0] ?? '?')).toUpperCase()
}

export const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
export const list = (items: string[]) => new Intl.ListFormat(undefined, { type: 'conjunction' }).format(items)
