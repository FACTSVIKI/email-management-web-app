import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { TemplateSummary } from '@shared/types'
import { policy, withHead } from '@/lib/frame'
import { templateQuery } from '@/lib/templates'
import { useNearby } from '@/lib/hooks'

const WIDTH = 660
const TOP = '<style>html{overflow:hidden}body{margin:0}</style>'

/** A small picture of a template: the real thing, shrunk. It is only drawn when it scrolls into view. */
export function TemplateThumb({ template, ratio = 0.8, from }: { template: TemplateSummary; ratio?: number; from?: string }) {
  const [near, setNear] = useState(false)
  const box = useNearby<HTMLDivElement>(() => setNear(true), !near, '300px')
  const { data } = useQuery({ ...templateQuery(template, from), enabled: near })
  return <div ref={box} className="thumb-frame" style={{ aspectRatio: ratio }}>{data && <Preview html={data.html} title={template.name} />}</div>
}

export function Preview({ html, title }: { html: string; title: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0)
  const [ready, setReady] = useState(false)
  const page = useMemo(() => withHead(html, policy('all') + TOP), [html])
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setScale(e!.contentRect.width / WIDTH))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  return (
    <div ref={box} style={{ position: 'absolute', inset: 0 }}>
      {scale > 0 && <iframe title={title} aria-hidden tabIndex={-1} sandbox="" srcDoc={page} onLoad={() => setReady(true)} style={{ width: WIDTH, height: `${100 / scale}%`, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0, pointerEvents: 'none', opacity: ready ? 1 : 0, transition: 'opacity .25s' }} />}
    </div>
  )
}
