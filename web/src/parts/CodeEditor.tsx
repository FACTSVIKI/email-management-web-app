import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { xml } from '@codemirror/lang-xml'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags as t } from '@lezer/highlight'
import { basicSetup, EditorView } from 'codemirror'
import { extensionOf } from '@/lib/format'
import { useEvent } from '@/lib/hooks'

const LANGUAGES: Record<string, () => Extension> = {
  html: () => html(), htm: () => html(), vue: () => html(), svelte: () => html(), xml: () => xml(), svg: () => xml(), css: () => css(), scss: () => css(), less: () => css(), json: () => json(), md: () => markdown(), markdown: () => markdown(),
  js: () => javascript({ jsx: true }), mjs: () => javascript(), cjs: () => javascript(), jsx: () => javascript({ jsx: true }), ts: () => javascript({ typescript: true }), tsx: () => javascript({ typescript: true, jsx: true }),
}
const PROSE = ['txt', 'md', 'markdown', 'log', 'ics', 'vcf', 'srt', '']
export const isProse = (name: string) => PROSE.includes(extensionOf(name))

const look = EditorView.theme({
  '&': { height: '100%', color: '#ececef', backgroundColor: 'transparent', fontSize: '14.5px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.62', overflow: 'auto' },
  '.cm-content': { padding: '16px 0 40vh', caretColor: '#fff' },
  '.cm-line': { padding: '0 22px 0 10px' },
  '.cm-cursor': { borderLeftColor: '#fff', borderLeftWidth: '2px' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#7d808a', border: 'none', paddingLeft: '10px' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'rgb(255 255 255 / 0.05)' },
  '.cm-activeLineGutter': { color: '#ececef' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'rgb(124 92 255 / 0.42) !important' },
  '.cm-selectionMatch': { backgroundColor: 'rgb(255 178 36 / 0.22)' },
  '.cm-matchingBracket, .cm-nonmatchingBracket': { backgroundColor: 'rgb(255 255 255 / 0.16) !important', color: 'inherit !important' },
  '.cm-panels': { backgroundColor: '#16161a', color: '#ececef', borderColor: 'rgb(255 255 255 / 0.12) !important', fontFamily: 'var(--font)' },
  '.cm-textfield': { backgroundColor: 'rgb(255 255 255 / 0.08)', border: '1px solid rgb(255 255 255 / 0.16)', borderRadius: '7px', color: 'inherit', padding: '5px 9px', fontSize: '14px' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'rgb(255 255 255 / 0.12)', border: 'none', borderRadius: '7px', color: 'inherit', padding: '6px 11px', fontSize: '14px' },
  '.cm-searchMatch': { backgroundColor: 'rgb(255 178 36 / 0.32)' },
  '.cm-searchMatch-selected': { backgroundColor: 'rgb(255 93 77 / 0.6)' },
  '.cm-tooltip': { backgroundColor: '#1d1d22', border: '1px solid rgb(255 255 255 / 0.14)', borderRadius: '9px', overflow: 'hidden' },
  '.cm-tooltip-autocomplete ul li': { padding: '4px 10px !important' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'rgb(255 255 255 / 0.16) !important', color: '#fff' },
  '.cm-foldPlaceholder': { backgroundColor: 'rgb(255 255 255 / 0.12)', border: 'none', color: 'inherit', padding: '0 6px' },
}, { dark: true })
const colors = syntaxHighlighting(HighlightStyle.define([
  { tag: [t.tagName, t.keyword, t.operatorKeyword, t.controlKeyword], color: '#ff8b7e' },
  { tag: [t.attributeName, t.propertyName, t.className, t.typeName], color: '#ffcf6b' },
  { tag: [t.string, t.attributeValue, t.special(t.string), t.regexp], color: '#5fd9bf' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: '#b7a5ff' },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], color: '#8fc7ff' },
  { tag: [t.comment, t.meta, t.documentMeta, t.processingInstruction], color: '#92959f', fontStyle: 'italic' },
  { tag: [t.angleBracket, t.bracket, t.separator, t.punctuation], color: '#a9acb6' },
  { tag: t.heading, color: '#ffffff', fontWeight: '700' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: '#8fc7ff', textDecoration: 'underline' },
  { tag: t.invalid, color: '#ff8b7e', textDecoration: 'underline wavy' },
]))
const readable = EditorView.theme({
  '.cm-scroller': { fontFamily: 'var(--font)', fontSize: '16.5px', lineHeight: '1.65' },
  '.cm-content': { maxWidth: '760px', margin: '0 auto', paddingTop: '38px' },
  '.cm-line': { padding: '0 24px' },
  '.cm-gutters': { display: 'none' },
  '.cm-activeLine': { backgroundColor: 'transparent' },
})

export interface CodeHandle { text(): string; load(text: string): void; insert(text: string): void; focus(): void }

/** Edits text as it is: code with colors and line numbers, notes and letters as plain running text. */
export function CodeEditor({ ref, start, name, label, onChange, autoFocus }: { ref: Ref<CodeHandle>; start: string; name: string; label: string; onChange: () => void; autoFocus?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const changed = useEvent(onChange)
  useEffect(() => {
    const prose = isProse(name)
    const language = LANGUAGES[extensionOf(name)]?.()
    const editor = new EditorView({
      parent: box.current!, doc: start,
      extensions: [
        // The first theme that names a property wins.
        ...(prose ? [readable, EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' })] : []), look, colors, basicSetup, EditorView.lineWrapping, ...(language ? [language] : []),
        EditorView.contentAttributes.of({ 'aria-label': label }), EditorView.updateListener.of((u) => u.docChanged && changed()),
      ],
    })
    view.current = editor
    if (autoFocus) editor.focus()
    return () => editor.destroy()
  }, [])
  useImperativeHandle(ref, () => ({
    text: () => view.current?.state.doc.toString() ?? start,
    load: (text) => view.current?.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: text } }),
    insert: (text) => {
      const v = view.current
      if (!v) return
      v.dispatch(v.state.replaceSelection(text))
      v.focus()
    },
    focus: () => view.current?.focus(),
  }))
  return <div ref={box} className="code" />
}
