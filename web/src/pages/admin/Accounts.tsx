import { useState, type CSSProperties } from 'react'
import { AtIcon, DotsThreeVerticalIcon, PlusIcon } from '@phosphor-icons/react'
import { Link } from 'react-router'
import type { AdminAccount } from '@shared/types'
import { reloadAdmin, useLabel, useList } from '@/lib/admin'
import { ago, dateTime } from '@/lib/format'
import { usePhone } from '@/lib/hooks'
import { useTitle } from '@/lib/site'
import { Bones, Button, Empty, IconButton, Modal, openMenu, Problem, Tick, toast } from '@/ui'
import { ConnectMailbox } from '@/parts/ConnectMailbox'
import { PROVIDER_NAMES } from '@/pages/settings/Mailboxes'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { AccountDialogs, accountMenu, openJob, savedText, TestMark } from './accountActions'
import { ALL, HealthTag, Pager, PersonField, Tools, type Person } from './parts'

const FILTERS = ['provider', 'status', 'verified'] as const

export default function Accounts() {
  const label = useLabel('accounts')
  useTitle(label)
  useScene()
  const phone = usePhone()
  const list = useList<AdminAccount>('/admin/accounts', FILTERS)
  const [adding, setAdding] = useState(false)
  const { data, error, refetch } = list
  return (
    <Panel>
      <PanelHead title={label}><Button kind="main" icon={<PlusIcon size={18} weight="bold" />} onClick={() => setAdding(true)}>{phone ? 'Add' : 'Add mailbox'}</Button></PanelHead>
      <Tools
        list={list} placeholder="Search addresses and owners"
        filters={[
          { name: 'provider', label: 'Service', options: [{ value: '', label: 'Any service' }, ...Object.entries(PROVIDER_NAMES).map(([value, name]) => ({ value, label: name }))] },
          { name: 'status', label: 'Status', options: [{ value: '', label: 'Any status' }, { value: 'ok', label: 'Working' }, { value: 'problem', label: 'With a problem' }] },
          { name: 'verified', label: 'Blue tick', options: [{ value: '', label: 'With or without tick' }, { value: 'yes', label: 'With the blue tick' }, { value: 'no', label: 'Without it' }] },
        ]}
      />
      <div className="scroll table-wrap" aria-busy={list.isPlaceholderData}>
        {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <div className="panel-body"><Bones rows={8} height={38} /></div> : !data.items.length ? (
          <Empty icon={<AtIcon size={36} />} title={list.narrowed ? 'No mailbox matches' : 'No mailboxes yet'} action={list.narrowed ? <Button onClick={list.clear}>Show all</Button> : <Button onClick={() => setAdding(true)}>Add mailbox</Button>}>{!list.narrowed && 'They appear here when people connect them, or when you add one for somebody.'}</Empty>
        ) : (
          <table className="table admin-table">
            <thead><tr><th>Address</th><th className="m">Owner</th><th className="s">Status</th><th className="l">Credentials</th><th className="l">Last checked</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.id} onClick={(e) => !(e.target as Element).closest('a,button') && openJob('details', a)} onContextMenu={(e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, accountMenu(a), { label: a.email }) }}>
                  <td className="cornered" style={{ '--c': a.color } as CSSProperties}>
                    <span className="row" style={{ gap: 5 }}><strong className="cut">{a.email}</strong>{a.verified && <Tick size={17} label={`Verified as ${a.verified.name}`} />}</span>
                    <span className="faint small cut" style={{ display: 'block' }}>{PROVIDER_NAMES[a.provider]}</span>
                  </td>
                  <td className="m"><Link className="plain cut" style={{ display: 'block' }} to={`/admin/users/${a.user.id}`}>{a.user.name}</Link><span className="faint small cut" style={{ display: 'block' }}>{a.user.email}</span></td>
                  <td className="s"><span className="row"><HealthTag account={a} /><TestMark id={a.id} /></span></td>
                  <td className="l dim" title={dateTime(a.secretUpdatedAt)}>{savedText(a)}</td>
                  <td className="l dim">{a.lastSyncAt ? <time title={dateTime(a.lastSyncAt)}>{ago(a.lastSyncAt)}</time> : 'Not yet'}</td>
                  <td className="right"><IconButton size="s" label={`Actions for ${a.email}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, accountMenu(a), { align: 'end', label: a.email })}><DotsThreeVerticalIcon size={19} weight="bold" /></IconButton></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Pager list={list} />
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a mailbox for someone" width={540}><AddMailbox close={() => setAdding(false)} /></Modal>
      <AccountDialogs />
    </Panel>
  )
}

function AddMailbox({ close }: { close: () => void }) {
  const [person, setPerson] = useState<Person | typeof ALL | null>(null)
  return (
    <div className="form">
      <PersonField label="Who is it for?" value={person} onChange={setPerson} />
      {person && person !== ALL && <ConnectMailbox key={person.id} admin endpoint={`/admin/users/${person.id}/accounts`} done={(a) => { close(); void reloadAdmin(); toast(`${a.email} is connected for ${person.name}.`, { tone: 'good' }) }} />}
    </div>
  )
}
