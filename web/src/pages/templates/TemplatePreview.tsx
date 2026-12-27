import { useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { DesktopIcon, DeviceMobileIcon } from '@phosphor-icons/react'
import { findPlaceholders } from '@shared/placeholders'
import type { Template } from '@shared/types'
import { policy, withHead } from '@/lib/frame'
import { usePhone } from '@/lib/hooks'
import { Modal, Segments } from '@/ui'

const usePreview = create<{ template: Template | null; actions?: (close: () => void) => ReactNode }>(() => ({ template: null }))
/** Shows how a template arrives, on a computer and on a phone. */
export const showTemplate = (template: Template, actions?: (close: () => void) => ReactNode) => usePreview.setState({ template, actions })

export function TemplatePreview() {
  const { template, actions } = usePreview()
  const close = () => usePreview.setState({ template: null })
  return <Modal open={template !== null} onClose={close} title={template?.name || 'Preview'} width={900} footer={template && actions?.(close)}>{template && <Look template={template} />}</Modal>
}

function Look({ template }: { template: Template }) {
  const phone = usePhone()
  const [narrow, setNarrow] = useState(false)
  const blanks = findPlaceholders(template.subject, template.html)
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <div className="col grow" style={{ gap: 2 }}>
          <span className="cut">{template.subject || <span className="faint">No subject</span>}</span>
          <span className="small faint cut">{blanks.length ? `Asks for: ${blanks.map((b) => b.label.toLowerCase()).join(', ')}` : 'No blanks to fill in'}</span>
        </div>
        {!phone && <Segments label="Screen" value={narrow ? 'phone' : 'desktop'} onChange={(v) => setNarrow(v === 'phone')} options={[{ value: 'desktop', label: '', icon: <DesktopIcon size={18} aria-label="Computer" /> }, { value: 'phone', label: '', icon: <DeviceMobileIcon size={18} aria-label="Phone" /> }]} />}
      </div>
      <div className="preview-room"><iframe title={template.name || 'Preview'} sandbox="" srcDoc={withHead(template.html, policy('all'))} style={{ width: narrow ? 375 : '100%' }} /></div>
    </div>
  )
}
