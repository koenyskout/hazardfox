import { EdgeRoute, MARGIN, NodeBox, Pt, SEP } from './geometry'
import type { Offset } from '../base/geometry'
import type { Id } from '../base/ids'


/** Obstacle-aware orthogonal router for arrows re-routed after elements moved. */
export interface Box { id: string; x: number; y: number; w: number; h: number }
export interface Seg { a: Pt; b: Pt }
/** An arrow end already sitting on a box side (so new ports keep their distance). */
export interface Used { box: string; y: number; x: number }

const BEND = 40, CROSS = 400, PARALLEL = 600, USED = 500, UNNATURAL = 120

class Heap {
  private h: { k: number; v: number }[] = []
  get size() { return this.h.length }
  push(k: number, v: number) {
    const h = this.h
    h.push({ k, v })
    for (let i = h.length - 1; i > 0;) { const p = (i - 1) >> 1; if (h[p].k <= h[i].k) break; [h[p], h[i]] = [h[i], h[p]]; i = p }
  }
  pop() {
    const h = this.h, top = h[0], last = h.pop()!
    if (h.length) {
      h[0] = last
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1
        let m = i
        if (l < h.length && h[l].k < h[m].k) m = l
        if (r < h.length && h[r].k < h[m].k) m = r
        if (m === i) break
        ;[h[m], h[i]] = [h[i], h[m]]; i = m
      }
    }
    return top
  }
}

const uniq = (v: number[]) => [...new Set(v.map((q) => Math.round(q)))].sort((a, b) => a - b)

/**
 * Route from `a` to `b`. Arrows leave and arrive vertically, on the top or bottom edge, never at a side. `pref` is the natural direction
 * (control actions go down: leave the bottom, arrive at the top; feedback goes up); the opposite sides are allowed at a penalty.
 * Avoids all `boxes`, keeps `sep` from other arrows' parallel segments, prefers few bends and few crossings. Null if nothing is found.
 */
