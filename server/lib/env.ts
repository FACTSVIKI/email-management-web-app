/** Settings from the environment, in the forms people write them. */
export const str = (key: string, fallback = '') => (process.env[key] ?? '').trim() || fallback
export const int = (key: string, fallback: number) => {
  const n = Number(str(key))
  return Number.isInteger(n) && n > 0 ? n : fallback
}
export const bool = (key: string, fallback = false) => {
  const v = str(key).toLowerCase()
  return v ? ['1', 'true', 'yes', 'on'].includes(v) : fallback
}
