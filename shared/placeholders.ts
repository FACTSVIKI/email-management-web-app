/** Blanks such as {{name}} that are filled in when a template is used. */

const BLANK = /\{\{\s*([\p{L}\p{N}][\p{L}\p{N}_ .-]{0,60}?)\s*\}\}/gu
const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const keyOf = (name: string) => name.trim().toLowerCase().replace(/[\s.-]+/g, '_')

export interface Placeholder { key: string; label: string }

export function findPlaceholders(...sources: string[]): Placeholder[] {
  const found = new Map<string, Placeholder>()
  for (const source of sources)
    for (const [, name] of source.matchAll(BLANK)) {
      const key = keyOf(name!)
      if (!found.has(key)) found.set(key, { key, label: key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) })
    }
  return [...found.values()]
}

/** Puts the values in. A blank without a value stays visible, so nobody sends one by accident unseen. */
export function fillPlaceholders(source: string, values: Record<string, string>, options: { html: boolean }): string {
  return source.replace(BLANK, (whole, name: string) => {
    const value = values[keyOf(name)]
    if (!value) return whole
    return options.html ? escapeHtml(value).replace(/\n/g, '<br>') : value
  })
}

/** Rewrites the blanks other services use (Mailchimp, Brevo, SendGrid, Campaign Monitor and others) as {{name}}. */
export function normalizePlaceholders(source: string): string {
  return source
    .replace(/\*\|(?:HTML:)?LIST_ADDRESS(?:_HTML)?\|\*/g, '{{address}}')
    // Conditions and Mailchimp's own machinery mean nothing here.
    .replace(/\*\|(?:IF|IFNOT|ELSE|ELSEIF|END|INTERESTED|HTML|MC|FEED|RSS\w*)(?::[^|]*)?\|\*|\*\|MC_\w+\|\*/g, '')
    .replace(/\*\|(?:(?:LIST|USER):)?([A-Z][A-Z0-9_]{0,40})(?::[^|]*)?\|\*/g, (_all, name: string) => `{{${mailchimp[name] ?? name.toLowerCase()}}}`)
    .replace(/\{\{\s*(?:contact|params|user|subscriber|recipient)\.([A-Za-z]\w{0,40})(?:\s*\|[^}]*)?\s*\}\}/g, (_all, name: string) => `{{${snake(name)}}}`)
    .replace(/%%([A-Za-z]\w{0,40})%%/g, (_all, name: string) => `{{${snake(name)}}}`)
    .replace(/\[(?:firstname|first name),?[^\]]*\]/gi, '{{first_name}}')
}
const mailchimp: Record<string, string> = { FNAME: 'first_name', LNAME: 'last_name', EMAIL: 'email', NAME: 'company', LIST_COMPANY: 'company', CURRENT_YEAR: 'year', UNSUB: 'unsubscribe_link', ARCHIVE: 'browser_link' }
const snake = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/^firstname$/, 'first_name').replace(/^lastname$/, 'last_name')
