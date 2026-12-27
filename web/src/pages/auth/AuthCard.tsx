import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import { Brand } from '@/shell/Brand'
import { useEnvelope, useScene } from '@/shell/Envelope'

/** The letter lying where the folds meet. When the flap opens, it leaves upwards into the app. */
export function AuthCard({ title, children, intro, wide }: { title: string; intro?: ReactNode; children: ReactNode; wide?: boolean }) {
  useScene({ x: 0.5, y: 0.5 })
  const leaving = useEnvelope((s) => s.open)
  return (
    <main className="auth">
      <motion.div
        className="auth-card glass" data-wide={wide}
        initial={{ opacity: 0, y: 22 }}
        animate={leaving ? { opacity: 0, y: -170, scale: 0.94 } : { opacity: 1, y: 0, scale: 1 }}
        transition={leaving ? { duration: 0.6, ease: [0.5, 0, 0.75, 0] } : { duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
      >
        <Brand size={28} />
        <div>
          <h1>{title}</h1>
          {intro && <p className="dim">{intro}</p>}
        </div>
        {children}
      </motion.div>
    </main>
  )
}
