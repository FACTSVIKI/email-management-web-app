import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import { Link } from 'react-router'
import { closeDrawer } from './Panel'

/** One line in the sidebar. The highlight glides between the lines of a group. */
export function SideItem({ to, onClick, icon, label, count, on, group, children }: { to?: string; onClick?: () => void; icon?: ReactNode; label: ReactNode; count?: number; on: boolean; group: string; children?: ReactNode }) {
  const inside = (
    <>
      {on && <motion.i className="glide" layoutId={group} transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
      {icon}
      <span className="grow cut">{label}</span>
      {count ? <span className="count">{count > 999 ? '999+' : count}</span> : null}
      {children}
    </>
  )
  const props = { className: 'side-item', 'data-on': on, onClick: () => { closeDrawer(); onClick?.() } }
  return to ? <Link to={to} aria-current={on ? 'page' : undefined} {...props}>{inside}</Link> : <button type="button" aria-pressed={on} {...props}>{inside}</button>
}