export function routeAround(a: Box, b: Box, pref: 'down' | 'up', boxes: Box[], segs: Seg[], used: Used[], sep: number, margin: number): Pt[] | null {
  const ports = (n: Box) => {
    const out: number[] = []
    for (let x = n.x + margin; x <= n.x + n.w - margin + 0.01; x += 10) out.push(x)
    out.push(n.x + n.w - margin)
    return uniq(out)
  }
  const pa = ports(a), pb = ports(b)
  const gap = margin
  const aTop = Math.round(a.y), aBot = Math.round(a.y + a.h), bTop = Math.round(b.y), bBot = Math.round(b.y + b.h)
  const xs = uniq([...boxes.flatMap((n) => [n.x - gap, n.x - gap - sep, n.x + n.w + gap, n.x + n.w + gap + sep]), ...pa, ...pb])
  const ys = uniq([...boxes.flatMap((n) => [n.y - gap, n.y - gap - sep, n.y + n.h + gap, n.y + n.h + gap + sep]), aTop, aBot, bTop, bBot])
  const xi = new Map(xs.map((v, i) => [v, i])), yi = new Map(ys.map((v, i) => [v, i]))
  const NX = xs.length, NY = ys.length
  const solid = boxes.map((n) => ({ x0: n.x - 0.5, x1: n.x + n.w + 0.5, y0: n.y - 0.5, y1: n.y + n.h + 0.5, id: n.id }))
  const blocked = (x0: number, y0: number, x1: number, y1: number, skip: string | null) => {
    const lx = Math.min(x0, x1), hx = Math.max(x0, x1), ly = Math.min(y0, y1), hy = Math.max(y0, y1)
    return solid.some((r) => r.id !== skip && hx > r.x0 && lx < r.x1 && hy > r.y0 && ly < r.y1)
  }
  const stepCost = (x0: number, y0: number, x1: number, y1: number) => {
    const horiz = y0 === y1
    let c = Math.abs(x1 - x0) + Math.abs(y1 - y0)
    const lo = horiz ? Math.min(x0, x1) : Math.min(y0, y1), hi = horiz ? Math.max(x0, x1) : Math.max(y0, y1)
    for (const s of segs) {
      const sh = Math.abs(s.a.y - s.b.y) < 1, sv = Math.abs(s.a.x - s.b.x) < 1
      if (horiz && sh) {
        if (Math.abs(s.a.y - y0) < sep - 1 && Math.min(hi, Math.max(s.a.x, s.b.x)) - Math.max(lo, Math.min(s.a.x, s.b.x)) > 2) c += PARALLEL
      } else if (!horiz && sv) {
        if (Math.abs(s.a.x - x0) < sep - 1 && Math.min(hi, Math.max(s.a.y, s.b.y)) - Math.max(lo, Math.min(s.a.y, s.b.y)) > 2) c += PARALLEL
      } else if (horiz && sv) {
        if (s.a.x > lo + 0.5 && s.a.x < hi - 0.5 && y0 > Math.min(s.a.y, s.b.y) + 0.5 && y0 < Math.max(s.a.y, s.b.y) - 0.5) c += CROSS
      } else if (!horiz && sh) {
        if (s.a.y > lo + 0.5 && s.a.y < hi - 0.5 && x0 > Math.min(s.a.x, s.b.x) + 0.5 && x0 < Math.max(s.a.x, s.b.x) - 0.5) c += CROSS
      }
    }
    return c
  }
  const portCost = (n: Box, y: number, x: number) => {
    let c = Math.abs(x - (n.x + n.w / 2)) * 0.1
    for (const u of used) if (u.box === n.id && Math.abs(u.y - y) < 1 && Math.abs(u.x - x) < sep - 1) c += USED
    return c
  }
  // state = (ix, iy, d) with d: 0 +x, 1 -x, 2 +y (down), 3 -y (up)
  const idx = (ix: number, iy: number, d: number) => (iy * NX + ix) * 4 + d
  const dist = new Map<number, number>(), prev = new Map<number, number>()
  const heap = new Heap()
  const tx0 = b.x + margin, tx1 = b.x + b.w - margin
  const hOf = (x: number, y: number) => Math.max(0, tx0 - x, x - tx1) + Math.min(Math.abs(y - bTop), Math.abs(y - bBot))
  const startOf = new Map<number, Pt>()
  const natural = pref === 'down' ? 2 : 3
  for (const [ya, nd] of [[aBot, 2], [aTop, 3]] as const) {
    const iy = yi.get(ya)! + (nd === 2 ? 1 : -1)
    if (iy < 0 || iy >= NY) continue
    const y1 = ys[iy], pen = nd === natural ? 0 : UNNATURAL
    for (const x of pa) {
      const ix = xi.get(Math.round(x))!
      if (blocked(x, ya, x, y1, a.id)) continue
      const c = pen + portCost(a, ya, x) + stepCost(x, ya, x, y1)
      const s = idx(ix, iy, nd)
      if (c < (dist.get(s) ?? Infinity)) { dist.set(s, c); startOf.set(s, { x, y: ya }); heap.push(c + hOf(x, y1), s) }
    }
  }
  const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1]
  let best: { cost: number; state: number; x: number; y: number } | null = null
  let n = 0
  while (heap.size && n++ < 80000) {
    const { k, v } = heap.pop()
    if (best && k >= best.cost) break
    const d = v % 4, cell = (v - d) / 4, ix = cell % NX, iy = (cell - ix) / NX
    const g = dist.get(v)!
    if (k - hOf(xs[ix], ys[iy]) > g + 1e-6) continue
    for (let nd = 0; nd < 4; nd++) {
      if ((nd ^ 1) === d && nd !== d) continue
      const jx = ix + DX[nd], jy = iy + DY[nd]
      if (jx < 0 || jx >= NX || jy < 0 || jy >= NY) continue
      const x0 = xs[ix], y0 = ys[iy], x1 = xs[jx], y1 = ys[jy]
      const last = ((nd === 2 && y1 === bTop) || (nd === 3 && y1 === bBot)) && x1 >= tx0 - 0.5 && x1 <= tx1 + 0.5
      if (blocked(x0, y0, x1, y1, last ? b.id : null)) continue
      let c = g + stepCost(x0, y0, x1, y1) + (nd === d ? 0 : BEND)
      if (last) {
        c += portCost(b, y1, x1) + (nd === natural ? 0 : UNNATURAL)
        if (!best || c < best.cost) best = { cost: c, state: v, x: x1, y: y1 }
        continue
      }
      const s = idx(jx, jy, nd)
      if (c < (dist.get(s) ?? Infinity)) { dist.set(s, c); prev.set(s, v); heap.push(c + hOf(x1, y1), s) }
    }
  }
  if (!best) return null
  const pts: Pt[] = [{ x: best.x, y: best.y }]
  let s: number | undefined = best.state
  while (s !== undefined) {
    const d = s % 4, cell = (s - d) / 4, ix = cell % NX, iy = (cell - ix) / NX
    pts.push({ x: xs[ix], y: ys[iy] })
    const st = startOf.get(s)
    if (st) { pts.push(st); break }
    s = prev.get(s)
  }
  pts.reverse()
  const out: Pt[] = []
  for (const q of pts) {
    const m = out.length
    if (m && Math.abs(out[m - 1].x - q.x) < 0.5 && Math.abs(out[m - 1].y - q.y) < 0.5) continue
    if (m >= 2 && ((Math.abs(out[m - 2].x - out[m - 1].x) < 0.5 && Math.abs(out[m - 1].x - q.x) < 0.5) || (Math.abs(out[m - 2].y - out[m - 1].y) < 0.5 && Math.abs(out[m - 1].y - q.y) < 0.5))) out[m - 1] = q
    else out.push(q)
  }
  return out.length >= 2 ? out : null
}

