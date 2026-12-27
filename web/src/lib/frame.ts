/**
 * Mail, templates and the message editor live in frames of their own, so their styles stay inside.
 * No script can run in them: the sandbox forbids it, and so does the policy written into the page.
 * WebKit does not deliver events to a frame without script permission, not even to this app's own
 * listeners, so there only the policy does the blocking.
 */
const webkit = navigator.vendor.startsWith('Apple')
export const SANDBOX = `allow-same-origin allow-popups allow-popups-to-escape-sandbox${webkit ? ' allow-scripts' : ''}`

export const policy = (pictures: 'all' | 'own') =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: ${location.origin}${pictures === 'all' ? ' https: http:' : ''}; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'">`

export const isFullPage = (html: string) => /<html[\s>]|<body[\s>]|<!doctype/i.test(html)

/** Whether a page has no look of its own, such as one saved by an old program. */
export function isPlain(html: string): boolean {
  const { head, body } = new DOMParser().parseFromString(html, 'text/html')
  return !body.attributes.length && !head.querySelector('style,link') && !body.querySelector('style,link,center,[bgcolor],[background]') && !body.firstElementChild?.matches('table,div[style],div[class]')
}
/** Such a page would run from one edge of the screen to the other, so it gets a column. This is for the eye only and never saved. */
export const COLUMN = 'body{margin:0;padding:48px max(24px,calc(50vw - 380px))}'

/**
 * Puts something at the very start of a page, from where the browser moves it into the head by itself.
 * Looking for the page's own <head> would not do: a message can hide one in a comment, and the policy
 * would disappear into it.
 */
export function withHead(html: string, head: string): string {
  if (isFullPage(html)) return head + html.replace(/^\s*<!doctype[^>]*>\s*/i, '')
  return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
}

/** Prints a page by itself, which is also how browsers save one as a PDF. */
export function printHtml(html: string, change?: (doc: Document) => void, pictures: 'all' | 'own' = 'all') {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', `${SANDBOX} allow-modals`)
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
  frame.srcdoc = withHead(html, policy(pictures))
  frame.onload = () => {
    change?.(frame.contentDocument!)
    frame.contentWindow!.onafterprint = () => frame.remove()
    frame.contentWindow!.focus()
    frame.contentWindow!.print()
    setTimeout(() => frame.remove(), 120_000)
  }
  document.body.append(frame)
}
