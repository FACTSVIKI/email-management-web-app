import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { AnimatePresence, motion, PresenceContext, useIsPresent } from 'motion/react'
import { create } from 'zustand'
import { CheckIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import { messageOf } from '@/lib/api'
import { useBack } from '@/lib/back'
import { Button, IconButton, Spinner } from './basics'
import { TextField } from './fields'

const SPRING = { type: 'spring', stiffness: 460, damping: 36 } as const

/**
 * Goes around the content of whatever leaves with an animation. The animation library waits for every moving part in
 * there, even for one that only appears on the way out, such as the mark of a chosen entry, and that one never reports
 * back. The window would stay over the page, unseen, and catch every click.
 */
export function FreeToLeave({ children }: { children: ReactNode }) {
  const presence = useContext(PresenceContext)
  const inner = useMemo(() => presence && { ...presence, register: () => () => {}, onExitComplete: undefined }, [presence])
  return <PresenceContext value={inner}>{children}</PresenceContext>
}

/* ---------- Dialogs ---------- */

/** Open dialogs, the newest last. Everything under the newest one cannot be reached until it closes. */
const layers: HTMLElement[] = []
function settleLayers() {
  const app = document.getElementById('app')
  if (app) app.inert = layers.length > 0
  layers.forEach((layer, i) => (layer.inert = i < layers.length - 1))
}

/** The second half of a double click must not take back what the first half has just opened. */
const TWICE = 400

/** Fading a parent would switch off the blur of the glass inside it, so the veil changes its color instead. */
function Layer({ onClose, children, className, label, fade }: { onClose: () => void; children: ReactNode; className: string; label?: string; fade?: boolean }) {
  const element = useRef<HTMLDivElement>(null)
  const before = useRef(document.activeElement as HTMLElement | null)
  const [opened] = useState(() => performance.now())
  const present = useIsPresent()
  useBack(onClose, present)
  // The page is usable again as soon as the dialog starts to leave, not only once it is out of sight.
  useLayoutEffect(() => {
    if (!present) return
    const layer = element.current!
    layers.push(layer)
    settleLayers()
    const target = layer.querySelector<HTMLElement>('[data-autofocus],[autofocus]') ?? layer.querySelector<HTMLElement>('.modal-body input:not([type=color]),.modal-body textarea,.modal-body select') ?? layer
    target.focus({ preventScroll: true })
    return () => {
      layers.splice(layers.indexOf(layer), 1)
      layer.inert = true
      settleLayers()
      before.current?.focus?.({ preventScroll: true })
    }
  }, [present])
  return (
    <motion.div
      ref={element} className={className} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
      {...(fade ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } } : { initial: { backgroundColor: 'rgba(0,0,0,0)' }, animate: { backgroundColor: 'rgba(0,0,0,0.55)' }, exit: { backgroundColor: 'rgba(0,0,0,0)' } })}
      transition={{ duration: 0.18 }} style={present ? undefined : { pointerEvents: 'none' }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return
        e.stopPropagation()
        onClose()
      }}
      onPointerDown={(e) => e.target === e.currentTarget && performance.now() - opened > TWICE && onClose()}
    >
      {children}
    </motion.div>
  )
}

export function Modal({ open, onClose, title, width = 480, children, footer }: { open: boolean; onClose: () => void; title: string; width?: number; children: ReactNode; footer?: ReactNode }) {
  return createPortal(
    <AnimatePresence>
      {open && (
        <Layer key="layer" onClose={onClose} className="veil" label={title}>
          <motion.div
            className="modal glass glass-high" style={{ '--w': `${width}px` } as never}
            initial={{ opacity: 0, y: 26, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 14, scale: 0.985, transition: { duration: 0.15 } }} transition={SPRING}
          >
            <FreeToLeave>
              <header>
                <h2 className="grow">{title}</h2>
                <IconButton label="Close" onClick={onClose}><XIcon size={20} /></IconButton>
              </header>
              <div className="modal-body">{children}</div>
              {footer && <footer>{footer}</footer>}
            </FreeToLeave>
          </motion.div>
        </Layer>
      )}
    </AnimatePresence>,
    document.body,
  )
}

/** A dialog that takes the whole window, for looking at and editing files. */
export function FullScreen({ open, onClose, label, children, className = '' }: { open: boolean; onClose: () => void; label: string; children: ReactNode; className?: string }) {
  return createPortal(<AnimatePresence>{open && <Layer key="full" fade onClose={onClose} className={`full ${className}`} label={label}><FreeToLeave>{children}</FreeToLeave></Layer>}</AnimatePresence>, document.body)
}

/* ---------- Questions ---------- */

