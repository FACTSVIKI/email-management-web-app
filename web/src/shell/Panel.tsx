import type { ReactNode } from 'react'
import { motion, type HTMLMotionProps } from 'motion/react'
import { ListIcon } from '@phosphor-icons/react'
import { create } from 'zustand'
import { IconButton } from '@/ui'

/** One sheet of glass. It moves in by itself; anything animated around it would switch its blur off. */
export function Panel({ children, className = '', ...rest }: HTMLMotionProps<'section'>) {
  return (
    <motion.section
      className={`panel glass ${className}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.34, ease: [0.2, 0.8, 0.2, 1] }}
      {...rest}
    >
      {children}
    </motion.section>
  )
}

/** The sidebar on phones, where it slides in from the edge. */
export const useDrawer = create<{ open: boolean }>(() => ({ open: false }))
export const openDrawer = () => useDrawer.setState({ open: true })
export const closeDrawer = () => useDrawer.setState({ open: false })

export function PanelHead({ title, children, lead, menu = true }: { title: ReactNode; children?: ReactNode; lead?: ReactNode; menu?: boolean }) {
  return (
    <header className="panel-head">
      {lead ?? (menu && <IconButton label="Menu" className="only-narrow" onClick={openDrawer}><ListIcon size={22} /></IconButton>)}
      <h1 className="cut grow">{title}</h1>
      {children}
    </header>
  )
}
