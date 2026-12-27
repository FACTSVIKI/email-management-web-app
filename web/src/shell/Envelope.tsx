import { useEffect, useState } from 'react'
import { animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from 'motion/react'
import { create } from 'zustand'
import { useSite } from '@/lib/site'

/**
 * The back of an envelope, behind everything: four flat folds meeting at one point on black. The
 * glass panels blur whatever part of it they cover. Picking one mailbox turns the folds its color.
 */
interface Scene {
  /** Where the folds meet, as a fraction of the window. */
  x: number
  y: number
  /** One mailbox's color, or null for the site's own four. */
  tint: string | null
  /** The flap is up. */
  open: boolean
}
export const useEnvelope = create<Scene>(() => ({ x: 0.6, y: 0.47, tint: null, open: false }))

/** Keeps the envelope in a certain state for as long as a screen is shown. */
export function useScene({ x = 0.6, y = 0.47, tint = null }: Partial<Omit<Scene, 'open'>> = {}) {
  useEffect(() => useEnvelope.setState({ x, y, tint }), [x, y, tint])
}

/** The flap opens and stays up; it settles again once the next screen is there. */
export async function openFlap() {
  useEnvelope.setState({ open: true })
  await new Promise((resolve) => setTimeout(resolve, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 620))
}
export const closeFlap = () => useEnvelope.setState({ open: false })

/** Two folds that meet at a tip, cut along the line between them so that neither lies on top of the other. */
export function foldPair(ax: number, ay: number, tipX: number, tipY: number, bx: number, by: number, thickness: number): [string, string] {
  const unit = (x: number, y: number) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l] as const }
  const [ux, uy] = unit(ax - tipX, ay - tipY)
  const [vx, vy] = unit(bx - tipX, by - tipY)
  // Both folds in one straight line have no middle to point to; the cut is then square.
  const [mx, my] = Math.hypot(ux + vx, uy + vy) < 0.001 ? [-uy, ux] : unit(ux + vx, uy + vy)
  const cut = thickness / 2 / Math.max(0.2, Math.abs(ux * my - uy * mx))
  const fold = (px: number, py: number, dx: number, dy: number) => {
    const side = (-dy * mx + dx * my < 0 ? -1 : 1) * (thickness / 2)
    return `M${px - dy * side} ${py + dx * side}L${tipX + mx * cut} ${tipY + my * cut}L${tipX - mx * cut} ${tipY - my * cut}L${px + dy * side} ${py - dx * side}Z`
  }
  return [fold(ax, ay, ux, uy), fold(bx, by, vx, vy)]
}

function useWindowSize() {
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight })
  useEffect(() => {
    const measure = () => setSize({ w: innerWidth, h: innerHeight })
    addEventListener('resize', measure)
    return () => removeEventListener('resize', measure)
  }, [])
  return size
}

function useGlide(target: number): MotionValue<number> {
  const value = useMotionValue(target)
  const still = useReducedMotion()
  useEffect(() => {
    if (still) return value.set(target)
    const run = animate(value, target, { type: 'spring', stiffness: 90, damping: 19, mass: 1 })
    return () => run.stop()
  }, [value, target, still])
  return value
}

export function Envelope() {
  const { w, h } = useWindowSize()
  const scene = useEnvelope()
  const folds = useSite((s) => s.brand.folds)
  const x = useGlide(scene.x * w)
  const y = useGlide(scene.y * h)
  const flap = useGlide(scene.open ? -scene.y * h * 1.1 : scene.y * h)
  const thickness = Math.min(68, Math.max(34, w * 0.045))
  const top = useTransform([x, flap], ([a, b]: number[]) => foldPair(-0.05 * w, -0.05 * h, a!, b!, 1.05 * w, -0.05 * h, thickness))
  const low = useTransform([x, y], ([a, b]: number[]) => foldPair(-0.05 * w, 1.05 * h, a!, b!, 1.05 * w, 1.05 * h, thickness))
  const left = useTransform(top, (d) => d[0])
  const right = useTransform(top, (d) => d[1])
  const lowLeft = useTransform(low, (d) => d[0])
  const lowRight = useTransform(low, (d) => d[1])
  const color = (i: number) => scene.tint ?? folds[i]
  return (
    <svg className="envelope" viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <motion.path d={lowRight} fill={color(2)} />
      <motion.path d={lowLeft} fill={color(3)} />
      <motion.path d={right} fill={color(1)} />
      <motion.path d={left} fill={color(0)} />
    </svg>
  )
}