interface Question {
  title: string
  body?: ReactNode
  action: string
  danger?: boolean
  /** Asks for a line of text instead of a yes. */
  input?: { label: string; value?: string; placeholder?: string; hint?: string; select?: 'name' }
  run?: (value: string) => Promise<unknown>
  answer: (value: string | null) => void
}
const useQuestions = create<{ current: Question | null; key: number }>(() => ({ current: null, key: 0 }))
const put = (question: Omit<Question, 'answer'>) =>
  new Promise<string | null>((answer) => useQuestions.setState((s) => ({ current: { ...question, answer }, key: s.key + 1 })))

/** Asks before something that matters. With `run`, the dialog stays until the work is done and shows what went wrong. */
export const confirmAction = async (question: Omit<Question, 'answer' | 'input'>) => (await put(question)) !== null
export const askFor = (question: Omit<Question, 'answer' | 'danger'> & { input: NonNullable<Question['input']> }) => put(question)

export function QuestionHost() {
  const { current, key } = useQuestions()
  const close = (value: string | null) => {
    current?.answer(value)
    useQuestions.setState({ current: null })
  }
  return (
    <Modal open={current !== null} onClose={() => close(null)} title={current?.title ?? ''} width={440}>
      {current && <Ask key={key} question={current} close={close} />}
    </Modal>
  )
}

function Ask({ question, close }: { question: Question; close: (value: string | null) => void }) {
  const [value, setValue] = useState(question.input?.value ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const box = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const input = box.current?.querySelector('input')
    if (!input || !question.input?.value) return
    // Renaming a file usually keeps its ending, so only the name is selected.
    const dot = question.input.select === 'name' ? question.input.value.lastIndexOf('.') : -1
    input.setSelectionRange(0, dot > 0 ? dot : question.input.value.length)
  }, [question])
  const go = async () => {
    if (question.input && !value.trim()) return setError('Enter a name.')
    if (!question.run) return close(value.trim())
    setBusy(true)
    setError('')
    try {
      await question.run(value.trim())
      close(value.trim())
    } catch (e) {
      setError(messageOf(e))
      setBusy(false)
    }
  }
  return (
    <form ref={box} className="form" onSubmit={(e) => { e.preventDefault(); void go() }}>
      {question.body && <div className="dim prose">{question.body}</div>}
      {question.input && <TextField label={question.input.label} value={value} onChange={(v) => { setValue(v); setError('') }} placeholder={question.input.placeholder} hint={question.input.hint} error={error} data-autofocus />}
      {!question.input && error && <div className="form-error" role="alert"><WarningCircleIcon size={18} weight="fill" /><span>{error}</span></div>}
      <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
        <Button kind="quiet" onClick={() => close(null)} data-autofocus={question.danger && !question.input ? '' : undefined}>Cancel</Button>
        <Button type="submit" kind={question.danger ? 'danger' : 'main'} busy={busy}>{question.action}</Button>
      </div>
    </form>
  )
}

/* ---------- Menus ---------- */

export type MenuEntry =
  | { label: string; icon?: ReactNode; onSelect?: () => void; to?: string; href?: string; danger?: boolean; disabled?: boolean; checked?: boolean; hint?: string }
  | { title: string }
  | 'line'
  | null
  | false
  | undefined
  | ''
type Anchor = Element | { x: number; y: number }
interface OpenMenu {
  anchor: Anchor
  entries?: MenuEntry[]
  render?: (close: () => void) => ReactNode
  align: 'start' | 'end'
  label: string
}
const useMenu = create<{ menu: OpenMenu | null }>(() => ({ menu: null }))
let menuOpened = 0
export const closeMenu = () => useMenu.setState({ menu: null })
/** Opens a menu next to a button, or at the pointer. Pressing the same button again closes it. */
export function openMenu(anchor: Anchor, content: MenuEntry[] | ((close: () => void) => ReactNode), options: { align?: 'start' | 'end'; label?: string } = {}) {
  if (useMenu.getState().menu?.anchor === anchor) return performance.now() - menuOpened > TWICE ? closeMenu() : undefined
  menuOpened = performance.now()
  useMenu.setState({ menu: { anchor, ...(typeof content === 'function' ? { render: content } : { entries: content }), align: options.align ?? 'start', label: options.label ?? 'Menu' } })
}

export function MenuHost() {
  const { menu } = useMenu()
  return createPortal(<AnimatePresence>{menu && <MenuBox key={menu.label + String((menu.anchor as { x?: number }).x)} menu={menu} />}</AnimatePresence>, document.body)
}

