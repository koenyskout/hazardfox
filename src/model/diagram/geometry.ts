import type { Id } from '../base/ids'

export interface Pt { x: number; y: number }

/** Control actions and feedback run vertically (top / bottom of the boxes), information between controllers horizontally (left / right). */
export type EdgeKind = 'ca' | 'feedback' | 'information'

export interface NodeBox { id: Id; x: number; y: number; w: number; h: number; compound: boolean; depth: number; lines: string[]; minW: number; defW: number; minH: number }

export interface EdgeRoute {
  id: Id
  kind: EdgeKind
  from: Id
  to: Id
  /** Polyline in drawing direction (from → to). */
  points: Pt[]
  label: { x: number; y: number; w: number; h: number; lines: string[] } | null
  /** Sensor / actuator pill sitting on the arrow. */
  device: { x: number; y: number; w: number; h: number; name: string; kind: 'sensor' | 'actuator' } | null
  text: string
}

export interface Layout { nodes: Record<Id, NodeBox>; edges: EdgeRoute[]; width: number; height: number }

export interface Drawn { nodes: NodeBox[]; edges: EdgeRoute[]; width: number; height: number; minX: number; minY: number }

export type Rect = { x: number; y: number; w: number; h: number }

/** Minimum distance between parallel arrows on one side of a box, and between an arrow and the corner of its box. */
export const SEP = 20

export const MARGIN = 16

export const CHAR_W = 7.2

export const hitsRect = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

export const segHits = (p: Pt, q: Pt, r: Rect) => hitsRect({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) }, r)

export const wrap = (text: string, max: number): string[] => {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w } else cur = cur ? cur + ' ' + w : w
  }
  if (cur) lines.push(cur)
  return lines.length ? lines.slice(0, 3) : ['']
}

/** Wrap on commas / spaces into lines of about `max` chars (no line cap, unlike node titles). */
export const wrapLabel = (text: string, max: number): string[] => {
  const lines: string[] = []
  let cur = ''
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w } else cur = cur ? cur + ' ' + w : w
  }
  if (cur) lines.push(cur)
  return lines
}

/** Point at fraction t of the polyline's length. */
export function pointAt(pts: Pt[], t: number): Pt {
  const len = pts.slice(1).map((q, i) => Math.hypot(q.x - pts[i].x, q.y - pts[i].y))
  let d = t * len.reduce((a, b) => a + b, 0)
  for (let i = 0; i < len.length; i++) {
    if (d <= len[i] || i === len.length - 1) { const f = len[i] ? Math.min(1, d / len[i]) : 0; return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * f, y: pts[i].y + (pts[i + 1].y - pts[i].y) * f } }
    d -= len[i]
  }
  return pts[0]
}

/** Thin slanted leader from a label to its arrow (never axis-aligned, so it cannot be mistaken for an arrow), or null when the label touches the arrow. */
export function labelLeader(label: { x: number; y: number; w: number; h: number }, pts: Pt[]): { from: Pt; to: Pt } | null {
  const cx = label.x + label.w / 2, cy = label.y + label.h / 2
  let best: { q: Pt; d: number; a: Pt; b: Pt } | null = null
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2))
    for (let k = 0; k <= n; k++) {
      const q = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }
      const d = Math.hypot(q.x - cx, q.y - cy)
      if (!best || d < best.d) best = { q, d, a, b }
    }
  }
  if (!best) return null
  // aim a little along the arrow so the line is always slanted (never parallel to or confusable with other arrows)
  const { a, b } = best
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len
  const at = (dir: number) => { const u = (best.q.x - a.x) * ux + (best.q.y - a.y) * uy + dir * 12; return u >= 0 && u <= len ? { x: a.x + ux * u, y: a.y + uy * u } : null }
  const q = at(1) ?? at(-1) ?? best.q
  const dx = q.x - cx, dy = q.y - cy
  // leave the label box at the middle of the side facing the arrow
  const side = Math.abs(dx) > label.w / 2
  const from = side ? { x: cx + Math.sign(dx) * label.w / 2, y: cy } : { x: cx, y: cy + Math.sign(dy) * label.h / 2 }
  if (Math.hypot(q.x - from.x, q.y - from.y) < 5 || (side ? Math.abs(dx) <= label.w / 2 : Math.abs(dy) <= label.h / 2)) return null
  return { from, to: q }
}
