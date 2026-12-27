import { useEffect, useState } from 'react'
import { ArrowCounterClockwiseIcon, EyeIcon, EyeSlashIcon, ImageIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'
import { defaultSettings, type NavItem, type ProfileField, type SiteSettings } from '@shared/settings'
import { putSettings, saveSettings, useLabel, useSettings, type AllSettings } from '@/lib/admin'
import { api, formOf } from '@/lib/api'
import { pickFiles } from '@/lib/files'
import { queries } from '@/lib/query'
import { useSite, useTitle } from '@/lib/site'
import { AreaField, Bones, Button, ColorField, FormProblem, IconButton, Modal, Problem, Segments, SelectField, Slider, SwitchRow, TextField, toast, toastError, useForm } from '@/ui'
import { Sortable } from '@/ui/Sortable'
import { Section } from '@/parts/Section'
import { useUnsaved } from '@/parts/unsaved'
import { foldPair, useScene } from '@/shell/Envelope'
import { Mark } from '@/shell/Brand'
import { Panel, PanelHead } from '@/shell/Panel'
import { Words } from './parts'
import { SaveBar } from './SaveBar'

const PARTS = ['brand', 'nav', 'profileFields', 'templateCategories'] as const
type Draft = Pick<SiteSettings, (typeof PARTS)[number]>
type Folds = SiteSettings['brand']['folds']
const pick = (site: SiteSettings): Draft => ({ brand: site.brand, nav: site.nav, profileFields: site.profileFields, templateCategories: site.templateCategories })

/** Ready combinations for people who don't want to pick five colors that go together. */
const LOOKS: { name: string; folds: Folds; accent: string }[] = [
  { name: 'Nightpost', folds: ['#ff5d4d', '#15b79a', '#ffb224', '#7c5cff'], accent: '#ffffff' },
  { name: 'Airmail', folds: ['#e5383b', '#2f6fed', '#e5383b', '#2f6fed'], accent: '#ffffff' },
  { name: 'Harbor', folds: ['#1fb6c9', '#2563eb', '#14a37f', '#6d5cff'], accent: '#a5ecf5' },
  { name: 'Citrus', folds: ['#ffd23f', '#ff8a3d', '#8bd450', '#ff5d8f'], accent: '#ffd23f' },
  { name: 'Berry', folds: ['#ff4f81', '#a855f7', '#ff8a5c', '#5b5bf0'], accent: '#ffd3df' },
  { name: 'Silver', folds: ['#ffffff', '#85858b', '#ffffff', '#85858b'], accent: '#ffffff' },
]

export default function Customize() {
  const label = useLabel('customize')
  useTitle(label)
  useScene()
  const { data, error, refetch } = useSettings()
  return (
    <Panel>
      <PanelHead title={label} />
      {data ? <Work saved={data} /> : <div className="panel-body page">{error ? <Problem error={error} retry={() => void refetch()} /> : <Bones rows={9} height={32} />}</div>}
    </Panel>
  )
}

function Work({ saved }: { saved: AllSettings }) {
  const form = useForm<Draft>(() => pick(saved.site))
  const { values, set, errorOf } = form
  const changed = PARTS.filter((part) => JSON.stringify(values[part]) !== JSON.stringify(saved.site[part]))
  const dirty = changed.length > 0
  const brand = (changes: Partial<SiteSettings['brand']>) => set('brand', { ...values.brand, ...changes })
  useUnsaved(dirty, 'the look of the site')

  // The page itself is the preview. Nobody else sees it until it is saved.
  useEffect(() => {
    useSite.setState({ brand: { ...values.brand, name: values.brand.name.trim() || saved.site.brand.name, logoUrl: saved.public.brand.logoUrl }, nav: values.nav })
  }, [values.brand, values.nav, saved])
  useEffect(() => () => {
    const last = queries.getQueryData<AllSettings>(['admin', 'settings'])
    if (last) useSite.setState(last.public)
  }, [])

  const save = form.submit(async (v) => {
    const next = await saveSettings(Object.fromEntries(changed.map((part) => [part, v[part]])))
    form.setValues(pick(next.site))
    toast('Saved. Everyone sees it the next time they open the app.', { tone: 'good' })
  })
  const logo = async (work: Promise<AllSettings>) => {
    try {
      const next = putSettings(await work)
      form.setValues((v) => ({ ...v, brand: { ...v.brand, logo: next.site.brand.logo } }))
    } catch (error) {
      toastError(error)
    }
  }
  const addLogo = async () => {
    const [file] = await pickFiles({ accept: 'image/png,image/svg+xml,image/jpeg,image/webp' })
    if (file) await logo(api.post<AllSettings>('/admin/settings/logo', formOf({ file })))
  }
  const { folds } = values.brand
  const original = JSON.stringify({ ...defaultSettings.brand, name: 0, tagline: 0, logo: 0 }) === JSON.stringify({ ...values.brand, name: 0, tagline: 0, logo: 0 })
  return (
    <>
      <div className="scroll">
        <div className="panel-body page">
          <Section title="Name and logo" intro="Shown in the menu, on the sign-in page and in messages the app sends.">
            <div className="form">
              <TextField label="Name" maxLength={40} value={values.brand.name} onChange={(name) => brand({ name })} error={errorOf('brand.name')} />
              <TextField label="Line under the name on the sign-in page" maxLength={160} value={values.brand.tagline} onChange={(tagline) => brand({ tagline })} error={errorOf('brand.tagline')} />
              <div className="field">
                <span className="label">Logo</span>
                <div className="row wrap" style={{ gap: 14 }}>
                  <span className="logo-box"><Mark size={38} /></span>
                  <Button size="s" icon={<ImageIcon size={17} />} onClick={() => void addLogo()}>{saved.site.brand.logo ? 'Change' : 'Upload a logo'}</Button>
                  {saved.site.brand.logo && <Button size="s" kind="quiet" onClick={() => void logo(api.delete<AllSettings>('/admin/settings/logo'))}>Remove</Button>}
                </div>
                <span className="hint">PNG, SVG, JPEG or WebP up to 4 MB, on a clear or black background. A logo is saved at once.</span>
              </div>
            </div>
          </Section>

          <Section title="Colors" intro="The envelope behind the glass has four folds. Pick a set, or click a corner to give a fold its own color.">
            <div className="form">
              <div className="looks" role="radiogroup" aria-label="Color sets">
                {LOOKS.map((look) => {
                  const on = look.folds.join() === folds.join() && look.accent === values.brand.accent
                  return <button key={look.name} type="button" role="radio" aria-checked={on} onClick={() => brand({ folds: look.folds, accent: look.accent })}><MiniEnvelope folds={look.folds} /><span>{look.name}</span></button>
                })}
              </div>
              <div className="fold-picker">
                <MiniEnvelope folds={folds} />
                {folds.map((color, i) => <input key={i} type="color" aria-label={`Fold at the ${['top left', 'top right', 'bottom right', 'bottom left'][i]}`} data-corner={i} value={color} onChange={(e) => brand({ folds: folds.map((c, n) => (n === i ? e.target.value : c)) as Folds })} />)}
              </div>
              <ColorField label="Buttons and highlights" value={values.brand.accent} onChange={(accent) => brand({ accent })} error={errorOf('brand.accent')} hint="Light colors stand out best on black. The text on buttons turns black or white by itself." />
            </div>
          </Section>

          <Section title="Glass" intro="How much of the envelope shows through the panels.">
            <div className="form">
              <Slider label="Blur" min={0} max={80} value={values.brand.blur} onChange={(blur) => brand({ blur })} show={(v) => `${v} px`} />
              <Slider label="Darkness" min={0} max={100} value={values.brand.tint} onChange={(tint) => brand({ tint })} show={(v) => `${v}%`} />
              <div className="field"><span className="label">Corners</span><Segments label="Corners" value={values.brand.corners} onChange={(corners) => brand({ corners })} options={[{ value: 'sharp', label: 'Square' }, { value: 'soft', label: 'Soft' }, { value: 'round', label: 'Round' }]} /></div>
              {!original && <Button size="s" kind="quiet" icon={<ArrowCounterClockwiseIcon size={17} />} style={{ alignSelf: 'flex-start', marginLeft: -12 }} onClick={() => { const { name: _n, tagline: _t, logo: _l, ...look } = defaultSettings.brand; brand(look) }}>Back to the original colors and glass</Button>}
            </div>
          </Section>

          <Section title="Menu for users" intro="Rename, reorder or hide pages. Hidden pages still open from a link.">
            <MenuEditor items={values.nav.user} original={defaultSettings.nav.user} onChange={(user) => set('nav', { ...values.nav, user })} errorOf={(i) => errorOf(`nav.user.${i}.label`)} />
          </Section>
          <Section title="Menu for administrators">
            <MenuEditor items={values.nav.admin} original={defaultSettings.nav.admin} locked={['customize', 'settings']} onChange={(admin) => set('nav', { ...values.nav, admin })} errorOf={(i) => errorOf(`nav.admin.${i}.label`)} />
          </Section>

          <Section title="Profile fields" intro="Extra questions about each user, such as a phone number or a department. You see the answers on their page and in exports.">
            <Fields fields={values.profileFields} onChange={(profileFields) => set('profileFields', profileFields)} problem={errorOf('profileFields')} />
          </Section>

          <Section title="Template categories" intro="Offered when a template is saved.">
            <Words label="Categories" values={values.templateCategories} onChange={(templateCategories) => set('templateCategories', templateCategories)} placeholder="Newsletters" hint="Press Enter after each one." error={errorOf('templateCategories')} />
          </Section>
        </div>
      </div>
      <SaveBar show={dirty} busy={form.busy} note="Only you see these changes so far." problem={form.problem || Object.values(form.errors)[0]} save={() => void save()} discard={() => { form.setValues(pick(saved.site)); form.setProblem('') }} />
    </>
  )
}

const [topLeft, topRight] = foldPair(-16, -10, 88, 49, 176, -10, 10)
const [bottomLeft, bottomRight] = foldPair(-16, 110, 88, 49, 176, 110, 10)
function MiniEnvelope({ folds }: { folds: Folds }) {
  return (
    <svg viewBox="0 0 160 100" aria-hidden>
      <rect width="160" height="100" fill="#000" />
      <path d={bottomRight} fill={folds[2]} /><path d={bottomLeft} fill={folds[3]} /><path d={topRight} fill={folds[1]} /><path d={topLeft} fill={folds[0]} />
    </svg>
  )
}

function MenuEditor({ items, original, locked = [], onChange, errorOf }: { items: NavItem[]; original: NavItem[]; locked?: string[]; onChange: (items: NavItem[]) => void; errorOf: (index: number) => string | undefined }) {
  const change = (key: string, values: Partial<NavItem>) => onChange(items.map((i) => (i.key === key ? { ...i, ...values } : i)))
  return (
    <>
      <Sortable items={items} idOf={(i) => i.key} onOrder={onChange} label="Move">
        {(item, handle, i) => (
          <div className="row arrange" data-off={item.hidden}>
            {handle}
            <input className="title-input grow" aria-label={`Name of ${original.find((o) => o.key === item.key)?.label ?? item.key}`} aria-invalid={Boolean(errorOf(i))} maxLength={60} value={item.label} onChange={(e) => change(item.key, { label: e.target.value })} />
            <IconButton size="s" label={locked.includes(item.key) ? 'This page has to stay in the menu' : item.hidden ? 'Show' : 'Hide'} aria-disabled={locked.includes(item.key)} onClick={() => !locked.includes(item.key) && change(item.key, { hidden: !item.hidden })} style={locked.includes(item.key) ? { opacity: 0.35 } : undefined}>{item.hidden ? <EyeSlashIcon size={18} /> : <EyeIcon size={18} />}</IconButton>
          </div>
        )}
      </Sortable>
      {JSON.stringify(items) !== JSON.stringify(original) && <Button size="s" kind="quiet" icon={<ArrowCounterClockwiseIcon size={17} />} style={{ marginTop: 8 }} onClick={() => onChange(original)}>Back to the original menu</Button>}
    </>
  )
}

/* ---------- Questions about users ---------- */

const TYPES: Record<ProfileField['type'], string> = { text: 'Short text', textarea: 'Long text', number: 'Number', date: 'Date', select: 'List to choose from', url: 'Web address', phone: 'Phone number' }

/** A lasting technical name, made from the label once. Renaming the field later keeps the answers. */
function keyFor(label: string, taken: string[]): string {
  const plain = label.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 30) || 'field'
  let key = plain
  for (let n = 2; taken.includes(key); n++) key = `${plain}_${n}`
  return key
}

