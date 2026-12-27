import { useEffect, useMemo, useRef, useState } from 'react'
import { escapeHtml } from '@/lib/format'
import { policy, printHtml, SANDBOX, withHead } from '@/lib/frame'
import { useEvent } from '@/lib/hooks'
import { closeMenu } from '@/ui'

const BASE = `<meta name="viewport" content="width=device-width"><style>
html{color-scheme:light;overflow:hidden}
body{margin:0;padding:22px 24px;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#1d1d1f;overflow-wrap:break-word;height:auto!important;min-height:0!important}
img{max-width:100%}pre{white-space:pre-wrap}blockquote{margin:0 0 0 .8ex;border-left:2px solid #c9ccd1;padding-left:1ex;color:#55585e}
.np-quote>summary{cursor:pointer;list-style:none;display:inline-block;padding:0 9px;margin:10px 0;border-radius:5px;background:#ececee;color:#444;font:700 15px/20px sans-serif;letter-spacing:2px}
.np-quote>summary::-webkit-details-marker{display:none}
@media (max-width:480px){body{padding:16px}}
</style>`

/** Links and line breaks for messages that came as plain text, with quoted lines set apart. */
function textPage(text: string): string {
  const link = (line: string) =>
    line.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g).map((piece, i) => (i % 2 ? `<a href="${escapeHtml(piece)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(piece)}</a>` : escapeHtml(piece))).join('')
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => (/^\s*>/.test(line) ? `<span style="color:#6b6e74">${link(line)}</span>` : link(line)))
  return `<div style="white-space:pre-wrap">${lines.join('\n').trimEnd()}</div>`
}

/** Earlier messages quoted at the end are folded away behind a small button. */
function foldQuote(doc: Document) {
  const quote = doc.querySelector('.gmail_quote_container, body > .gmail_quote, .yahoo_quoted, [data-np="quote"], blockquote[type="cite"]')
  if (!quote || quote.closest('details')) return
  // A forwarded message is the content itself, and so is a quote with an answer below it.
  if (/forwarded message|begin forwarded/i.test(quote.textContent?.slice(0, 200) ?? '')) return
  let after = quote.nextSibling
  while (after) {
    if (after.textContent?.trim()) return
    after = after.nextSibling
  }
  if (!quote.previousElementSibling && !quote.previousSibling?.textContent?.trim() && quote.parentElement === doc.body) return
  const details = doc.createElement('details')
  details.className = 'np-quote'
  const summary = doc.createElement('summary')
  summary.textContent = '…'
  summary.title = 'Show the earlier messages'
  quote.replaceWith(details)
  details.append(summary, quote)
}

export function MailFrame({ html, text, remote, title, onKey }: { html: string | null; text: string | null; remote: boolean; title: string; onKey?: (event: KeyboardEvent) => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(120)
  const [ready, setReady] = useState(false)
  const key = useEvent((e: KeyboardEvent) => onKey?.(e))
  const page = useMemo(() => withHead(html ?? textPage(text ?? ''), policy(remote ? 'all' : 'own') + BASE), [html, text, remote])

  useEffect(() => setReady(false), [page])
  const cleanup = useRef<() => void>(() => {})
  useEffect(() => () => cleanup.current(), [])

  const loaded = () => {
    cleanup.current()
    const doc = frame.current?.contentDocument
    if (!doc?.body) return
    foldQuote(doc)
    const fit = () => {
      const width = frame.current?.clientWidth ?? 0
      if (!width) return
      // Newsletters are often wider than a phone. Those are scaled down as a whole, like a picture.
      doc.body.style.zoom = ''
      const wide = Math.max(doc.body.scrollWidth, doc.documentElement.scrollWidth)
      const scale = wide > width + 2 ? Math.max(0.45, width / wide) : 1
      if (scale < 1) doc.body.style.zoom = String(scale)
      doc.documentElement.style.overflowX = scale === 0.45 ? 'auto' : 'hidden'
      setHeight(Math.ceil(Math.max(60, doc.body.getBoundingClientRect().height, doc.body.scrollHeight * (scale < 1 ? scale : 1))))
    }
    fit()
    let frameId = 0
    const later = () => {
      cancelAnimationFrame(frameId)
      frameId = requestAnimationFrame(fit)
    }
    const resized = new ResizeObserver(later)
    resized.observe(frame.current!)
    const grown = new ResizeObserver(later)
    grown.observe(doc.body)
    doc.addEventListener('load', later, true)
    doc.addEventListener('toggle', later, true)
    doc.addEventListener('keydown', key)
    // A click in here never reaches the page around it, where an open menu waits for one.
    doc.addEventListener('pointerdown', closeMenu)
    cleanup.current = () => {
      cancelAnimationFrame(frameId)
      resized.disconnect()
      grown.disconnect()
    }
    setReady(true)
  }

  return <iframe ref={frame} className="paper" title={title} sandbox={SANDBOX} srcDoc={page} onLoad={loaded} style={{ height, opacity: ready ? 1 : 0 }} />
}

/** Prints only the message, from a frame that is thrown away afterwards. */
export function printMessage(message: { subject: string; from: string; to: string; date: string; html: string | null; text: string | null }, remote: boolean) {
  const head = `<div style="border-bottom:1px solid #bbb;padding-bottom:12px;margin-bottom:18px"><h1 style="font-size:20px;margin:0 0 8px">${escapeHtml(message.subject)}</h1>${escapeHtml(message.from)}<br>To: ${escapeHtml(message.to)}<br>${escapeHtml(message.date)}</div>`
  printHtml(withHead(message.html ?? textPage(message.text ?? ''), BASE), (doc) => {
    doc.body.insertAdjacentHTML('afterbegin', head)
    doc.documentElement.style.overflow = 'visible'
  }, remote ? 'all' : 'own')
}
