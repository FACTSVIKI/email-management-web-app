import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { useLocation } from 'react-router'
import { ArrowsInSimpleIcon, ArrowsOutSimpleIcon, CaretDownIcon, DotsThreeVerticalIcon, FloppyDiskIcon, FolderOpenIcon, LayoutIcon, PaperclipIcon, PaperPlaneTiltIcon, SignatureIcon, TrashIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import { findPlaceholders } from '@shared/placeholders'
import type { Account, Address, Draft, Template, Upload } from '@shared/types'
import { api, ApiError, formOf, isAbort, messageOf, sendForm } from '@/lib/api'
import { useBack } from '@/lib/back'
import { closeCompose, useCompose, write, type ComposeSeed } from '@/lib/compose'
import { pickFiles, shrinkPicture } from '@/lib/files'
import { escapeHtml, list, size } from '@/lib/format'
import { useEvent, useLeaveWarning, usePhone, useUnsavedWork } from '@/lib/hooks'
import { KIND_ICONS, kindOf } from '@/lib/kinds'
import { placeOf, reloadSummary, useSummary } from '@/lib/mail'
import { sendSoon } from '@/lib/outbox'
import { queries } from '@/lib/query'
import { beforeSignOut, useMe } from '@/lib/session'
import { useSite } from '@/lib/site'
import { spaceOf } from '@/lib/storage'
import { reloadTemplates } from '@/lib/templates'
import { askFor, Bones, Button, confirmAction, Dot, Empty, FormProblem, FreeToLeave, IconButton, LinkButton, openMenu, Tick, toast, toastError } from '@/ui'
import { EditorTools, HtmlEditor, NO_MARKS, type Editor } from '@/parts/HtmlEditor'
import { pickStored } from '@/parts/PlacePicker'
import { fillTemplate, knownValues, pickTemplate, TemplatePicker } from '@/parts/TemplatePicker'
import { PeopleField } from './PeopleField'

const EASE = [0.2, 0.8, 0.2, 1] as const
const LOOK = {
  hidden: { opacity: 0, y: 48, scale: 0.96 },
  shown: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.32, ease: EASE } },
  gone: (sent: boolean) => (sent ? { opacity: 0, scale: 0.5, y: -60, transition: { duration: 0.24, ease: 'easeIn' as const } } : { opacity: 0, y: 36, scale: 0.97, transition: { duration: 0.18 } }),
}

/** Drafts on their way to the server, also those of windows that are closed by now. */
const saving = new Set<Promise<unknown>>()
addEventListener('beforeunload', (e) => saving.size && e.preventDefault())

export default function Compose() {
  const { seed, waiting, key } = useCompose()
  const phone = usePhone()
  const [large, setLarge] = useState(false)
  // Where the window covers the page, Back is meant for the window.
  const open = seed !== null || waiting
  useBack(() => (phone ? closeCompose() : setLarge(false)), open && (phone || large))
  const [flight, setFlight] = useState<{ id: number; color: string; x: number; y: number } | null>(null)
  return (
    <>
      <AnimatePresence custom={flight !== null}>
        {open && (
          <motion.section key={key} className="compose glass glass-high" data-large={large} role="dialog" aria-label="Write a message" variants={LOOK} initial="hidden" animate="shown" exit="gone">
            <FreeToLeave>
              {seed ? (
                <Writer seed={seed} large={large} setLarge={setLarge} fly={(color, box) => setFlight({ id: Date.now(), color, x: box.left + box.width / 2, y: box.top + box.height / 2 })} />
              ) : (
                <>
                  <div className="compose-head"><strong className="grow">Opening…</strong><IconButton label="Close" onClick={closeCompose}><XIcon size={19} /></IconButton></div>
                  <div style={{ padding: 20 }}><Bones rows={6} height={26} /></div>
                </>
              )}
            </FreeToLeave>
          </motion.section>
        )}
      </AnimatePresence>
      {flight && <Flight key={flight.id} {...flight} done={() => setFlight(null)} />}
      <TemplatePicker />
    </>
  )
}

