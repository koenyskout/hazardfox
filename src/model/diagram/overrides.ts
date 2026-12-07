import type { Project } from '../project/item'
import type { Id } from '../base/ids'
import { Drawn, EdgeRoute, Layout, MARGIN, Pt } from './geometry'
import { children } from '../project/tree'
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

export function applyOverrides(p: Project, l: Layout): Drawn {
  const nodes = Object.values(l.nodes)
    .filter((n) => p.items[n.id])
    .map((n) => { const d = cumulative(p, n.id); return { ...n, x: n.x + d.x, y: n.y + d.y } })
  const box = Object.fromEntries(nodes.map((n) => [n.id, n]))
  // a child moved out of its container makes the container grow; overlapping boxes are pushed apart (siblings only; descendants move along)
  const kidsOf = (id: Id | null) => children(p, id, 'node').map((k) => box[k.id]).filter(Boolean)
  const subtree = (n: (typeof nodes)[number]): (typeof nodes)[number][] => [n, ...kidsOf(n.id).flatMap(subtree)]
  const pinned = (n: (typeof nodes)[number]) => subtree(n).some((q) => { const it = p.items[q.id]; return it?.kind === 'node' && it.nudge })
  const groups: (Id | null)[] = [null, ...nodes.filter((q) => q.compound).map((q) => q.id)]
  for (let it = 0; it < 100; it++) {
    for (const n of [...nodes].filter((q) => q.compound).sort((x, y) => y.depth - x.depth)) {
      for (const c of kidsOf(n.id)) {
        const x0 = Math.min(n.x, c.x - 16), y0 = Math.min(n.y, c.y - 40), x1 = Math.max(n.x + n.w, c.x + c.w + 16), y1 = Math.max(n.y + n.h, c.y + c.h + 16)
        n.x = x0; n.y = y0; n.w = x1 - x0; n.h = y1 - y0
      }
    }
    let moved = false
    for (const g of groups) {
      const ks = kidsOf(g)
      for (let a = 0; a < ks.length && !moved; a++) for (let b = a + 1; b < ks.length && !moved; b++) {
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
        moved = true
      }
    }
    if (!moved) break
  }
  const live = l.edges.filter((e) => p.items[e.id] && l.nodes[e.from] && l.nodes[e.to])
  /** A straight arrow slides sideways (vertical) or up/down (horizontal) with the bend offset, staying within both boxes. */
  const slide = (pts: Pt[], e: EdgeRoute, bend: Offset | null): Pt[] => {
    if (!bend || pts.length !== 2) return pts
    const A = box[e.from], B = box[e.to]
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
  const solid = nodes.filter((n) => !n.compound)
  const bendOf = (e: EdgeRoute) => { const it = p.items[e.id]; return it && (it.kind === 'ca' || it.kind === 'feedback' || it.kind === 'information') ? it.bend : null }
  const base = new Map<string, Pt[]>()
  const dirty: EdgeRoute[] = []
  for (const e of live) {
    const pts = slide(bendRoute(e.points, bendOf(e), box[e.from], box[e.to]), e, bendOf(e))
    const hits = pts.slice(1).some((q, i) => solid.some((n) => n.id !== e.from && n.id !== e.to && segHitsBox(pts[i], q, n)))
    const mv = (id: Id) => { const o = l.nodes[id], q = box[id]; return o.x !== q.x || o.y !== q.y || o.w !== q.w || o.h !== q.h }
    if (mv(e.from) || mv(e.to) || hits) dirty.push(e); else base.set(e.id, pts)
  }
  const routed = routeSet(box, live, base, dirty.map((e) => e.id), (e, pts) => slide(bendRoute(pts, bendOf(e), box[e.from], box[e.to]), e, bendOf(e)))
  const edges = live.map((e) => ({ ...e, points: routed.get(e.id) ?? base.get(e.id)! }))
  // the router already keeps arrows apart, so no port/crossing post-processing here
  const devs = placeDevices(edges.flatMap((e) => { const d = deviceOf(p, e.id); return d ? [{ id: e.id, points: e.points, ...d }] : [] }), nodes)
  const labs = placeLabels(edges.filter((e) => e.label).map((e) => ({ id: e.id, kind: e.kind, points: e.points, lines: e.label!.lines })), nodes, Object.values(devs))
  edges.forEach((e, i) => {
    const lab = labs[e.id]
    const it = p.items[e.id], sh = it && (it.kind === 'ca' || it.kind === 'feedback' || it.kind === 'information') ? it.labelShift : null
    edges[i] = { ...e, device: devs[e.id] ?? null, label: lab ? (sh ? { ...lab, x: lab.x + sh.dx, y: lab.y + sh.dy } : lab) : null }
  })
  const xs = [...nodes.flatMap((n) => [n.x, n.x + n.w]), ...edges.flatMap((e) => [...e.points.map((q) => q.x), ...(e.label ? [e.label.x, e.label.x + e.label.w] : [])])]
  const ys = [...nodes.flatMap((n) => [n.y, n.y + n.h]), ...edges.flatMap((e) => [...e.points.map((q) => q.y), ...(e.label ? [e.label.y, e.label.y + e.label.h] : [])])]
  const minX = Math.min(0, ...xs) - 20, minY = Math.min(0, ...ys) - 20
  return { nodes, edges, minX, minY, width: Math.max(1, ...xs) - minX + 20, height: Math.max(1, ...ys) - minY + 20 }
}

