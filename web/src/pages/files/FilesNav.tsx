import { useLocation, useSearchParams } from 'react-router'
import { FileAudioIcon, FileDocIcon, FileImageIcon, FilePdfIcon, FileVideoIcon, GoogleDriveLogoIcon, HardDrivesIcon, WarningIcon, type Icon } from '@phosphor-icons/react'
import { size } from '@/lib/format'
import { spaceName, usualSpace, useSpaces } from '@/lib/storage'
import { Bones, Dot, Meter } from '@/ui'
import { SideItem } from '@/shell/SideItem'

export const FILE_TYPES: { key: string; label: string; Mark: Icon }[] = [
  { key: 'image', label: 'Photos', Mark: FileImageIcon },
  { key: 'pdf', label: 'PDFs', Mark: FilePdfIcon },
  { key: 'document', label: 'Documents', Mark: FileDocIcon },
  { key: 'video', label: 'Videos', Mark: FileVideoIcon },
  { key: 'audio', label: 'Sound', Mark: FileAudioIcon },
]

/** The storage of every mailbox, with how full it is, and shortcuts to one kind of file. */
export function FilesNav() {
  const { data } = useSpaces()
  const now = useLocation().pathname.split('/')[2]
  const type = useSearchParams()[0].get('type')
  if (!data) return <div style={{ padding: 10 }}><Bones rows={4} height={34} /></div>
  const space = data.find((s) => s.id === now) ?? usualSpace(data)
  return (
    <>
      <div className="side-title">Storage</div>
      {data.map((s) => {
        const Mark = s.kind === 'drive' ? GoogleDriveLogoIcon : HardDrivesIcon
        const on = s.id === space?.id && !type
        return (
          <div key={s.id} style={{ marginBottom: 4 }}>
            <SideItem to={`/files/${s.id}`} group="files" on={on} icon={<Mark size={20} weight={on ? 'fill' : 'regular'} />} label={<span className="col"><span className="cut">{spaceName(s)}</span><span className="cut faint small">{s.email}</span></span>}>
              {s.problem ? <WarningIcon size={17} weight="fill" color="var(--warn)" aria-label="Needs attention" /> : <Dot color={s.color} />}
            </SideItem>
            {s.used !== null && s.total !== null && (
              <div style={{ padding: '3px 12px 6px 41px' }} data-tip={`${size(s.used)} of ${size(s.total)} used`}>
                <Meter value={s.used / s.total} color={s.used / s.total > 0.9 ? 'var(--bad)' : s.color} label={`${spaceName(s)} used`} />
              </div>
            )}
          </div>
        )
      })}
      {space && (
        <>
          <div className="side-title">Kinds</div>
          {FILE_TYPES.map(({ key, label, Mark }) => <SideItem key={key} to={`/files/${space.id}?type=${key}`} group="files" on={type === key} icon={<Mark size={19} weight={type === key ? 'fill' : 'regular'} />} label={label} />)}
        </>
      )}
    </>
  )
}
