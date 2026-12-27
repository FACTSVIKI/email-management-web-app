import { useEffect, useRef, type ReactNode } from 'react'

/** Links in a row that scrolls sideways and keeps the current one in sight. With `phone` it stands in for the menu, which is out of sight there. */
export function Chips({ label, current, phone, children }: { label: string; current: string; phone?: boolean; children: ReactNode }) {
  const row = useRef<HTMLElement>(null)
  useEffect(() => {
    const on = row.current?.querySelector('[aria-current]')?.getBoundingClientRect()
    const room = row.current!.getBoundingClientRect()
    if (on && (on.left < room.left + 14 || on.right > room.right - 14)) row.current!.scrollBy({ left: on.left - room.left - (room.width - on.width) / 2 })
  }, [current])
  return <nav ref={row} className={`chips ${phone ? 'only-narrow' : 'row'}`} aria-label={label}>{children}</nav>
}