/** The message, folded into an envelope, on its way out. */
function Flight({ color, x, y, done }: { color: string; x: number; y: number; done: () => void }) {
  return (
    <motion.svg
      className="flight" viewBox="0 -110 300 300" width={300} height={300} style={{ left: x - 150, top: y - 150 }} aria-hidden
      initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: [0, 1, 1, 1], scale: [0.7, 1, 1, 0.55], x: [0, 0, 0, innerWidth * 0.28], y: [0, 0, 0, -y - 320], rotate: [0, 0, -5, 16] }}
      transition={{ duration: 1.15, times: [0, 0.16, 0.5, 1], ease: ['easeOut', 'easeInOut', 'easeIn'] }} onAnimationComplete={done}
    >
      <defs>
        <pattern id="airmail" width="42" height="42" patternUnits="userSpaceOnUse" patternTransform="skewX(-35)">
          <rect width="14" height="42" fill={color} />
          <rect x="21" width="14" height="42" fill="#1d1d1f" />
        </pattern>
      </defs>
      <rect width="300" height="186" rx="5" fill="#fff" />
      <path fillRule="evenodd" d="M0 0h300v186H0ZM9 9v168h282V9Z" fill="url(#airmail)" />
      <motion.path d="M0 0H300L156 100Q150 104 144 100Z" fill="#d9dade" style={{ transformOrigin: '150px 0px', transformBox: 'view-box' }} initial={{ scaleY: -1 }} animate={{ scaleY: 1 }} transition={{ duration: 0.3, delay: 0.16, ease: EASE }} />
      <motion.circle cx="150" cy="98" r="15" fill={color} style={{ transformOrigin: '150px 98px', transformBox: 'view-box' }} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.42, type: 'spring', stiffness: 600, damping: 22 }} />
    </motion.svg>
  )
}

interface Item { key: string; name: string; size: number; mime: string; upload?: Upload; progress: number; error?: string; cancel?: () => void }
let itemKey = 0
const fromUpload = (u: Upload): Item => ({ key: `f${itemKey++}`, name: u.name, size: u.size, mime: u.mime, upload: u, progress: 1 })

function signatureOf(account: Account): string {
  const { verified } = account
  const badge = account.badgeInSignature && verified
    ? `<div style="margin-top:8px"><a href="${location.origin}/verified/${encodeURIComponent(verified.code)}" style="color:#1d1d1f;text-decoration:none;font-size:13px"><span style="display:inline-block;width:17px;height:17px;line-height:17px;border-radius:50%;background:#2b9bff;color:#ffffff;text-align:center;font-size:11px;font-weight:bold">&#10003;</span>&nbsp;Verified address${verified.name ? `, ${escapeHtml(verified.name)}` : ''}</a></div>`
    : ''
  return account.signature || badge ? `<div data-np="signature"><br>${account.signature}${badge}</div>` : ''
}

/** What a reader would see, to compare two texts by. */
const visible = (body: HTMLElement) => `${body.textContent?.replace(/\s+/g, ' ').trim()}|${body.querySelectorAll('img,hr,table,svg,video,audio').length}`