function Fields({ fields, onChange, problem }: { fields: ProfileField[]; onChange: (fields: ProfileField[]) => void; problem?: string }) {
  const [open, setOpen] = useState<ProfileField | 'new' | null>(null)
  return (
    <>
      <FormProblem>{problem}</FormProblem>
      {fields.length > 0 && (
        <Sortable items={fields} idOf={(f) => f.key} onOrder={onChange} label="Move">
          {(f, handle) => (
            <div className="row arrange">
              {handle}
              <button type="button" className="col grow" onClick={() => setOpen(f)}><span className="cut">{f.label}</span><span className="faint small cut">{[TYPES[f.type], f.required && 'required', f.onSignUp && 'asked when signing up'].filter(Boolean).join(', ')}</span></button>
              <IconButton size="s" label={`Edit ${f.label}`} onClick={() => setOpen(f)}><PencilSimpleIcon size={18} /></IconButton>
              <IconButton size="s" label={`Remove ${f.label}`} onClick={() => onChange(fields.filter((x) => x.key !== f.key))}><TrashIcon size={18} /></IconButton>
            </div>
          )}
        </Sortable>
      )}
      <Button size="s" icon={<PlusIcon size={16} weight="bold" />} style={{ marginTop: fields.length ? 12 : 0 }} onClick={() => setOpen('new')}>Add a field</Button>
      <Modal open={open !== null} onClose={() => setOpen(null)} title={open === 'new' ? 'Add a field' : 'Edit field'} width={460}>
        {open && (
          <FieldForm
            field={open === 'new' ? null : open}
            done={(next) => {
              onChange(open === 'new' ? [...fields, { ...next, key: keyFor(next.label, fields.map((f) => f.key)) }] : fields.map((f) => (f.key === open.key ? { ...next, key: f.key } : f)))
              setOpen(null)
            }}
          />
        )}
      </Modal>
    </>
  )
}

