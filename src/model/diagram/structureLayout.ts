import type { ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk.bundled.js'
import { children, itemsOfKind } from '../project/tree'
import type { CsNode } from '../stpa/controlStructure'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'
import { CHAR_W, EdgeKind, EdgeRoute, hitsRect, Layout, MARGIN, NodeBox, Pt, SEP, wrap, wrapLabel } from './geometry'
import { deviceOf, labelWidth, placeDevices, placeLabels } from './placement'
import { routeSet } from './route'



/** ELK is ~1.6 MB: loaded on the first layout. */
let elkP: Promise<InstanceType<typeof import('elkjs/lib/elk.bundled.js').default>> | null = null
const elk = () => (elkP ??= import('elkjs/lib/elk.bundled.js').then((m) => new m.default()))

/** Auto-layout of the control structure hierarchy with ELK (layered, top = controllers). */
/** What the automatic layout depends on (not hand placement, text or status), to tell when to lay out again. */
export const structureKey = (p: Project): string => JSON.stringify([
  itemsOfKind(p, 'node').map((n) => [n.id, n.parent, n.rank, n.title, n.role, n.wide, n.tall]),
  ...(['ca', 'feedback', 'information'] as const).map((k) => itemsOfKind(p, k).map((c) => [c.id, c.from, c.to, c.title, c.rank])),
])

export async function layoutStructure(p: Project): Promise<Layout> {
  const nodes = itemsOfKind(p, 'node')
  const inTree = new Set(nodes.map((n) => n.id))
  const lines: Record<Id, string[]> = {}
  const minW: Record<Id, number> = {}, defW: Record<Id, number> = {}
  const compound = new Set(nodes.filter((n) => nodes.some((c) => c.parent === n.id)).map((n) => n.id))

  const build = (n: CsNode): ElkNode => {
    const title = n.title || '(unnamed)'
    const ls = wrap(title, 22)
    lines[n.id] = ls
    if (compound.has(n.id)) {
      minW[n.id] = Math.max(...ls.map((l) => l.length)) * CHAR_W + 32
      return {
        id: n.id,
        children: children(p, n.id, 'node').map(build),
        layoutOptions: { 'elk.padding': `[top=40,left=16,bottom=${16 + Math.max(0, n.tall)},right=16]`, 'elk.nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.minimum': `(${Math.max(...ls.map((l) => l.length)) * CHAR_W + 32 + Math.max(0, n.wide)},60)` },
      }
    }
    minW[n.id] = Math.max(Math.max(...ls.map((l) => l.length)) * CHAR_W + 28, (deg[n.id] ?? 0) * 30 + 40)
    defW[n.id] = Math.max(n.role === 'process' ? 320 : 120, minW[n.id])
    const w = Math.max(minW[n.id], defW[n.id] + n.wide)
    return { id: n.id, width: w, height: Math.max(30 + ls.length * 16, 2 * MARGIN + 10 + (infoDeg[n.id] ?? 0) * SEP) + Math.max(0, n.tall) }
  }
  const baseH = (id: Id, h: number) => { const n = p.items[id] as CsNode; return h - Math.max(0, n.tall) }
  const roots = children(p, null, 'node')
  // boxes grow with the number of arrows they carry (so parallel arrows get room); the controlled process starts wide
  const deg: Record<Id, number> = {}
  for (const e of [...itemsOfKind(p, 'ca'), ...itemsOfKind(p, 'feedback')]) { deg[e.from] = (deg[e.from] ?? 0) + 1; deg[e.to] = (deg[e.to] ?? 0) + 1 }

  // sideways arrows need room on the box sides to keep their distance
  const infoDeg: Record<Id, number> = {}
  for (const e of itemsOfKind(p, 'information')) { infoDeg[e.from] = (infoDeg[e.from] ?? 0) + 1; infoDeg[e.to] = (infoDeg[e.to] ?? 0) + 1 }

  const edges: ElkExtendedEdge[] = []
  const meta = new Map<string, { kind: EdgeKind; from: Id; to: Id; text: string; reversed: boolean; pairOf?: string }>()
  const isAnc = (a: Id, b: Id) => { let c = p.items[b]; while (c?.parent) { if (c.parent === a) return true; c = p.items[c.parent] } return false }
  const ok = (a: Id, b: Id) => inTree.has(a) && inTree.has(b) && a !== b && !isAnc(a, b) && !isAnc(b, a)
  const cas = itemsOfKind(p, 'ca').filter((c) => ok(c.from, c.to))
  const labelLines: Record<string, string[]> = {}
  const addEdge = (id: string, s: Id, t: Id, text: string) => {
    const ls = text ? wrapLabel(text, 26) : []
    labelLines[id] = ls
    edges.push({ id, sources: [s], targets: [t] } as ElkExtendedEdge)
  }
  for (const c of cas) {
    addEdge(c.id, c.from, c.to, c.title)
    meta.set(c.id, { kind: 'ca', from: c.from, to: c.to, text: c.title, reversed: false })
  }
  for (const f of itemsOfKind(p, 'feedback').filter((f) => ok(f.from, f.to))) {
    const pair = cas.find((c) => c.from === f.to && c.to === f.from)
    if (pair) meta.set(f.id, { kind: 'feedback', from: f.from, to: f.to, text: f.title, reversed: true, pairOf: pair.id })
    else {
      addEdge(f.id, f.to, f.from, f.title)
      meta.set(f.id, { kind: 'feedback', from: f.from, to: f.to, text: f.title, reversed: true })
    }
  }

  // information flows are not part of the vertical hierarchy: no ELK edge (it would stack the peers into separate layers)
  const infos = itemsOfKind(p, 'information').filter((f) => ok(f.from, f.to))
  for (const f of infos) meta.set(f.id, { kind: 'information', from: f.from, to: f.to, text: f.title, reversed: false })
  for (const f of infos) labelLines[f.id] = f.title ? wrapLabel(f.title, 26) : []

  const pairs: Record<string, number> = {}
  for (const m of meta.values()) { if (m.kind === 'information') continue; const k = [m.from, m.to].sort().join('|'); pairs[k] = (pairs[k] ?? 0) + 1 }

  const graph: ElkNode = {
    id: 'root',
    children: roots.map(build),
    edges,
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '50',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(Math.min(400, Math.max(80, ...Object.values(labelLines).map((l) => l.length * 13 + 40), ...Object.values(pairs).map((n) => n * 20 + 50)))),
      'elk.spacing.edgeNode': '24',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '14',
      'elk.layered.spacing.edgeNodeBetweenLayers': '24',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
    },
  }
  const res = await (await elk()).layout(graph)

  const out: Layout = { nodes: {}, edges: [], width: res.width ?? 0, height: res.height ?? 0 }
  const abs: Record<Id, Pt> = { root: { x: 0, y: 0 } }
  const walk = (n: ElkNode, ox: number, oy: number, depth: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0), y = oy + (c.y ?? 0)
      abs[c.id] = { x, y }
      out.nodes[c.id] = { id: c.id, x, y, w: c.width ?? 0, h: c.height ?? 0, compound: compound.has(c.id), depth, lines: lines[c.id], minW: minW[c.id] ?? 0, defW: defW[c.id] ?? minW[c.id] ?? 0, minH: baseH(c.id, c.height ?? 0) }
      walk(c, x, y, depth + 1)
    }
  }
  walk(res, 0, 0, 0)
  // ELK may stretch a compound beyond its content (e.g. to align layers); trim it to the children plus padding and extra height
  for (const n of Object.values(out.nodes).filter((q) => q.compound).sort((a, b) => b.depth - a.depth)) {
    const kids = children(p, n.id, 'node').map((k) => out.nodes[k.id]).filter(Boolean)
    if (!kids.length) continue
    const h = Math.max(60, Math.max(...kids.map((k) => k.y + k.h)) - n.y + 16 + Math.max(0, (p.items[n.id] as CsNode).tall))
    if (h < n.h) { n.h = h; n.minH = baseH(n.id, h) }
  }

  // connected boxes need vertical room for the arrow and its label: push everything below apart (growing compounds that straddle the cut)
  for (let it = 0; it < 60; it++) {
    let moved = false
    for (const [id, m] of meta) {
      const A = out.nodes[m.from], B = out.nodes[m.to]
      if (!A || !B || A.compound || B.compound || m.kind === 'information') continue
      const [up, lo] = A.y <= B.y ? [A, B] : [B, A]
      const gap = lo.y - (up.y + up.h)
      if (gap < -1) continue
      const need = 70 + 14 * Math.max(1, labelLines[id]?.length ?? 1) + (pairs[[m.from, m.to].sort().join('|')] - 1) * 20
      if (gap >= need) continue
      const cut = lo.y, delta = need - gap
      // compounds grow only if something inside them moves down
      const grow = new Set<Id>()
      for (const n of Object.values(out.nodes)) {
        if (n.y < cut - 0.5) continue
        for (let q = p.items[n.id]?.parent; q; q = p.items[q]?.parent ?? null) grow.add(q)
      }
      for (const n of Object.values(out.nodes)) {
        if (n.y >= cut - 0.5) n.y += delta
        else if (n.compound && grow.has(n.id) && n.y + n.h > cut + 0.5) { n.h += delta; n.minH += delta }
      }
      moved = true
    }
    if (!moved) break
  }
  // peers joined by information flows: bring them to one level when they are not already side by side, then leave room for the arrow between them
  const infoPairs = [...meta].filter(([, m]) => m.kind === 'information').map(([id, m]) => ({ id, A: out.nodes[m.from], B: out.nodes[m.to] })).filter((q) => q.A && q.B && !q.A.compound && !q.B.compound)
  for (const { A, B } of infoPairs) {
    if (A.y < B.y + B.h && B.y < A.y + A.h) continue
    const [hi, lo] = A.y <= B.y ? [A, B] : [B, A]
    const free = (n: NodeBox, y: number) => !Object.values(out.nodes).some((o) => o !== n && !o.compound && hitsRect({ x: n.x - 12, y, w: n.w + 24, h: n.h }, o))
    const sameParent = p.items[A.id]?.parent === p.items[B.id]?.parent
    if (sameParent && free(hi, lo.y)) hi.y = lo.y
    else if (sameParent && free(lo, hi.y)) lo.y = hi.y
  }
  for (let it = 0; it < 60; it++) {
    let moved = false
    for (const { id, A, B } of infoPairs) {
      if (!(A.y < B.y + B.h && B.y < A.y + A.h)) continue
      const [l, r] = A.x <= B.x ? [A, B] : [B, A]
      const gap = r.x - (l.x + l.w)
      const need = Math.max(90, 40 + Math.max(0, ...(labelLines[id] ?? []).map(labelWidth)))
      if (gap >= need) continue
      const cut = r.x, delta = need - gap
      const grow = new Set<Id>()
      for (const n of Object.values(out.nodes)) {
        if (n.x < cut - 0.5) continue
        for (let q = p.items[n.id]?.parent; q; q = p.items[q]?.parent ?? null) grow.add(q)
      }
      for (const n of Object.values(out.nodes)) {
        if (n.x >= cut - 0.5) n.x += delta
        else if (n.compound && grow.has(n.id) && n.x + n.w > cut + 0.5) n.w += delta
      }
      moved = true
    }
    if (!moved) break
  }
  const routes = new Map<string, EdgeRoute>()
  for (const [id, m] of meta) {
    if (out.nodes[m.from] && out.nodes[m.to]) routes.set(id, { id, kind: m.kind, from: m.from, to: m.to, points: [], text: m.text, label: null, device: null })
  }
  const dist = (e: EdgeRoute) => Math.abs(out.nodes[e.from].x - out.nodes[e.to].x) + Math.abs(out.nodes[e.from].y - out.nodes[e.to].y)
  const order = [...routes.values()].sort((x, y) => dist(x) - dist(y))
  const done = routeSet(out.nodes, order, new Map(), order.map((e) => e.id))
  for (const [id, pts] of done) routes.get(id)!.points = pts
  const devs = placeDevices([...routes.values()].flatMap((r) => { const d = deviceOf(p, r.id); return d ? [{ id: r.id, points: r.points, ...d }] : [] }), Object.values(out.nodes))
  const labs = placeLabels([...routes.values()].filter((r) => r.text).map((r) => ({ id: r.id, kind: r.kind, points: r.points, lines: labelLines[r.id] ?? wrapLabel(r.text, 26) })), Object.values(out.nodes), Object.values(devs))
  for (const r of routes.values()) { r.label = labs[r.id] ?? null; r.device = devs[r.id] ?? null }
  out.edges = [...routes.values()]
  return out
}


