import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { count, plural } from '@/lib/format'

const dayOf = (day: string) => new Date(`${day}T12:00:00`)
const short = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const long = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'long' })

/** Steps of 1, 2 or 5 times a power of ten, so that the lines sit on round numbers. */
function stepFor(max: number): number {
  const rough = Math.max(1, max) / 3
  const power = 10 ** Math.floor(Math.log10(rough))
  return Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!)
}

const HEIGHT = 168
const TOP = 10
const BOTTOM = 24

/** How many of something there were on each day. One series, so the title says what it is. */
export function DayBars({ data, one, many }: { data: { day: string; count: number }[]; one: string; many?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [at, setAt] = useState<number | null>(null)
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const max = Math.max(0, ...data.map((d) => d.count))
  const step = stepFor(max)
  const top = Math.max(step, Math.ceil(max / step) * step)
  const lines = Array.from({ length: top / step + 1 }, (_, i) => i * step)
  const left = 12 + String(count(top)).length * 7.5
  const plot = Math.max(0, width - left)
  const band = plot / data.length
  const bar = Math.max(2, Math.min(24, band - Math.max(2, band * 0.28)))
  const y = (value: number) => TOP + (HEIGHT - TOP - BOTTOM) * (1 - value / top)
  const point = (e: PointerEvent) => {
    const x = e.clientX - box.current!.getBoundingClientRect().left - left
    setAt(x < 0 ? null : Math.min(data.length - 1, Math.floor(x / band)))
  }
  const total = data.reduce((sum, d) => sum + d.count, 0)
  const marks = [0, Math.floor((data.length - 1) / 2), data.length - 1]
  const spot = at === null ? null : data[at]!
  return (
    <div
      ref={box} className="chart" role="img" tabIndex={0} aria-label={`${plural(total, one, many)} in ${data.length} days, ${count(max)} on the busiest one`}
      onPointerMove={point} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
        if (!by) return
        e.preventDefault()
        setAt((i) => Math.min(data.length - 1, Math.max(0, (i ?? (by > 0 ? -1 : data.length)) + by)))
      }}
    >
      {width > 0 && (
        <svg width={width} height={HEIGHT} aria-hidden>
          {lines.map((v) => (
            <g key={v}>
              <line x1={left} x2={width} y1={y(v) + 0.5} y2={y(v) + 0.5} className={v ? 'chart-line' : 'chart-base'} />
              <text x={left - 9} y={y(v) + 4.5} textAnchor="end" className="chart-text">{count(v)}</text>
            </g>
          ))}
          {data.map((d, i) => {
            if (!d.count) return null
            const x = left + i * band + (band - bar) / 2
            const r = Math.min(4, bar / 2, y(0) - y(d.count))
            return <path key={d.day} className="chart-bar" data-off={at !== null && at !== i} d={`M${x} ${y(0)}V${y(d.count) + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${y(0)}Z`} />
          })}
          {marks.map((i) => <text key={i} x={i === 0 ? left : i === data.length - 1 ? width : left + (i + 0.5) * band} y={HEIGHT - 5} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} className="chart-text">{i === data.length - 1 ? 'Today' : short.format(dayOf(data[i]!.day))}</text>)}
        </svg>
      )}
      {spot && (
        <div className="chart-tip" style={{ left: Math.min(Math.max(left + (at! + 0.5) * band, 66), width - 66), top: y(spot.count) - 8 }}>
          <strong>{plural(spot.count, one, many)}</strong>
          <span>{long.format(dayOf(spot.day))}</span>
        </div>
      )}
    </div>
  )
}

export const DayTable = ({ data, title }: { data: { day: string; count: number }[]; title: string }) => (
  <div className="chart-table scroll">
    <table className="table">
      <thead><tr><th>Day</th><th className="right">{title}</th></tr></thead>
      <tbody>{[...data].reverse().map((d) => <tr key={d.day}><td>{long.format(dayOf(d.day))}</td><td className="right num">{count(d.count)}</td></tr>)}</tbody>
    </table>
  </div>
)

/** A few amounts side by side. Each one carries its name and number, so nothing depends on color. */
export function NamedBars({ data }: { data: { name: string; count: number; note?: string }[] }) {
  const max = Math.max(1, ...data.map((d) => d.count))
  const total = data.reduce((sum, d) => sum + d.count, 0)
  return (
    <ul className="named-bars">
      {data.map((d) => (
        <li key={d.name} data-tip={total ? `${Math.round((d.count / total) * 100)}% of ${count(total)}` : undefined}>
          <span className="cut">{d.name}</span>
          <span className="track"><i style={{ width: `${(d.count / max) * 100}%` }} /></span>
          <span className="num">{count(d.count)}</span>
        </li>
      ))}
    </ul>
  )
}
