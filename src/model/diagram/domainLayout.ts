import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk.bundled.js'
import { clusterStructs, manyEntity, predicateOf, structPath, variablesIn } from '../domain/relations'
import { variableName } from '../domain/names'
import type { Pt } from './geometry'
import { itemsOfKind } from '../project/tree'
import { computedOf, structOf, type Variable } from '../domain/variable'
import type { EntityRelation } from '../domain/entity'
import type { Project } from '../project/item'
import type { Id, Labels } from '../base/ids'
import { describeStates } from '../types/typeSpec'



/** In a before/after comparison: `add` is new, `del` is gone, `chg` is a changed value. */
type DiffMark = 'add' | 'del' | 'chg'
export interface DomainBox { assoc?: boolean; /** entity only: '*' (several instances) or '1' (one) */ mult?: '1' | '*'; /** an instance a rule says must not exist (drawn red, dashed, crossed out) */ forbidden?: boolean; mark?: DiffMark; id: Id; x: number; y: number; w: number; h: number; head: string; title: string; attrs: { id: Id; text: string; detail: string; indent: number; head?: boolean; mark?: DiffMark }[] }
export interface DomainEdge { /** parallel vertical edges: the label sits beside its line (left or right) so labels do not overlap */ side?: 'l' | 'r'; mark?: DiffMark; /** a relationship stated not to hold (drawn red, crossed out) */ absent?: boolean; id: Id; a: Id; b: Id; kind: 'rel' | 'part'; rel?: EntityRelation; pts: Pt[]; label: string; fromCard: string; toCard: string; self: boolean }
export interface DomainLayout { boxes: DomainBox[]; edges: DomainEdge[]; width: number; height: number; /** rules the state obeys that no instance can show (e.g. "no resident …"), written under the diagram */ notes?: string[] }

export const DOM = { charW: 7, row: 18, head: 28, pad: 10 }
/** ELK is ~1.6 MB: loaded on the first layout. */
let elkP: Promise<InstanceType<typeof import('elkjs/lib/elk.bundled.js').default>> | null = null
export const elk = () => (elkP ??= import('elkjs/lib/elk.bundled.js').then((m) => new m.default()))

/** Class-diagram style layout of the domain model: entities with attributes (world variables) and operations, relationships and part / specialisation links. */
/** What the automatic layout depends on (not hand placement, text or status), to tell when to lay out again. */
export const layoutKey = (p: Project): string => JSON.stringify(Object.values(p.items)
  .filter((i) => i.kind === 'entity' || i.kind === 'operation' || i.kind === 'relationship' || (i.kind === 'variable' && i.layer === 'domain'))
  .map(({ description: _d, notes: _n, status: _s, tags: _t, ...rest }) => { const { nudge: _x, ...layout } = rest as typeof rest & { nudge?: unknown }; return layout }))