function FieldForm({ field, done }: { field: ProfileField | null; done: (field: ProfileField) => void }) {
  const form = useForm({ label: field?.label ?? '', type: (field?.type ?? 'text') as string, options: field?.options.join('\n') ?? '', required: field?.required ?? false, onSignUp: field?.onSignUp ?? false })
  const { values, set } = form
  return (
    <form
      className="form" ref={form.ref}
      onSubmit={form.submit(async (v) => {
        const options = [...new Set(v.options.split('\n').map((o) => o.trim()).filter(Boolean))]
        if (!v.label.trim()) throw new Error('Enter a label.')
        if (v.type === 'select' && !options.length) throw new Error('Enter at least one option.')
        done({ key: '', label: v.label.trim(), type: v.type as ProfileField['type'], options: v.type === 'select' ? options : [], required: v.required, onSignUp: v.onSignUp })
      })}
    >
      <FormProblem>{form.problem}</FormProblem>
      <TextField label="Question" placeholder="Phone number" maxLength={60} {...form.field('label')} />
      <SelectField label="Kind of answer" options={Object.entries(TYPES).map(([value, label]) => ({ value, label }))} {...form.field('type')} />
      {values.type === 'select' && <AreaField label="Options, one on each line" rows={4} {...form.field('options')} />}
      <div>
        <SwitchRow title="Ask when signing up" checked={values.onSignUp} onChange={(on) => set('onSignUp', on)}>Otherwise people find it on their profile.</SwitchRow>
        <SwitchRow title="Required" checked={values.required} onChange={(on) => set('required', on)} />
      </div>
      <Button type="submit" kind="main" style={{ alignSelf: 'flex-end' }}>{field ? 'Done' : 'Add field'}</Button>
    </form>
  )
}