function Writer({ seed, large, setLarge, fly }: { seed: ComposeSeed; large: boolean; setLarge: (large: boolean) => void; fly: (color: string, box: DOMRect) => void }) {
  const me = useMe()
  const phone = usePhone()
  const limit = useSite((s) => s.limits.attachmentMb)
  const summary = useSummary().data
  const accounts = summary?.accounts ?? []
  const place = placeOf(useLocation().pathname.match(/^\/mail\/(f\d+)/)?.[1], summary)
  const [accountId, setAccountId] = useState(() => (accounts.find((a) => a.id === seed.accountId) ?? place?.account ?? accounts.find((a) => a.isDefault) ?? accounts[0])?.id ?? null)
  const account = accounts.find((a) => a.id === accountId)
  const [to, setTo] = useState<Address[]>(seed.to ?? [])
  const [cc, setCc] = useState<Address[]>(seed.cc ?? [])
  const [bcc, setBcc] = useState<Address[]>(seed.bcc ?? [])
  const [more, setMore] = useState({ cc: Boolean(seed.cc?.length), bcc: Boolean(seed.bcc?.length) })
  const [subject, setSubject] = useState(seed.subject ?? '')
  const [items, setItems] = useState<Item[]>(() => (seed.attachments ?? []).map(fromUpload))
  const [marks, setMarks] = useState(NO_MARKS)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [status, setStatus] = useState<'' | 'saving' | 'saved' | 'failed'>('')
  const [start] = useState(() => (seed.complete ? (seed.html ?? '') : `<div><br></div>${account ? signatureOf(account) : ''}${seed.html ?? ''}`))
  const editor = useRef<Editor>(null)
  const box = useRef<HTMLDivElement>(null)
  const rests = useRef({ to: '', cc: '', bcc: '' })

  /* ---------- Saving as a draft ---------- */
  const draft = useRef(seed.draftId ?? null)
  const dirty = useRef(false)
  const finished = useRef(false)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const timer = useRef(0)
  const payload = () => ({ accountId, to, cc, bcc, subject, html: editor.current?.html() ?? start, attachments: items.flatMap((i) => (i.upload ? [i.upload.id] : [])), reply: seed.reply ?? null })
  /** Nothing in it but the signature. Whatever someone wrote into their signature counts as written. */
  const blank = () => {
    const doc = editor.current?.doc()
    if (!doc || to.length || cc.length || bcc.length || subject.trim() || items.length || editor.current!.isPage()) return false
    const signature = new DOMParser().parseFromString(account ? signatureOf(account) : '', 'text/html').body
    return ['|0', visible(signature)].includes(visible(doc.body))
  }
  const save = useEvent((): Promise<unknown> => {
    clearTimeout(timer.current)
    if (!dirty.current || finished.current) return chain.current
    dirty.current = false
    // An empty message leaves no draft behind.
    const body = blank() ? null : payload()
    setStatus(body ? 'saving' : '')
    const work = chain.current.catch(() => {}).then(async () => {
      const create = () => api.post<Draft>('/mail/drafts', body)
      const missing = (e: ApiError) => (e.status !== 404 ? Promise.reject(e) : body ? create() : null)
      const saved = draft.current ? await (body ? api.put<Draft>(`/mail/drafts/${draft.current}`, body) : api.delete(`/mail/drafts/${draft.current}`).then(() => null)).catch(missing) : body && (await create())
      draft.current = saved?.id ?? null
      setStatus(saved ? 'saved' : '')
      void queries.invalidateQueries({ queryKey: ['mail', 'drafts'] })
      void reloadSummary()
    })
    chain.current = work
    saving.add(work)
    work.catch(() => {
      dirty.current = true
      setStatus('failed')
    }).finally(() => saving.delete(work))
    return work
  })
  const touch = useEvent(() => {
    if (finished.current) return
    dirty.current = true
    setProblem('')
    setStatus('')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void save().catch(() => {}), 1600)
  })
  const first = useRef(!seed.unsaved)
  useEffect(() => {
    if (first.current) first.current = false
    else touch()
  }, [accountId, to, cc, bcc, subject, items, touch])
  useLeaveWarning(status === 'failed')
  useUnsavedWork(() => !finished.current && !blank())
  useEffect(() => {
    const work = () => save()
    beforeSignOut.add(work)
    return () => void beforeSignOut.delete(work)
  }, [save])

  /** Runs once the window is closing, whether by its button, a key or another message taking its place. */
  const present = useIsPresent()
  const gone = useRef(false)
  const leave = useEvent(async () => {
    gone.current = true
    clearTimeout(timer.current)
    items.forEach((i) => !i.upload && i.cancel?.())
    // While the message is being sent, that takes care of the rest.
    if (finished.current || busy) return
    if (!draft.current && !dirty.current && status !== 'saving') return
    const again = reopen()
    try {
      await save()
      if (draft.current) toast('Saved in Drafts.', { action: { label: 'Discard', run: () => void discard(draft.current).catch(toastError) } })
    } catch (error) {
      toast(`This message could not be saved. ${messageOf(error)}`, { tone: 'bad', duration: Infinity, action: { label: 'Open it again', run: again } })
    }
  })
  /** Remembers everything as it is now, for the case that the window is gone when it is needed. */
  const reopen = () => {
    const content = { ...payload(), attachments: items.flatMap((i) => (i.upload ? [i.upload] : [])), draftId: draft.current ?? undefined, complete: true, unsaved: true }
    return () => write(content)
  }
  useEffect(() => {
    if (!present) void leave()
  }, [present, leave])
  const discard = async (id: number | null) => {
    if (id) await api.delete(`/mail/drafts/${id}`)
    void queries.invalidateQueries({ queryKey: ['mail', 'drafts'] })
    void reloadSummary()
  }
  const bin = async () => {
    if (!blank() && (dirty.current || draft.current) && !(await confirmAction({ title: 'Discard this message?', body: 'It is deleted for good, with its attachments.', action: 'Discard', danger: true }))) return
    finished.current = true
    closeCompose()
    await chain.current.catch(() => {})
    void discard(draft.current).catch(toastError)
  }

  /* ---------- Attachments ---------- */
  const change = (key: string, values: Partial<Item>) => setItems((all) => all.map((i) => (i.key === key ? { ...i, ...values } : i)))
  const attach = (files: File[]) => {
    for (const file of files) {
      const item: Item = { key: `f${itemKey++}`, name: file.name || 'file', size: file.size, mime: file.type, progress: 0 }
      if (file.size > limit * 1024 * 1024) {
        setItems((all) => [...all, { ...item, error: `Larger than ${limit} MB` }])
        continue
      }
      const sending = sendForm<Upload>('POST', '/uploads', formOf({ file }), (progress) => change(item.key, { progress }))
      setItems((all) => [...all, { ...item, cancel: sending.cancel }])
      sending.done.then((upload) => change(item.key, { upload, size: upload.size, progress: 1 }), (error) => !isAbort(error) && change(item.key, { error: messageOf(error) }))
    }
  }
  const attachStored = async () => {
    const files = await pickStored({ title: 'Attach from Files' })
    for (const file of files ?? []) {
      const item: Item = { key: `f${itemKey++}`, name: file.name, size: file.size, mime: file.mime, progress: 0.3 }
      setItems((all) => [...all, item])
      try {
        const upload = await api.post<Upload>('/uploads/from', { file: file.id })
        change(item.key, { upload, name: upload.name, size: upload.size, progress: 1 })
      } catch (error) {
        const onDrive = spaceOf(file.id).startsWith('d')
        if (!(error instanceof ApiError && error.extra.tooLarge && onDrive)) {
          change(item.key, { error: messageOf(error) })
          continue
        }
        setItems((all) => all.filter((i) => i.key !== item.key))
        const agreed = await confirmAction({ title: 'Send a link instead?', body: `${file.name} is larger than the ${limit} MB an email can carry. With a Google Drive link, anyone who has the link can open the file.`, action: 'Add link' })
        if (agreed) await api.post<{ url: string }>('/files/share-link', { id: file.id }).then(({ url }) => editor.current?.insert(`<a href="${escapeHtml(url)}">${escapeHtml(file.name)}</a>&nbsp;`)).catch(toastError)
      }
    }
  }
  const total = items.reduce((sum, i) => sum + (i.error ? 0 : i.size), 0)
  const dragging = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDropping(true)
  }

  /* ---------- Text ---------- */
  const useAccount = (next: Account) => {
    setAccountId(next.id)
    const doc = editor.current?.doc()
    const old = doc?.querySelector('[data-np="signature"]')
    if (!doc || (!old && seed.complete) || editor.current?.isPage()) return
    placeSignature(doc, signatureOf(next))
  }
  const placeSignature = (doc: Document, html: string) => {
    doc.querySelector('[data-np="signature"]')?.remove()
    if (!html) return
    const quote = doc.querySelector('[data-np="quote"]')
    if (quote) quote.insertAdjacentHTML('beforebegin', html)
    else doc.body.insertAdjacentHTML('beforeend', html)
  }
  const ownText = () => {
    const copy = editor.current?.doc()?.body.cloneNode(true) as HTMLElement | undefined
    copy?.querySelectorAll('[data-np]').forEach((el) => el.remove())
    return { text: copy?.textContent?.trim() ?? '', any: Boolean(copy?.textContent?.trim() || copy?.querySelector('img')) }
  }
  const template = async (given?: Template) => {
    const known = knownValues({ name: account?.displayName || me.name, email: account?.email ?? me.email }, to[0])
    const filled = await (given ? fillTemplate(given, known) : pickTemplate(known))
    if (!filled) return
    if (ownText().any && !(await confirmAction({ title: 'Replace what you’ve written?', body: 'The template takes the place of the text. Recipients, subject and attachments stay.', action: 'Use template' }))) return
    const quote = editor.current?.doc()?.querySelector('[data-np="quote"]')?.outerHTML ?? ''
    const html = quote ? (/<\/body>/i.test(filled.html) ? filled.html.replace(/<\/body>/i, () => `<div style="padding:16px 20px;background:#ffffff">${quote}</div></body>`) : filled.html + quote) : filled.html
    editor.current?.load(html)
    if (!subject.trim()) setSubject(filled.subject)
  }
  useEffect(() => {
    if (seed.template) void template(seed.template)
  }, [])
  const saveTemplate = () =>
    askFor({
      title: 'Save as a template', action: 'Save', input: { label: 'Name', value: subject || undefined, placeholder: 'Project update' },
      run: async (name) => {
        await api.post<Template>('/templates', { name, subject, source: 'html', html: await withOwnPictures(editor.current!.html()) })
        void reloadTemplates()
        toast('Saved to your templates.', { tone: 'good' })
      },
    })

  /* ---------- Sending ---------- */
  const send = async () => {
    if (busy) return
    const typed = Object.values(rests.current).find(Boolean)
    if (typed) return setProblem(`“${typed}” is not a full email address.`)
    if (!account) return setProblem('Choose which mailbox to send from.')
    if (!to.length && !cc.length && !bcc.length) return setProblem('Add at least one recipient.')
    if (items.some((i) => i.error)) return setProblem('One file could not be attached. Remove it or add it again.')
    if (items.some((i) => !i.upload)) return setProblem('A file is still being uploaded. Send again when it’s done.')
    if (total > limit * 1024 * 1024) return setProblem(`The files are ${size(total)} together, but an email can carry ${limit} MB. Remove some, or send them from Files as a link.`)
    const { text } = ownText()
    const blanks = findPlaceholders(subject, editor.current!.doc()!.body.textContent ?? '')
    const doubts = [
      !subject.trim() && 'It has no subject.',
      blanks.length > 0 && `${blanks.length === 1 ? 'A blank is' : 'Some blanks are'} not filled in: ${list(blanks.map((b) => b.label.toLowerCase()))}.`,
      !items.length && seed.reply?.kind !== 'forward' && /\b(attached|attachment|enclosed|i attach|we attach)\b/i.test(text) && 'The text mentions an attachment, but no file is attached.',
    ].filter(Boolean) as string[]
    if (doubts.length && !(await confirmAction({ title: 'Send it like this?', body: doubts.map((d) => <p key={d}>{d}</p>), action: 'Send' }))) return
    setBusy(true)
    const written = payload()
    const again = reopen()
    try {
      dirty.current = true
      await save()
    } catch (error) {
      setBusy(false)
      if (gone.current) toast(`This message was not sent. ${messageOf(error)}`, { tone: 'bad', duration: Infinity, action: { label: 'Open it again', run: again } })
      else setProblem(messageOf(error))
      return
    }
    finished.current = true
    // What was there when Send was pressed is what goes out, even if the window was closed while it was being saved.
    sendSoon(written, draft.current!)
    if (gone.current) return
    fly(account.color, box.current!.closest('.compose')!.getBoundingClientRect())
    closeCompose()
  }
  const keys = useEvent((e: { key: string; ctrlKey: boolean; metaKey: boolean; defaultPrevented: boolean; preventDefault: () => void }) => {
    if (e.defaultPrevented) return
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      void send()
    } else if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      void save().catch(() => {})
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeCompose()
    }
  })

  const title = seed.reply?.kind === 'reply' ? 'Reply' : seed.reply?.kind === 'forward' ? 'Forward' : seed.draftId ? 'Draft' : 'New message'
  if (summary && !accounts.length)
    return (
      <>
        <div className="compose-head"><strong className="grow">{title}</strong><IconButton label="Close" onClick={closeCompose}><XIcon size={19} /></IconButton></div>
        <Empty icon={<PaperPlaneTiltIcon size={36} />} title="Connect a mailbox first" action={<LinkButton kind="main" to="/settings/mailboxes?add=1" onClick={closeCompose}>Add a mailbox</LinkButton>}>Mail is sent from one of your own addresses.</Empty>
      </>
    )
  const recipients = Boolean(to.length || seed.reply?.kind === 'reply')
  return (
    <div
      ref={box} className="col" style={{ height: '100%', '--c': account?.color ?? '#fff' } as CSSProperties} onKeyDown={keys}
      onDragEnter={dragging} onDragOver={dragging} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); attach([...e.dataTransfer.files]) } setDropping(false) }}
    >
      <div className="airmail" />
      <div className="compose-head">
        <strong className="grow cut">{title}</strong>
        {!phone && <IconButton label={large ? 'Smaller' : 'Larger'} onClick={() => setLarge(!large)}>{large ? <ArrowsInSimpleIcon size={19} /> : <ArrowsOutSimpleIcon size={19} />}</IconButton>}
        <IconButton label="Save and close" keys="Esc" onClick={closeCompose}><XIcon size={19} /></IconButton>
      </div>
      <div className="compose-line">
        <span className="faint">From</span>
        <button
          type="button" className="row" style={{ height: 42, gap: 7, flex: 1 }} aria-haspopup="menu" disabled={accounts.length < 2}
          onClick={(e) => openMenu(e.currentTarget, accounts.map((a) => ({ label: a.email, icon: <Dot color={a.color} />, checked: a.id === accountId, onSelect: () => useAccount(a) })), { label: 'Send from' })}
        >
          <span className="cut">{account ? <>{account.displayName || me.name} <span className="faint">{account.email}</span></> : 'Choose a mailbox'}</span>
          {account?.verified && <Tick size={17} />}
          {accounts.length > 1 && <CaretDownIcon size={14} />}
        </button>
      </div>
      <PeopleField label="To" value={to} onChange={setTo} onRest={(t) => { rests.current.to = t }} autoFocus={!recipients}>
        {!(more.cc && more.bcc) && (
          <span className="row" style={{ height: 42, gap: 10 }}>
            {!more.cc && <button type="button" className="faint" onClick={() => setMore({ ...more, cc: true })}>Cc</button>}
            {!more.bcc && <button type="button" className="faint" onClick={() => setMore({ ...more, bcc: true })}>Bcc</button>}
          </span>
        )}
      </PeopleField>
      {more.cc && <PeopleField label="Cc" value={cc} onChange={setCc} onRest={(t) => { rests.current.cc = t }} autoFocus={!cc.length} />}
      {more.bcc && <PeopleField label="Bcc" value={bcc} onChange={setBcc} onRest={(t) => { rests.current.bcc = t }} autoFocus={!bcc.length} />}
      <div className="compose-line" style={{ borderBottom: 0 }}>
        <span className="faint">Subject</span>
        <input className="bare" aria-label="Subject" value={subject} maxLength={900} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <EditorTools editor={editor} marks={marks} short={phone} />
      <div className="compose-paper" data-drop={dropping} data-say="Drop files to attach them">
        <HtmlEditor
          ref={editor}
          start={start} label="Message" pictures="upload" onChange={touch} onMarks={setMarks} onKey={keys} onDragFiles={() => setDropping(true)} onOtherFiles={attach} autoFocus={recipients}
        />
      </div>
      {items.length > 0 && (
        <div className="compose-files">
          {items.map((i) => {
            const Mark = KIND_ICONS[kindOf(i)]
            return (
              <span key={i.key} className="file-chip" data-tip={i.error}>
                {i.error ? <WarningCircleIcon size={17} weight="fill" color="var(--bad)" /> : <Mark size={18} />}
                <span className="cut">{i.name}</span>
                <span className="faint" style={{ flexShrink: 0 }}>{i.error ? 'Not attached' : size(i.size)}</span>
                <IconButton label={`Remove ${i.name}`} size="s" onClick={() => { i.cancel?.(); setItems((all) => all.filter((x) => x.key !== i.key)) }}><XIcon size={14} /></IconButton>
                {!i.upload && !i.error && <i style={{ width: `${Math.max(6, i.progress * 100)}%` }} />}
              </span>
            )
          })}
          {[...new Set(items.map((i) => i.error).filter(Boolean))].map((error) => <span key={error} className="small" style={{ color: 'var(--bad)', alignSelf: 'center' }}>{error}</span>)}
          {total > limit * 1024 * 1024 && <span className="small" style={{ color: 'var(--bad)', alignSelf: 'center' }}>{size(total)} is more than the {limit} MB an email can carry.</span>}
        </div>
      )}
      {problem && <div style={{ padding: '10px 12px 0' }}><FormProblem>{problem}</FormProblem></div>}
      <div className="compose-foot">
        <Button kind="main" icon={<PaperPlaneTiltIcon size={18} weight="fill" />} busy={busy} onClick={() => void send()} data-tip="Send" data-keys="Ctrl Enter">Send</Button>
        <IconButton label="Attach files" onClick={() => void pickFiles({ multiple: true }).then(attach)}><PaperclipIcon size={20} /></IconButton>
        <IconButton label="Attach from Files" onClick={() => void attachStored()}><FolderOpenIcon size={20} /></IconButton>
        <IconButton label="Use a template" onClick={() => void template()}><LayoutIcon size={20} /></IconButton>
        <span className="grow" />
        <span className="faint small cut" role="status">{status === 'saved' ? 'Saved' : status === 'saving' ? 'Saving…' : status === 'failed' ? 'Not saved yet' : ''}</span>
        <IconButton
          label="More" aria-haspopup="menu"
          onClick={(e) => {
            const doc = editor.current?.doc()
            const has = Boolean(doc?.querySelector('[data-np="signature"]'))
            openMenu(e.currentTarget, [
              { label: 'Save as a template', icon: <FloppyDiskIcon size={18} />, onSelect: () => void saveTemplate() },
              account !== undefined && (has || Boolean(account.signature) || account.verified !== null) && { label: has ? 'Remove signature' : 'Add signature', icon: <SignatureIcon size={18} />, disabled: !has && !signatureOf(account), onSelect: () => { placeSignature(doc!, has ? '' : signatureOf(account)); touch() } },
            ], { align: 'end', label: 'More' })
          }}
        >
          <DotsThreeVerticalIcon size={20} weight="bold" />
        </IconButton>
        <IconButton label="Discard" disabled={busy} onClick={() => void bin()}><TrashIcon size={20} /></IconButton>
      </div>
    </div>
  )
}

/** Pictures that only live as long as the message are put inside the template itself. */
async function withOwnPictures(html: string): Promise<string> {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('[data-np="quote"]').forEach((el) => el.remove())
  for (const image of doc.querySelectorAll<HTMLImageElement>('img[src^="/api/"]')) {
    const response = await fetch(image.getAttribute('src')!)
    if (response.ok) image.setAttribute('src', await shrinkPicture(await response.blob()))
  }
  return /<html|<body/i.test(html) ? `<!DOCTYPE html>\n${doc.documentElement.outerHTML}` : doc.body.innerHTML
}