export async function layoutDomain(p: Project, labels: Labels): Promise<DomainLayout> {
  const entities = itemsOfKind(p, 'entity').sort((a, b) => a.rank - b.rank)
  const boxes: Record<Id, DomainBox> = {}
  const build = (e: { id: Id; title: string }, vars: Variable[], assoc?: boolean) => {
    const attrs: DomainBox['attrs'] = []
    clusterStructs(vars).forEach((v, i, all) => {
      const path = structPath(v), prev = i ? structPath(all[i - 1]) : []
      let k = 0
      while (k < path.length && path[k] === prev[k]) k++
      path.slice(k).forEach((h, j) => {
        let t = structOf(v)!.type
        for (const seg of path.slice(1, k + j + 1)) t = p.structTypes?.[t]?.fields.find((f) => f.name === seg)?.structType ?? t
        attrs.push({ id: `${v.id}:h${k + j}`, text: h, detail: `: ${t}`, indent: k + j, head: true })
      })
      attrs.push({ id: v.id, text: (computedOf(v) ? '/' : '') + (structOf(v)?.path.split('.').pop() ?? variableName(p, v)), detail: v.type === 'enum' && v.states.length > 3 ? `: ${v.states.slice(0, 3).join(' | ')} …` : `: ${describeStates(v)}`, indent: path.length })
    })
    const head = labels[e.id] ?? ''
    const title = e.title.trim() || '(untitled)'
    const w = Math.max(120, ...['    ' + title + '      ', ...attrs.map((a) => ' '.repeat(a.indent * 2) + a.text + (a.detail.length * 0.8 | 0 ? ' ' + a.detail.slice(0, Math.ceil(a.detail.length * 0.85)) : ''))].map((s) => s.length * DOM.charW + 2 * DOM.pad))
    const rows = attrs.length
    boxes[e.id] = { assoc, mult: assoc ? undefined : manyEntity(p, e.id) ? '*' : '1', id: e.id, x: 0, y: 0, w, h: DOM.head + (assoc && !rows ? 0 : rows * DOM.row + (rows ? 8 : 0) + 4), head, title, attrs }
  }
  for (const e of entities) build(e, variablesIn(p, 'domain', e.id))
  const assocs = itemsOfKind(p, 'relationship').filter((r) => !r.part && r.ends.length >= 2 && r.ends.every((e) => boxes[e.entity])).map((r) => ({ r, vars: variablesIn(p, 'domain', r.id).filter((v) => v.id !== predicateOf(p, r.id)?.id) }))
  for (const { r, vars } of assocs) build({ id: r.id, title: r.title.trim() || (predicateOf(p, r.id) ? variableName(p, predicateOf(p, r.id)!) : '') }, vars, true)
  const edges: ElkExtendedEdge[] = []
  const meta: Record<string, Omit<DomainEdge, 'pts'>> = {}
  for (const e of entities) {
    if (e.parent && boxes[e.parent]) {
      meta['part:' + e.id] = { id: e.id, a: e.id, b: e.parent, kind: 'part', rel: e.relation, label: '', fromCard: '', toCard: '', self: false }
      // laid out parent → child so that parents sit above their parts; drawn (reversed) with the arrow at the parent
      edges.push({ id: 'part:' + e.id, sources: [e.parent], targets: [e.id] } as ElkExtendedEdge)
    }
  }
  // every relationship is a box on its line (entity — box — entity); without attributes it is a compact name box
  for (const { r } of assocs) {
    r.ends.forEach((e, i) => {
      const id = `${i}:${r.id}`
      meta[id] = { id: r.id, a: i ? r.id : e.entity, b: i ? e.entity : r.id, kind: 'rel', label: '', fromCard: i ? '' : e.card, toCard: i ? e.card : '', self: false }
      edges.push({ id, sources: [i ? r.id : e.entity], targets: [i ? e.entity : r.id] } as ElkExtendedEdge)
    })
  }
  const graph: ElkNode = {
    id: 'root',
    children: [...entities.map((e) => e.id), ...assocs.map((a) => a.r.id)].map((id) => ({ id, width: boxes[id].w, height: boxes[id].h })),
    edges,
    layoutOptions: {
      'elk.algorithm': 'layered', 'elk.direction': 'DOWN', 'elk.edgeRouting': 'ORTHOGONAL', 'elk.spacing.nodeNode': '40',
      'elk.layered.spacing.nodeNodeBetweenLayers': '60', 'elk.spacing.edgeNode': '16', 'elk.spacing.edgeEdge': '10',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX', 'elk.layered.nodePlacement.favorStraightEdges': 'true', 'elk.layered.compaction.postCompaction.strategy': 'EDGE_LENGTH', 'elk.separateConnectedComponents': 'true', 'elk.padding': '[top=20,left=20,bottom=20,right=40]',
    },
  }
  const res = await (await elk()).layout(graph)
  for (const c of res.children ?? []) Object.assign(boxes[c.id], { x: c.x ?? 0, y: c.y ?? 0 })
  const out: DomainEdge[] = []
  for (const e of res.edges ?? []) {
    const s = (e as ElkExtendedEdge).sections?.[0]
    if (!s || !meta[e.id]) continue
    const pts = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]
    out.push({ ...meta[e.id], pts: meta[e.id].kind === 'part' ? pts.reverse() : pts })
  }
  return { boxes: Object.values(boxes), edges: out, width: (res.width ?? 0) + 40, height: res.height ?? 0 }
}

