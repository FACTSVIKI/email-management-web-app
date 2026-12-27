/**
 * How the pages talk to the server.
 *
 * Hosting companies put a firewall in front of websites that takes ordinary mail for an attack: it refuses PUT, PATCH
 * and DELETE, HTML inside JSON, searches with words from SQL, file names with quotes and long texts. So every change is
 * a POST that carries a form, and what a person typed or picked travels as a file in it, which firewalls leave alone.
 * The server also takes plain JSON and the usual methods.
 */

/** The method a POST stands for. */
export const METHOD_HEADER = 'X-Nightpost-Method'
/** Says that the form holds nothing but JSON. */
export const JSON_HEADER = 'X-Nightpost-Body'
/** The part of a form with everything that is not a file. */
export const DATA_PART = 'data'

/** What the data part of an upload holds: the other fields, and what the files are called, in the order they follow. */
export interface FormInfo {
  fields: Record<string, string>
  files: { name: string; type: string; dashed: boolean }[]
}

/* ---------- Words in an address ---------- */

// Quotes, tags and even plain English such as "select all from" get a request refused when they stand in its address.
// One harmless word stays as it is; everything else is written as hex digits.
const encoder = new TextEncoder()
export const isPlain = (text: string) => /^[\w.@~:-]*$/.test(text) && !text.includes('--')
export const toHex = (text: string) => Array.from(encoder.encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('')
export const fromHex = (digits: string) => new TextDecoder().decode(Uint8Array.from(digits.match(/../g) ?? [], (pair) => parseInt(pair, 16)))

/* ---------- Lines that start with a dash ---------- */

// A line that starts with two dashes looks like the end of a form, and many firewalls then refuse all of it. Mail,
// certificates and notes are full of such lines. So a file that has one gets "- " in front of every line that starts
// with a dash. Signed mail has always done the same (RFC 4880, 7.1).
const NEWLINE = 10
const DASH = 45
const SPACE = 32

/** Where in these bytes a line starts with a dash. `fresh` says whether they begin a new line. */
export function dashLines(bytes: Uint8Array, fresh: boolean): number[] {
  const found = fresh && bytes[0] === DASH ? [0] : []
  for (let at = bytes.indexOf(NEWLINE); at >= 0; at = bytes.indexOf(NEWLINE, at + 1)) if (bytes[at + 1] === DASH) found.push(at + 1)
  return found
}

const PIECE = 4 * 1024 * 1024

/** The same file, safe to send, or null when it is safe as it is. */
export async function dashed(file: Blob): Promise<Blob | null> {
  // One byte more than needed, to see what follows a dash at the very end.
  const read = async (at: number) => new Uint8Array(await file.slice(at, at + PIECE + 1).arrayBuffer())
  let risky = false
  for (let at = 0, fresh = true; at < file.size && !risky; at += PIECE) {
    const bytes = await read(at)
    risky = dashLines(bytes, fresh).some((line) => bytes[line + 1] === DASH)
    fresh = bytes[PIECE - 1] === NEWLINE
  }
  if (!risky) return null
  const out: BlobPart[] = []
  for (let at = 0, fresh = true; at < file.size; at += PIECE) {
    const bytes = (await read(at)).subarray(0, PIECE)
    const lines = dashLines(bytes, fresh)
    const next = new Uint8Array(bytes.length + lines.length * 2)
    let from = 0
    lines.forEach((line, i) => {
      next.set(bytes.subarray(from, line), from + i * 2)
      next.set([DASH, SPACE], line + i * 2)
      from = line
    })
    next.set(bytes.subarray(from), from + lines.length * 2)
    out.push(next)
    fresh = bytes.at(-1) === NEWLINE
  }
  return new Blob(out)
}

/** Takes the marks out again, piece by piece as a file arrives. */
export function undashing(): (bytes: Uint8Array) => Uint8Array {
  let fresh = true
  let half = false
  return (bytes) => {
    const out = new Uint8Array(bytes.length)
    let from = 0
    let size = 0
    const keep = (to: number) => {
      out.set(bytes.subarray(from, to), size)
      size += to - from
    }
    // The dash was the last byte of the piece before, so its space comes first in this one.
    if (half && bytes.length) from = 1
    const lines = dashLines(bytes, fresh)
    if (bytes.length) half = false
    for (const line of lines) {
      // Marks come in pairs with the line's own dash behind them, so nothing before `from` can be a mark.
      if (line < from) continue
      keep(line)
      half = line + 1 >= bytes.length
      from = Math.min(line + 2, bytes.length)
    }
    keep(bytes.length)
    if (bytes.length) fresh = bytes.at(-1) === NEWLINE
    return out.subarray(0, size)
  }
}
