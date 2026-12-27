import type { AuditEntry } from '@shared/types'
import { ClockCounterClockwiseIcon } from '@phosphor-icons/react'
import { useLabel, useList } from '@/lib/admin'
import { shortDate } from '@/lib/format'
import { useTitle } from '@/lib/site'
import { Bones, Button, Empty, Problem } from '@/ui'
import { useScene } from '@/shell/Envelope'
import { Panel, PanelHead } from '@/shell/Panel'
import { ActivityLine, KINDS } from './events'
import { Pager, Tools } from './parts'

const dayKey = (value: string) => new Date(value).toDateString()
const dayName = (value: string) => (dayKey(value) === new Date().toDateString() ? 'Today' : dayKey(value) === new Date(Date.now() - 86_400_000).toDateString() ? 'Yesterday' : shortDate(value))
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

export default function Activity() {
  const label = useLabel('activity')
  useTitle(label)
  useScene()
  const list = useList<AuditEntry>('/admin/activity', ['kind'])
  const { data, error, refetch } = list
  const days: { day: string; entries: AuditEntry[] }[] = []
  for (const entry of data?.items ?? []) {
    const last = days.at(-1)
    if (last && dayKey(last.day) === dayKey(entry.createdAt)) last.entries.push(entry)
    else days.push({ day: entry.createdAt, entries: [entry] })
  }
  return (
    <Panel>
      <PanelHead title={label} />
      <Tools list={list} placeholder="Search people, addresses and IPs" filters={[{ name: 'kind', label: 'Kind', options: KINDS }]} />
      <div className="scroll" aria-busy={list.isPlaceholderData}>
        <div className="panel-body page">
          {error ? <Problem error={error} retry={() => void refetch()} /> : !data ? <Bones rows={9} height={30} /> : !data.items.length ? (
            <Empty icon={<ClockCounterClockwiseIcon size={36} />} title="Nothing matches" action={list.narrowed && <Button onClick={list.clear}>Show everything</Button>} />
          ) : days.map(({ day, entries }) => (
            <section key={day} className="day">
              <h2>{dayName(day)}</h2>
              <ul className="events">{entries.map((entry) => <ActivityLine key={entry.id} entry={entry} when={(at) => clock.format(new Date(at))} />)}</ul>
            </section>
          ))}
        </div>
      </div>
      <Pager list={list} />
    </Panel>
  )
}