function MenuBox({ menu }: { menu: OpenMenu }) {
  const box = useRef<HTMLDivElement>(null)
  const present = useIsPresent()
  useBack(closeMenu, present)
  const [place, setPlace] = useState<{ left: number; top: number | 'auto'; bottom: number | 'auto'; up: boolean } | null>(null)

  const put = useCallback(() => {
    if (!box.current) return
    const { offsetWidth: w, offsetHeight: h } = box.current
    const a = menu.anchor instanceof Element ? menu.anchor.getBoundingClientRect() : new DOMRect(menu.anchor.x, menu.anchor.y, 0, 0)
    const left = Math.min(Math.max(10, menu.align === 'end' ? a.right - w : a.left), innerWidth - w - 10)
    const up = a.bottom + 6 + h > innerHeight - 10 && a.top - 6 - h > 10
    // One that opens upward hangs on its lower edge, so that it never covers its button while its content loads.
    setPlace(up ? { left, top: 'auto', bottom: innerHeight - a.top + 6, up } : { left, top: Math.max(10, Math.min(a.bottom + 6, innerHeight - h - 10)), bottom: 'auto', up })
  }, [menu])

  useLayoutEffect(() => {
    put()
    // Some menus load what they show, and must still fit the window afterwards.
    const watch = new ResizeObserver(put)
    watch.observe(box.current!)
    // Opened with the keyboard, the first entry is chosen at once. With the pointer, nothing is until it moves over something.
    const byKeyboard = menu.anchor instanceof Element && menu.anchor.matches(':focus-visible')
    ;(box.current!.querySelector<HTMLElement>(byKeyboard ? '[role^=menuitem]:not(:disabled),input,button' : 'input:not([type=color])') ?? box.current!).focus({ preventScroll: true })
    return () => watch.disconnect()
  }, [menu, put])

  useEffect(() => {
    // While it fades out, keys and clicks already belong to what comes next.
    if (!present) return
    const outside = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return
      // The button that opened the menu closes it itself, in its own click.
      if (menu.anchor instanceof Element && menu.anchor.contains(e.target as Node)) return
      closeMenu()
    }
    const opened = performance.now()
    const moved = (e: Event) => {
      if (box.current?.contains(e.target as Node)) return
      // A list may still be coming to rest when its button is pressed: the menu follows. Scrolling on closes it.
      if (performance.now() - opened < 250) put()
      else closeMenu()
    }
    // Escape is for the menu alone, wherever the cursor is; what lies below stays open.
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      closeMenu()
    }
    document.addEventListener('keydown', escape, true)
    document.addEventListener('pointerdown', outside, true)
    addEventListener('resize', closeMenu)
    document.addEventListener('scroll', moved, true)
    return () => {
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('pointerdown', outside, true)
      removeEventListener('resize', closeMenu)
      document.removeEventListener('scroll', moved, true)
      if (menu.anchor instanceof HTMLElement && (!document.activeElement || document.activeElement === document.body || box.current?.contains(document.activeElement))) menu.anchor.focus({ preventScroll: true })
    }
  }, [menu, put, present])

  const keys = (e: KeyboardEvent) => {
    if (menu.render) return
    if (e.key === 'Tab') return closeMenu()
    const items = [...box.current!.querySelectorAll<HTMLElement>('[role^=menuitem]:not(:disabled)')]
    const now = items.indexOf(document.activeElement as HTMLElement)
    const next = { ArrowDown: now + 1, ArrowUp: Math.max(now, 0) - 1, Home: 0, End: items.length - 1 }[e.key]
    if (next !== undefined) {
      e.preventDefault()
      items[(next + items.length) % items.length]?.focus()
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      const wanted = [...items.slice(now + 1), ...items.slice(0, now + 1)].find((i) => i.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase()))
      wanted?.focus()
    }
  }

  return (
    <motion.div
      ref={box} className="menu glass glass-high" role={menu.render ? 'dialog' : 'menu'} aria-label={menu.label} tabIndex={-1} inert={!present}
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, bottom: place?.bottom ?? 'auto', transformOrigin: place?.up ? 'bottom' : 'top' }}
      initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
      onKeyDown={keys} onContextMenu={(e) => e.preventDefault()}
    >
      {menu.render
        ? <FreeToLeave>{menu.render(closeMenu)}</FreeToLeave>
        : menu.entries!.map((entry, i) => {
            if (!entry) return null
            if (entry === 'line') return <hr key={i} />
            if ('title' in entry) return <div key={i} className="menu-title">{entry.title}</div>
            const inside = (
              <>
                {entry.icon}
                <span className="grow cut">{entry.label}</span>
                {entry.hint && <span className="faint small">{entry.hint}</span>}
                {entry.checked && <CheckIcon size={16} weight="bold" />}
              </>
            )
            const shared = { className: 'menu-item', 'data-danger': entry.danger, onPointerMove: (e: { currentTarget: HTMLElement }) => e.currentTarget.focus({ preventScroll: true }) }
            const pick = () => {
              closeMenu()
              // Whatever opens next can hand the focus back to the button, not to a menu that is gone.
              if (menu.anchor instanceof HTMLElement) menu.anchor.focus({ preventScroll: true })
              entry.onSelect?.()
            }
            if (entry.to) return <Link key={i} {...shared} role="menuitem" to={entry.to} onClick={pick}>{inside}</Link>
            if (entry.href) return <a key={i} {...shared} role="menuitem" href={entry.href} target="_blank" rel="noreferrer" onClick={pick}>{inside}</a>
            return <button key={i} {...shared} type="button" role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={entry.checked} disabled={entry.disabled} onClick={pick}>{inside}</button>
          })}
    </motion.div>
  )
}