/**
 * Route that obeys the drawing convention: a control action leaves the bottom of `a` and arrives at the top of `b`,
 * feedback leaves the top of `a` and arrives at the bottom of `b` (`up` mirrors everything vertically).
 * Straight when the boxes share enough width, else one jog; when `b` is not below `a`, around the outside.
 */
const routeVertical = (a: NodeBox, b: NodeBox, up: boolean, slot: number): Pt[] => {
  const f = (n: NodeBox): NodeBox => (up ? { ...n, y: -(n.y + n.h) } : n)
  const A = f(a), B = f(b)
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const ya = A.y + A.h, yb = B.y
  let pts: Pt[]
  const lo = Math.max(A.x, B.x), hi = Math.min(A.x + A.w, B.x + B.w)
  if (yb - ya >= 40) {
    if (hi - lo >= 2 * MARGIN) {
      const x = clamp((lo + hi) / 2 + slot, lo + MARGIN, hi - MARGIN)
      pts = [{ x, y: ya }, { x, y: yb }]
    } else {
      const xa = clamp(B.x + B.w / 2 + slot, A.x + MARGIN, A.x + A.w - MARGIN), xb = clamp(A.x + A.w / 2 + slot, B.x + MARGIN, B.x + B.w - MARGIN)
      const ym = (ya + yb) / 2 + slot
      pts = [{ x: xa, y: ya }, { x: xa, y: ym }, { x: xb, y: ym }, { x: xb, y: yb }]
    }
  } else {
    const xa = clamp(A.x + A.w / 2 + slot, A.x + MARGIN, A.x + A.w - MARGIN), xb = clamp(B.x + B.w / 2 + slot, B.x + MARGIN, B.x + B.w - MARGIN)
    const right = Math.max(A.x + A.w, B.x + B.w) + 30, left = Math.min(A.x, B.x) - 30
    const xo = Math.abs(xa - right) + Math.abs(xb - right) <= Math.abs(xa - left) + Math.abs(xb - left) ? right : left
    pts = [{ x: xa, y: ya }, { x: xa, y: ya + 24 }, { x: xo, y: ya + 24 }, { x: xo, y: yb - 24 }, { x: xb, y: yb - 24 }, { x: xb, y: yb }]
  }
  return up ? pts.map((q) => ({ x: q.x, y: -q.y })) : pts
}

