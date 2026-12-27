import type { ReactNode } from 'react'

/** A titled part of a long page: what it is about on the left, the controls on the right. */
export function Section({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div>
        <h2>{title}</h2>
        {intro && <p className="dim">{intro}</p>}
      </div>
      <div className="section-main">{children}</div>
    </section>
  )
}
