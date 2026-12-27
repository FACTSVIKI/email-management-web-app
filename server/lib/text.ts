/** Shortens a text. Never leaves half an emoji at the end: MySQL refuses JSON with one, and it can't go into a header. */
export function cut(text: string, most: number): string {
  if (text.length <= most) return text.toWellFormed()
  const half = /[\ud800-\udbff]/.test(text[most - 1]!)
  return text.slice(0, half ? most - 1 : most).toWellFormed()
}
