import { EMAIL } from '@shared/email'

export const isEmail = (value: string) => EMAIL.test(value.trim())

/** A comma inside quotation marks belongs to the name. One mark without its partner means nothing. */
function pieces(text: string): string[] {
  const paired = (text.match(/"/g)?.length ?? 0) % 2 === 0
  const out = ['']
  let quoted = false
  for (const c of text) {
    if (c === '"' && paired) quoted = !quoted
    if (!quoted && /[,;\n\t]/.test(c)) out.push('')
    else out[out.length - 1] += c
  }
  return out
}

/** Reads "Name <a@b.c>, d@e.f" the way people paste it. */
export function parsePeople(text: string): { people: { name: string; email: string }[]; rest: string } {
  const people: { name: string; email: string }[] = []
  const rest: string[] = []
  for (const piece of pieces(text)) {
    const part = piece.trim()
    if (!part) continue
    const full = part.match(/^"?([^"<]*?)"?\s*<([^>]+)>$/)
    const email = (full ? full[2]! : part).trim().replace(/^mailto:/i, '')
    if (isEmail(email)) people.push({ name: full?.[1]?.trim() ?? '', email: email.toLowerCase() })
    else if (/\s/.test(part) && part.split(/\s+/).every(isEmail)) people.push(...part.split(/\s+/).map((email) => ({ name: '', email: email.toLowerCase() })))
    else rest.push(part)
  }
  return { people, rest: rest.join(', ') }
}
