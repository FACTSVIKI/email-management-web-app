/** Reads and writes tables stored as text, keeping the separator and line endings of the original. */
export interface Csv { rows: string[][]; separator: string; newline: '\n' | '\r\n'; bom: boolean }

function separatorOf(text: string): string {
  // Counted outside quotes in the first lines, so commas inside a text don't decide.
  const sample = text.slice(0, 5000).replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/).slice(0, 10)
  const score = (s: string) => {
    const counts = sample.filter(Boolean).map((line) => line.split(s).length - 1)
    return Math.min(...counts) * 100 + counts.reduce((a, b) => a + b, 0)
  }
  return [',', ';', '\t', '|'].map((s) => [s, score(s)] as const).sort((a, b) => b[1] - a[1])[0]![0]
}

export function parseCsv(source: string, tabs = false): Csv {
  const bom = source.startsWith('\ufeff')
  const text = bom ? source.slice(1) : source
  const separator = tabs ? '\t' : separatorOf(text)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (c === '"' && !cell) quoted = true
    else if (c === separator) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return { rows, separator, newline: text.includes('\r\n') ? '\r\n' : '\n', bom }
}

export function writeCsv({ rows, separator, newline, bom }: Csv): string {
  const quote = (value: string) => (value.includes(separator) || /["\r\n]/.test(value) || /^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)
  return (bom ? '\ufeff' : '') + rows.map((r) => r.map(quote).join(separator) + newline).join('')
}