/**
 * Dragging a route shifts its inner corners; the end points slide along their box side so every segment stays horizontal or vertical
 * (the end point stops at the box margin and the corner follows it).
 */
export const bendRoute = (pts: Pt[], bend: Offset | null, a: NodeBox, b: NodeBox): Pt[] => {
  if (!bend || pts.length < 3) return pts
  const n = pts.length
  const out = pts.map((q, i) => (i > 0 && i < n - 1 ? { x: q.x + bend.dx, y: q.y + bend.dy } : { ...q }))
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  for (const [i, j, box] of [[0, 1, a], [n - 1, n - 2, b]] as const) {
    if (!box) continue
    if (Math.abs(pts[i].x - pts[j].x) < 1) { const x = clamp(pts[i].x + bend.dx, box.x + MARGIN, box.x + box.w - MARGIN); out[i].x = x; out[j].x = x }
    else { const y = clamp(pts[i].y + bend.dy, box.y + MARGIN, box.y + box.h - MARGIN); out[i].y = y; out[j].y = y }
  }
  return out
}

/** Apply stored manual nudges / bends to the auto layout. */
/** Route `todo` (ids in order) between `box`es with the obstacle-aware router; `fixed` routes stay put and are avoided. A few rip-up passes reduce the order dependence. */
export function routeSet(box: Record<Id, NodeBox>, edges: EdgeRoute[], fixed: Map<string, Pt[]>, todo: string[], finish: (e: EdgeRoute, pts: Pt[]) => Pt[] = (_, q) => q): Map<string, Pt[]> {
  const solid = Object.values(box).filter((n) => !n.compound)
  const byId = new Map(edges.map((e) => [e.id, e]))
  const segsOf = (pts: Pt[]) => pts.slice(1).map((q, i) => ({ a: pts[i], b: q }))
  const routed = new Map<string, Pt[]>()
  const pass = (id: string) => {
    const e = byId.get(id)!
    const others = [...fixed, ...routed].filter(([k]) => k !== id)
    const us: Used[] = []
    for (const [k, v] of others) { const o = byId.get(k); if (o) us.push({ box: o.from, y: v[0].y, x: v[0].x }, { box: o.to, y: v[v.length - 1].y, x: v[v.length - 1].x }) }
    const segs = others.flatMap(([, v]) => segsOf(v))
    let pts: Pt[]
    if (e.kind === 'information') {
      // sideways arrows: route in transposed coordinates, where left / right become top / bottom
      const T = (n: NodeBox): NodeBox => ({ ...n, x: n.y, y: n.x, w: n.h, h: n.w })
      const tp = (q: Pt): Pt => ({ x: q.y, y: q.x })
      const left = box[e.to].x + box[e.to].w / 2 < box[e.from].x + box[e.from].w / 2
      const t = routeAround(T(box[e.from]), T(box[e.to]), left ? 'up' : 'down', solid.map(T), segs.map((s) => ({ a: tp(s.a), b: tp(s.b) })), us.map((u) => ({ box: u.box, x: u.y, y: u.x })), SEP, MARGIN)
      pts = t ? t.map(tp) : routeVertical(T(box[e.from]), T(box[e.to]), left, 0).map(tp)
    } else {
      const pref = e.kind === 'feedback' ? 'up' : 'down'
      pts = routeAround(box[e.from], box[e.to], pref, solid, segs, us, SEP, MARGIN) ?? routeVertical(box[e.from], box[e.to], pref === 'up', 0)
    }
    routed.set(id, finish(e, pts))
  }
  for (const id of todo) pass(id)
  if (todo.length > 1) for (let r = 0; r < 2; r++) for (const id of todo) pass(id)
  return routed
}

export function segHitsBox(a: Pt, b: Pt, n: { x: number; y: number; w: number; h: number }) {
  return Math.max(a.x, b.x) > n.x + 0.5 && Math.min(a.x, b.x) < n.x + n.w - 0.5 && Math.max(a.y, b.y) > n.y + 0.5 && Math.min(a.y, b.y) < n.y + n.h - 0.5
}