/** Orthogonal route between two boxes: straight when they overlap in x or y, otherwise one Z-shaped elbow. */
function route(a: DomainBox, b: DomainBox): Pt[] {
  const ox0 = Math.max(a.x, b.x), ox1 = Math.min(a.x + a.w, b.x + b.w)
  const oy0 = Math.max(a.y, b.y), oy1 = Math.min(a.y + a.h, b.y + b.h)
  if (ox1 - ox0 >= 12) { const x = (ox0 + ox1) / 2, up = b.y < a.y; return [{ x, y: up ? a.y : a.y + a.h }, { x, y: up ? b.y + b.h : b.y }] }
  if (oy1 - oy0 >= 12) { const y = (oy0 + oy1) / 2, left = b.x < a.x; return [{ x: left ? a.x : a.x + a.w, y }, { x: left ? b.x + b.w : b.x, y }] }
  const up = b.y < a.y, ax = a.x + a.w / 2, bx = b.x + b.w / 2
  const y0 = up ? a.y : a.y + a.h, y1 = up ? b.y + b.h : b.y, my = (y0 + y1) / 2
  return [{ x: ax, y: y0 }, { x: ax, y: my }, { x: bx, y: my }, { x: bx, y: y1 }]
}

/** Edges between the same two boxes would be drawn on top of each other: spread them side by side (in place; only edges at moved boxes, which `route` just redrew). */
function fanOut(edges: DomainEdge[], moved: (e: DomainEdge) => boolean): void {
  const groups = new Map<string, DomainEdge[]>()
  for (const e of edges) if (!e.self && moved(e)) { const k = [e.a, e.b].sort().join('|'); groups.set(k, [...(groups.get(k) ?? []), e]) }
  for (const g of groups.values()) {
    if (g.length < 2) continue
    g.forEach((e, i) => {
      const d = (i - (g.length - 1) / 2) * 24, p = e.pts, last = p.length - 1
      if (p.length === 2) {
        const vertical = p[0].x === p[1].x
        e.pts = vertical ? p.map((q) => ({ x: q.x + d, y: q.y })) : p.map((q) => ({ x: q.x, y: q.y + d }))
        if (vertical) e.side = i < g.length / 2 - 0.5 ? 'l' : i > g.length / 2 - 0.5 ? 'r' : undefined
      }
      else if (p.length === 4) {
        // nested elbows do not cross: with the elbow going right and down, the upper bar sits at the right of the lower one (mirrored for the other directions)
        const sx = p[3].x > p[0].x ? 1 : -1, sy = p[3].y > p[0].y ? 1 : -1, dx = -d * sx * sy
        e.pts = [{ x: p[0].x + dx, y: p[0].y }, { x: p[1].x + dx, y: p[1].y + d }, { x: p[2].x + dx, y: p[2].y + d }, { x: p[last].x + dx, y: p[last].y }]
      }
    })
  }
}

/** The layout with some boxes moved by `off` (box id → offset); edges at a moved box are re-routed. For diagrams the user rearranges without saving (example states). */
export function offsetLayout(l: DomainLayout, off: Record<string, { dx: number; dy: number }>): DomainLayout {
  if (!l.boxes.some((b) => off[b.id])) return l
  const boxes = l.boxes.map((b) => { const n = off[b.id]; return n ? { ...b, x: Math.max(10, b.x + n.dx), y: Math.max(10, b.y + n.dy) } : b })
  const by = Object.fromEntries(boxes.map((b) => [b.id, b]))
  const edges = l.edges.map((e) => ((off[e.a] || off[e.b]) && !e.self ? { ...e, pts: route(by[e.a], by[e.b]) } : e))
  fanOut(edges, (e) => !!(off[e.a] || off[e.b]))
  return { ...l, boxes, edges, width: Math.max(l.width, ...boxes.map((b) => b.x + b.w + 40)), height: Math.max(l.height, ...boxes.map((b) => b.y + b.h + 20 + (l.notes?.length ?? 0) * 18)) }
}

/** The auto layout with the manual nudges of entities / relationships applied; edges at a moved box are re-routed. */
export function nudgeDomain(l: DomainLayout, p: Project): DomainLayout {
  const nudge = (id: Id) => { const it = p.items[id]; return it && (it.kind === 'entity' || it.kind === 'relationship') ? it.nudge : null }
  if (!l.boxes.some((b) => nudge(b.id))) return l
  const boxes = l.boxes.map((b) => { const n = nudge(b.id); return n ? { ...b, x: Math.max(10, b.x + n.dx), y: Math.max(10, b.y + n.dy) } : b })
  const by = Object.fromEntries(boxes.map((b) => [b.id, b]))
  const edges = l.edges.map((e) => (nudge(e.a) || nudge(e.b) ? { ...e, pts: route(by[e.a], by[e.b]) } : e))
  return { boxes, edges, width: Math.max(l.width, ...boxes.map((b) => b.x + b.w + 40)), height: Math.max(l.height, ...boxes.map((b) => b.y + b.h + 20)) }
}


