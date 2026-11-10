import { useEffect, useMemo, useRef, useState } from 'react'
import { layoutDomain, nudgeDomain, type DomainLayout } from '../../model/diagram/domainLayout'
import { updateItem } from '../../model/core/ops'
import { useStore } from '../../model/core/store'
import { DomainSvg } from '../../render/DomainSvg'
import { commit, select, useLabels, useProject } from '../common/hooks'

/** Domain model as a class diagram: entities with attributes (world variables) and operations, labelled relationships; a hollow triangle points to the general entity (specialisation), a filled diamond to the whole (part). */
export function DomainDiagram() {
  const p = useProject()
  const labels = useLabels()
  const selected = useStore((s) => s.selected)
  const [auto, setAuto] = useState<DomainLayout | null>(null)
  const layout = useMemo(() => (auto ? nudgeDomain(auto, p) : null), [auto, p])
  const drag = useRef<{ id: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null)
  const scaleRef = useRef(1)
  const [err, setErr] = useState('')
  const [zoom, setZoom] = useState<'fit' | number>('fit')
  const box = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState(600)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setAvail(el.clientWidth))
    ro.observe(el)
    setAvail(el.clientWidth)
    return () => ro.disconnect()
  }, [layout])
  const sig = useMemo(() => JSON.stringify(Object.values(p.items).filter((i) => i.kind === 'entity' || i.kind === 'operation' || i.kind === 'relationship' || (i.kind === 'variable' && i.layer === 'domain')).map((i) => [i.id, i.title, i.rank, i.parent, (i as { from?: string }).from, (i as { entity?: string }).entity, (i as { post?: unknown }).post, (i as { pre?: unknown }).pre, (i as { to?: string }).to, (i as { type?: string }).type, (i as { states?: string[] }).states, (i as { relation?: string }).relation, (i as { ends?: unknown }).ends, (i as { reading?: string }).reading, (i as { part?: boolean }).part, (i as { many?: boolean }).many, (i as { min?: number }).min, (i as { max?: number }).max, (i as { unit?: string }).unit])), [p])
  useEffect(() => {
    let live = true
    layoutDomain(p, labels).then((l) => live && (setAuto(l), setErr('')), (e) => live && setErr(String(e)))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  useEffect(() => {
    const move = (e: MouseEvent) => {
      const d = drag.current
      if (!d) return
      const dx = (e.clientX - d.sx) / scaleRef.current, dy = (e.clientY - d.sy) / scaleRef.current
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 4) return
      d.moved = true
      commit((q) => updateItem(q, d.id, { nudge: { dx: Math.round(d.ox + dx), dy: Math.round(d.oy + dy) } }), 'drag:' + d.id)
    }
    const up = () => { drag.current = null }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
  }, [])
  if (err) return <p className="empty">Could not draw the diagram: {err}</p>
  if (!layout) return <p className="empty">Drawing the diagram…</p>
  if (!layout.boxes.length) return <p className="empty">Add entities to see the domain model diagram.</p>
  const fit = Math.min(1, Math.max(0.1, (avail - 2) / layout.width))
  const scale = zoom === 'fit' ? fit : zoom
  scaleRef.current = scale
  const nudged = Object.values(p.items).filter((i) => (i.kind === 'entity' || i.kind === 'relationship') && i.nudge)
  const onDown = (ev: React.MouseEvent, id: string) => {
    ev.stopPropagation()
    select(id)
    const it = p.items[id]
    if (!it || (it.kind !== 'entity' && it.kind !== 'relationship')) return
    const n = it.nudge
    drag.current = { id, sx: ev.clientX, sy: ev.clientY, ox: n?.dx ?? 0, oy: n?.dy ?? 0, moved: false }
  }
  const step = (f: number) => setZoom(Math.min(3, Math.max(0.1, +(scale * f).toFixed(2))))
  return (
    <div className="domain-diagram">
      <div className="toolbar">
        <button onClick={() => step(1 / 1.25)} title="Zoom out">−</button>
        <button onClick={() => step(1.25)} title="Zoom in">+</button>
        <button className={zoom === 'fit' ? 'on' : ''} onClick={() => setZoom('fit')}>Fit</button>
        <button className={zoom === 1 ? 'on' : ''} onClick={() => setZoom(1)}>Actual size</button>
        <span className="muted">{Math.round(scale * 100)}%</span>
        <button disabled={!nudged.length} title={nudged.length ? 'Put the boxes you moved by hand back at their automatic positions' : 'Nothing has been moved by hand'} onClick={() => commit((q) => nudged.reduce((n, i) => updateItem(n, i.id, { nudge: null }), q))}>Auto layout</button>
        <span className="hint">Attributes are the entity’s world variables; lines are relationships; a hollow triangle marks a specialisation, a diamond a part. Click an element to select it; add entities, relationships and variables in their tabs.</span>
      </div>
      <div className="stage" ref={box} style={{ overflow: 'auto', maxHeight: 'calc(100vh - 200px)' }}>
        <DomainSvg layout={layout} h={{ selected, scale, onBackground: () => select(null), onDown }} />
      </div>
    </div>
  )
}
