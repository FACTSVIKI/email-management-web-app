import { AnimatePresence, motion } from 'motion/react'
import { Button } from '@/ui'

/** Slides in at the bottom of a page as soon as there is something to save. */
export function SaveBar({ show, busy, note, problem, save, discard }: { show: boolean; busy: boolean; note: string; problem?: string; save: () => void; discard: () => void }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.footer className="save-bar" initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}>
          <div>
            <span className="grow small" role={problem ? 'alert' : undefined} style={{ color: problem ? '#ffb4ae' : 'var(--ink-2)' }}>{problem || note}</span>
            <Button kind="quiet" onClick={discard} disabled={busy}>Discard</Button>
            <Button kind="main" busy={busy} onClick={save}>Save changes</Button>
          </div>
        </motion.footer>
      )}
    </AnimatePresence>
  )
}
