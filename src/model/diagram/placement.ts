import type { Id } from '../base/ids'
import { EdgeKind, EdgeRoute, hitsRect, NodeBox, pointAt, Pt, Rect, segHits } from './geometry'
import type { Project } from '../project/item'

/**
 * Put every label beside one of its edge's segments (control actions left/above, feedback right/below, they run in pairs),
 * avoiding boxes, other labels and other edges: the candidate with the lowest penalty wins.
 */
let measureCtx: CanvasRenderingContext2D | null | undefined

/** Rendered width of an arrow-label line (11px Helvetica); estimated where there is no canvas. */
export const labelWidth = (l: string): number => {
  if (measureCtx === undefined) {
    try { measureCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d'); if (measureCtx) measureCtx.font = 'italic 11px Helvetica, Arial, sans-serif' } catch { measureCtx = null }
  }
  return measureCtx ? measureCtx.measureText(l).width : l.length * 6.2
}

export const placeLabels = (items: { id: Id; kind: EdgeKind; points: Pt[]; lines: string[] }[], nodes: NodeBox[], blocks: Rect[] = []): Record<Id, Rect & { lines: string[] }> => {
  const out: Record<Id, Rect & { lines: string[] }> = {}
  const byLines = [...items].sort((x, y) => y.lines.length - x.lines.length)
  for (const it of [...byLines, ...byLines]) {
    if (!it.lines.length) continue
    const placed: Rect[] = [...blocks, ...Object.entries(out).filter(([k]) => k !== it.id).map(([, v]) => v)]
    const w = Math.max(...it.lines.map(labelWidth)) + 10, h = it.lines.length * 13 + 4
    const segs = it.points.slice(1).map((q, i) => ({ a: it.points[i], b: q })).map((sg) => ({ ...sg, len: Math.abs(sg.a.x - sg.b.x) + Math.abs(sg.a.y - sg.b.y) }))
    const order = [...segs].sort((x, y) => y.len - x.len)
    let best: (Rect & { score: number }) | null = null
    order.forEach((sg, si) => {
      const vertical = Math.abs(sg.a.x - sg.b.x) < 1
      // preferred: centred on the line (the white label background interrupts it)
      for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
        const mx = sg.a.x + (sg.b.x - sg.a.x) * t, my = sg.a.y + (sg.b.y - sg.a.y) * t
        const r: Rect = { x: mx - w / 2, y: my - h / 2, w, h }
        const pad = { x: r.x - 2, y: r.y - 2, w: w + 4, h: h + 4 }
        let score = si * 3 + Math.abs(t - 0.5) * 4 + ((vertical ? sg.len < h + 16 : sg.len < w + 16) ? 25 : 0)
        score += nodes.filter((n) => hitsRect(pad, n)).length * 100 + placed.filter((q) => hitsRect(pad, q)).length * 100
        for (const o of items) if (o !== it) for (let i = 1; i < o.points.length; i++) if (segHits(o.points[i - 1], o.points[i], pad)) score += 15
        // the line's own other segments must not run under the label
        for (let i = 1; i < it.points.length; i++) if (it.points[i - 1] !== sg.a && segHits(it.points[i - 1], it.points[i], pad)) score += 10
        if (!best || score < best.score) best = { ...r, score }
      }
      for (const side of it.kind === 'ca' ? [-1, 1] : [1, -1]) {
        for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.12, 0.88]) for (const gap of [6, 16, 28, 44, 70, 110, 170]) for (const sh of [0, -1, 1]) {
          const mx = sg.a.x + (sg.b.x - sg.a.x) * t + (vertical ? 0 : sh * w * 0.6), my = sg.a.y + (sg.b.y - sg.a.y) * t + (vertical ? sh * h * 0.7 : 0)
          const r: Rect = vertical ? { x: side < 0 ? mx - w - gap : mx + gap, y: my - h / 2, w, h } : { x: mx - w / 2, y: side < 0 ? my - h - 3 : my + 3, w, h }
          const pad = { x: r.x - 2, y: r.y - 2, w: w + 4, h: h + 4 }
          let score = 12 + si * 3 + Math.abs(t - 0.5) * 4 + (side === (it.kind === 'ca' ? -1 : 1) ? 0 : 2) + (gap > 6 ? 3 + gap / 10 : 0) + Math.abs(sh) * 2 + (sg.len < h + 10 && vertical ? 20 : 0)
          score += nodes.filter((n) => hitsRect(pad, n)).length * 100 + placed.filter((q) => hitsRect(pad, q)).length * 100
          for (const o of items) if (o !== it) for (let i = 1; i < o.points.length; i++) if (segHits(o.points[i - 1], o.points[i], pad)) score += 15
          if (!best || score < best.score) best = { ...r, score }
        }
      }
    })
    const r = best ?? { x: 0, y: 0, w, h }
    out[it.id] = { x: r.x, y: r.y, w, h, lines: it.lines }
  }
  return out
}

type Device = NonNullable<EdgeRoute['device']>

/** The sensor / actuator name of an arrow, if any. */
export const deviceOf = (p: Project, id: Id): { name: string; kind: Device['kind'] } | null => {
  const it = p.items[id]
  if (it?.kind === 'ca' && it.actuator) return { name: it.actuator, kind: 'actuator' }
  if (it?.kind === 'feedback' && it.sensor) return { name: it.sensor, kind: 'sensor' }
  return null
}

/** Sit each sensor / actuator pill on its arrow (actuators near the process, sensors near its origin), staggered so pills of parallel arrows do not collide. */
export const placeDevices = (items: { id: Id; points: Pt[]; name: string; kind: Device['kind'] }[], nodes: NodeBox[]): Record<Id, Device> => {
  const out: Record<Id, Device> = {}
  const placed: Rect[] = []
  for (const it of items) {
    if (it.points.length < 2) continue
    const w = it.name.length * 5.8 + 18, h = 16
    const pref = it.kind === 'actuator' ? 0.75 : 0.25
    let best: (Rect & { score: number }) | null = null
    for (let k = 0; k <= 16; k++) {
      for (const sgn of k ? [1, -1] : [1]) {
        const t = pref + sgn * k * 0.05
        if (t < 0.06 || t > 0.94) continue
        const c = pointAt(it.points, t)
        const r: Rect = { x: c.x - w / 2, y: c.y - h / 2, w, h }
        const pad = { x: r.x - 3, y: r.y - 2, w: w + 6, h: h + 4 }
        let score = k * 2 + nodes.filter((n) => hitsRect(pad, n)).length * 100 + placed.filter((q) => hitsRect(pad, q)).length * 100
        let own = 0
        for (let i = 1; i < it.points.length; i++) if (segHits(it.points[i - 1], it.points[i], pad)) own++
        if (own > 1) score += 20
        for (const o of items) if (o !== it) for (let i = 1; i < o.points.length; i++) if (segHits(o.points[i - 1], o.points[i], pad)) score += 6
        if (!best || score < best.score) best = { ...r, score }
      }
    }
    if (!best) continue
    placed.push(best)
    out[it.id] = { x: best.x, y: best.y, w, h, name: it.name, kind: it.kind }
  }
  return out
}
