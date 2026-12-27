import fs from 'node:fs'

/** The settings the setup page saves. Each line is NAME=value and means what it says: no quotation marks, nothing to escape. */

export function readConfig(file: string): Record<string, string> {
  if (!fs.existsSync(file)) return {}
  const values: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '').split(/\r?\n/)) {
    const [, name, value] = /^\s*([A-Z][A-Z0-9_]*)\s*=(.*)$/.exec(line) ?? []
    if (name) values[name] = value!.trim()
  }
  return values
}

export function writeConfig(file: string, changes: Record<string, string>): void {
  const lines = Object.entries({ ...readConfig(file), ...changes }).map(([name, value]) => `${name}=${value}`)
  // First under another name, so that there is never half a file.
  const fresh = `${file}.new`
  fs.writeFileSync(fresh, ['# The database of this site. Write each value as it is, without quotation marks.', '# After a change here, press Restart in Setup Node.js App.', ...lines, ''].join('\n'), { mode: 0o600 })
  fs.renameSync(fresh, file)
}
