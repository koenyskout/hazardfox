import type { Project } from '../project/item'
import type { Id } from '../base/ids'
import { Drawn, EdgeRoute, Layout, MARGIN, Pt } from './geometry'
import { children } from '../project/tree'
import { updateItem } from '../project/edit'
import type { Offset } from '../base/geometry'
import { bendRoute, routeSet, segHitsBox } from './route'
import { deviceOf, placeDevices, placeLabels } from './placement'


const cumulative = (p: Project, id: Id): Pt => {
  let dx = 0, dy = 0
  let c = p.items[id]
  while (c) {
    if (c.kind === 'node' && c.nudge) { dx += c.nudge.dx; dy += c.nudge.dy }
    c = c.parent ? p.items[c.parent] : (undefined as never)
  }
  return { x: dx, y: dy }
}

type Box = Layout['nodes'][Id]

/** The nodes moved by their own nudges and those of their ancestors. */
const nudged = (p: Project, l: Layout): Box[] =>
  Object.values(l.nodes).filter((n) => p.items[n.id]).map((n) => { const d = cumulative(p, n.id); return { ...n, x: n.x + d.x, y: n.y + d.y } })

/** A child moved out of its container makes the container grow; overlapping boxes are pushed apart (siblings only; descendants move along; in place). */
function settleBoxes(p: Project, nodes: Box[], box: Record<string, Box>) {
  const kidsOf = (id: Id | null) => children(p, id, 'node').map((k) => box[k.id]).filter(Boolean)
  const subtree = (n: Box): Box[] => [n, ...kidsOf(n.id).flatMap(subtree)]
  const pinned = (n: Box) => subtree(n).some((q) => { const it = p.items[q.id]; return it?.kind === 'node' && it.nudge })
  const groups: (Id | null)[] = [null, ...nodes.filter((q) => q.compound).map((q) => q.id)]
  const grow = () => {
    for (const n of [...nodes].filter((q) => q.compound).sort((x, y) => y.depth - x.depth)) {
      for (const c of kidsOf(n.id)) {
        const x0 = Math.min(n.x, c.x - 16), y0 = Math.min(n.y, c.y - 40), x1 = Math.max(n.x + n.w, c.x + c.w + 16), y1 = Math.max(n.y + n.h, c.y + c.h + 16)
        n.x = x0; n.y = y0; n.w = x1 - x0; n.h = y1 - y0
      }
    }
  }
  /** Moves one box of the first overlapping sibling pair; false when none overlap. */
  const pushApart = (): boolean => {
    for (const g of groups) {
      const ks = kidsOf(g)
      for (let a = 0; a < ks.length; a++) for (let b = a + 1; b < ks.length; b++) {
        const A = ks[a], B = ks[b]
        const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x), oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y)
        if (ox <= 0 || oy <= 0) continue
        const horiz = ox < oy
        // move the box that was not placed by hand (else the one further along the axis)
        const farB = horiz ? B.x + B.w / 2 >= A.x + A.w / 2 : B.y + B.h / 2 >= A.y + A.h / 2
        const mover = pinned(A) !== pinned(B) ? (pinned(A) ? B : A) : farB ? B : A
        const dir = mover === B ? (farB ? 1 : -1) : farB ? -1 : 1
        const d = (horiz ? ox : oy) + 20
        for (const q of subtree(mover)) { if (horiz) q.x += dir * d; else q.y += dir * d }
        return true
      }
    }
    return false
  }
  for (let i = 0; i < 100; i++) { grow(); if (!pushApart()) break }
}

const bendOf = (p: Project, id: Id): Offset | null => { const it = p.items[id]; return it && (it.kind === 'ca' || it.kind === 'feedback' || it.kind === 'information') ? it.bend : null }

/** A straight arrow slides sideways (vertical) or up/down (horizontal) with the bend offset, staying within both boxes. */
function slide(pts: Pt[], A: Box, B: Box, bend: Offset | null): Pt[] {
  if (!bend || pts.length !== 2) return pts
  if (Math.abs(pts[0].x - pts[1].x) < 1) {
    const lo = Math.max(A.x, B.x) + MARGIN, hi = Math.min(A.x + A.w, B.x + B.w) - MARGIN
    if (hi < lo) return pts
    const x = Math.max(lo, Math.min(hi, pts[0].x + bend.dx))
    return pts.map((q) => ({ ...q, x }))
  }
  if (Math.abs(pts[0].y - pts[1].y) < 1) {
    const lo = Math.max(A.y, B.y) + MARGIN, hi = Math.min(A.y + A.h, B.y + B.h) - MARGIN
    if (hi < lo) return pts
    const y = Math.max(lo, Math.min(hi, pts[0].y + bend.dy))
    return pts.map((q) => ({ ...q, y }))
  }
  return pts
}

