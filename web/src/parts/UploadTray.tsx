import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowClockwiseIcon, CaretDownIcon, CheckCircleIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import { plural, size } from '@/lib/format'
import { useLeaveWarning } from '@/lib/hooks'
import { clearUploads, retryUpload, stopUpload, useUploads } from '@/lib/uploads'
import { IconButton, Spinner } from '@/ui'

/** Shows how uploads are getting on, on every screen. */
export function UploadTray() {
  const items = useUploads((s) => s.items)
  const [small, setSmall] = useState(false)
  const left = items.filter((i) => i.state === 'waiting' || i.state === 'sending').length
  const failed = items.filter((i) => i.state === 'failed').length
  useLeaveWarning(left > 0)
  const title = left ? `Uploading ${plural(left, 'file')}` : failed ? `${plural(failed, 'file')} not uploaded` : `${plural(items.length, 'file')} uploaded`
  return (
    <AnimatePresence>
      {items.length > 0 && (
        <motion.aside className="tray glass glass-high" aria-label="Uploads" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}>
          <header className="row">
            {left > 0 ? <Spinner size={18} /> : failed ? <WarningCircleIcon size={20} weight="fill" color="var(--bad)" /> : <CheckCircleIcon size={20} weight="fill" color="var(--good)" />}
            <strong className="grow" role="status">{title}</strong>
            <IconButton label={small ? 'Show files' : 'Hide files'} size="s" onClick={() => setSmall(!small)}><CaretDownIcon size={16} style={{ rotate: small ? '180deg' : '0deg', transition: 'rotate .2s' }} /></IconButton>
            {!left && <IconButton label="Close" size="s" onClick={clearUploads}><XIcon size={16} /></IconButton>}
          </header>
          {!small && (
            <ul className="scroll">
              {items.map((i) => (
                <li key={i.key}>
                  <div className="row">
                    <span className="cut grow">{i.name}</span>
                    {i.state === 'done' ? <CheckCircleIcon size={18} weight="fill" color="var(--good)" aria-label="Uploaded" /> : <span className="faint small">{i.state === 'sending' ? `${Math.round(i.progress * 100)}%` : i.state === 'waiting' ? size(i.size) : ''}</span>}
                    {i.state === 'failed' && <IconButton label="Try again" size="s" onClick={() => retryUpload(i.key)}><ArrowClockwiseIcon size={16} /></IconButton>}
                    {i.state !== 'done' && <IconButton label={`Stop ${i.name}`} size="s" onClick={() => stopUpload(i.key)}><XIcon size={14} /></IconButton>}
                  </div>
                  {i.error && <p className="small" style={{ color: 'var(--bad)' }}>{i.error}</p>}
                  {i.state === 'sending' && <i style={{ width: `${Math.max(3, i.progress * 100)}%` }} />}
                </li>
              ))}
            </ul>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