/* ---------- Notes at the bottom ---------- */

interface Toast {
  id: number
  text: string
  tone?: 'good' | 'bad'
  busy?: boolean
  action?: { label: string; run: () => void }
}
const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }))
let lastToast = 0
export const dismissToast = (id: number) => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }))

export function toast(text: string, options: Omit<Toast, 'id' | 'text'> & { duration?: number } = {}): number {
  const { duration = options.tone === 'bad' ? 8000 : options.action ? 7000 : 4200, ...rest } = options
  const id = ++lastToast
  useToasts.setState((s) => ({ items: [...s.items.filter((t) => t.text !== text), { id, text, ...rest }].slice(-3) }))
  if (duration !== Infinity) setTimeout(() => dismissToast(id), duration)
  return id
}
export const toastError = (error: unknown) => {
  if ((error as Error | null)?.name !== 'AbortError') toast(messageOf(error), { tone: 'bad' })
}

export function ToastHost() {
  const { items } = useToasts()
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence mode="popLayout">
        {items.map((t) => (
          <motion.div key={t.id} layout className="toast glass glass-high" initial={{ opacity: 0, y: 22, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }} transition={SPRING}>
            {t.tone === 'bad' && <WarningCircleIcon size={20} weight="fill" color="var(--bad)" />}
            {t.tone === 'good' && <CheckIcon size={18} weight="bold" color="var(--good)" />}
            {t.busy && <Spinner size={18} />}
            <span>{t.text}</span>
            {t.action && <Button size="s" onClick={() => { dismissToast(t.id); t.action!.run() }}>{t.action.label}</Button>}
            {!t.action && t.tone === 'bad' && <IconButton label="Close" size="s" onClick={() => dismissToast(t.id)}><XIcon size={16} /></IconButton>}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>,
    document.body,
  )
}

/* ---------- Tooltips ---------- */

/** One tooltip for the whole page: anything with `data-tip` gets it on hover and keyboard focus. */
export function TipHost() {
  const [tip, setTip] = useState<{ text: string; keys?: string; x: number; y: number; below: boolean } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let timer = 0
    let owner: Element | null = null
    // A button that was just pressed needs no explanation until the pointer has left it.
    let pressed: Element | null = null
    const hide = () => {
      clearTimeout(timer)
      owner = null
      setTip(null)
    }
    const show = (target: Element, delay: number) => {
      if (target === owner) return
      hide()
      owner = target
      timer = window.setTimeout(() => {
        if (!target.isConnected || useMenu.getState().menu?.anchor === target) return
        const r = target.getBoundingClientRect()
        // Near the top there is usually another button above.
        const below = r.top < 130
        setTip({ text: target.getAttribute('data-tip')!, keys: target.getAttribute('data-keys') ?? undefined, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below })
      }, delay)
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const target = (e.target as Element).closest?.('[data-tip]')
      if (target === pressed) return
      pressed = null
      if (target) show(target, 420)
      else if (owner) hide()
    }
    const press = (e: PointerEvent) => {
      hide()
      pressed = (e.target as Element).closest?.('[data-tip]') ?? null
    }
    const focus = (e: FocusEvent) => {
      const target = (e.target as Element).closest?.('[data-tip]')
      if (target?.matches(':focus-visible')) show(target, 250)
    }
    document.addEventListener('pointerover', over)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', hide)
    document.addEventListener('pointerdown', press, true)
    document.addEventListener('keydown', hide, true)
    document.addEventListener('scroll', hide, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerover', over)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('pointerdown', press, true)
      document.removeEventListener('keydown', hide, true)
      document.removeEventListener('scroll', hide, true)
    }
  }, [])
  useLayoutEffect(() => {
    if (!tip || !box.current) return
    const { offsetWidth: w, offsetHeight: h } = box.current
    box.current.style.left = `${Math.min(Math.max(8, tip.x - w / 2), innerWidth - w - 8)}px`
    box.current.style.top = `${tip.below ? tip.y : tip.y - h}px`
  }, [tip])
  return createPortal(tip && <div ref={box} className="tip" role="tooltip">{tip.text}{tip.keys && <kbd>{tip.keys}</kbd>}</div>, document.body)
}

export const Hosts = () => (
  <>
    <QuestionHost />
    <MenuHost />
    <ToastHost />
    <TipHost />
  </>
)