/** Arrows whose ends did not move and that cross no box keep their route (with the bend); the others are routed anew. */
function reroute(p: Project, l: Layout, nodes: Box[], box: Record<string, Box>): EdgeRoute[] {
  const live = l.edges.filter((e) => p.items[e.id] && l.nodes[e.from] && l.nodes[e.to])
  const solid = nodes.filter((n) => !n.compound)
  const bent = (e: EdgeRoute, pts: Pt[]) => slide(bendRoute(pts, bendOf(p, e.id), box[e.from], box[e.to]), box[e.from], box[e.to], bendOf(p, e.id))
  const mv = (id: Id) => { const o = l.nodes[id], q = box[id]; return o.x !== q.x || o.y !== q.y || o.w !== q.w || o.h !== q.h }
  const base = new Map<string, Pt[]>()
  const dirty: EdgeRoute[] = []
  for (const e of live) {
    const pts = bent(e, e.points)
    const hits = pts.slice(1).some((q, i) => solid.some((n) => n.id !== e.from && n.id !== e.to && segHitsBox(pts[i], q, n)))
    if (mv(e.from) || mv(e.to) || hits) dirty.push(e); else base.set(e.id, pts)
  }
  const routed = routeSet(box, live, base, dirty.map((e) => e.id), (e, pts) => bent(e, pts))
  return live.map((e) => ({ ...e, points: routed.get(e.id) ?? base.get(e.id)! }))
}

/** Sensor / actuator pills and labels on their arrows (the router already keeps arrows apart, so no port or crossing post-processing); a hand-shifted label keeps its shift. */
function annotate(p: Project, nodes: Box[], edges: EdgeRoute[]): EdgeRoute[] {
  const devs = placeDevices(edges.flatMap((e) => { const d = deviceOf(p, e.id); return d ? [{ id: e.id, points: e.points, ...d }] : [] }), nodes)
  const labs = placeLabels(edges.filter((e) => e.label).map((e) => ({ id: e.id, kind: e.kind, points: e.points, lines: e.label!.lines })), nodes, Object.values(devs))
  return edges.map((e) => {
    const lab = labs[e.id]
    const it = p.items[e.id], sh = it && (it.kind === 'ca' || it.kind === 'feedback' || it.kind === 'information') ? it.labelShift : null
    return { ...e, device: devs[e.id] ?? null, label: lab ? (sh ? { ...lab, x: lab.x + sh.dx, y: lab.y + sh.dy } : lab) : null }
  })
}

/** The layout as drawn: the user's nudges and bends applied, boxes settled, arrows re-routed where needed, labels placed. */
export function applyOverrides(p: Project, l: Layout): Drawn {
  const nodes = nudged(p, l)
  const box = Object.fromEntries(nodes.map((n) => [n.id, n]))
  settleBoxes(p, nodes, box)
  const edges = annotate(p, nodes, reroute(p, l, nodes, box))
  const xs = [...nodes.flatMap((n) => [n.x, n.x + n.w]), ...edges.flatMap((e) => [...e.points.map((q) => q.x), ...(e.label ? [e.label.x, e.label.x + e.label.w] : [])])]
  const ys = [...nodes.flatMap((n) => [n.y, n.y + n.h]), ...edges.flatMap((e) => [...e.points.map((q) => q.y), ...(e.label ? [e.label.y, e.label.y + e.label.h] : [])])]
  const minX = Math.min(0, ...xs) - 20, minY = Math.min(0, ...ys) - 20
  return { nodes, edges, minX, minY, width: Math.max(1, ...xs) - minX + 20, height: Math.max(1, ...ys) - minY + 20 }
}

const isArrow = (i: Project['items'][Id]) => i.kind === 'ca' || i.kind === 'feedback' || i.kind === 'information'

/** Items the user placed by hand: arrows and labels moved (`arrows`), or also nodes nudged (`all`). */
export const manuallyPlaced = (p: Project, scope: 'arrows' | 'all'): Id[] =>
  Object.values(p.items).filter((i) => (isArrow(i) && (i as { bend?: unknown }).bend) || (isArrow(i) && (i as { labelShift?: unknown }).labelShift) || (scope === 'all' && i.kind === 'node' && i.nudge)).map((i) => i.id)

/** Puts what `manuallyPlaced` lists back to its automatic position. */
export function resetPlacement(p: Project, scope: 'arrows' | 'all'): Project {
  let n = p
  for (const id of manuallyPlaced(p, scope)) n = updateItem(n, id, p.items[id].kind === 'node' ? { nudge: null } : { bend: null, labelShift: null })
  return n
}
