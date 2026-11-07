import { DOM, type DomainBox, type DomainEdge, type DomainLayout } from './domainLayout'
import { isPredicate } from './formal'
import { endName } from './labels'
import type { Pt } from './structure'
import type { Id, Project, Variable } from './types'
import { ownerEnds } from './lang'

export type Witness = { label: string; value: string; id?: string; names?: string[] }[]

/**
 * A solver state as an object diagram (like Alloy's instance view), laid out in the class diagram's terms so `DomainSvg` draws it:
 * one box per named instance (`name : Entity`) with the attribute values found, and a labelled link per relationship that holds between two instances.
 * Only the variables in `only` are shown (when given).
 */
export function instanceLayout(p: Project, witness: Witness, only?: Set<string>): DomainLayout {
  const objs = new Map<string, { entity: Id; name: string; attrs: { title: string; value: string }[] }>()
  const links: { rel: Id; label: string; a: string; b: string; extra: string }[] = []
  const obj = (entity: Id, name: string) => {
    const key = `${entity}:${name}`
    if (!objs.has(key)) objs.set(key, { entity, name: name || (p.items[entity]?.title ?? '').trim().toLowerCase() || 'x', attrs: [] })
    return key
  }
  for (const w of witness) {
    const v = p.items[w.id ?? ''] as Variable | undefined
    if (!v || v.kind !== 'variable' || (only && !only.has(v.id)) || w.label.includes('′') || w.value === '') continue
    const ends = ownerEnds(p, v), names = w.names ?? []
    const value = w.value.replace(/^#/, '') + (v.type === 'range' && v.unit ? ` ${v.unit}` : '')
    const owner = p.items[v.parent ?? '']
    if (owner?.kind === 'relationship') {
      const keys = ends.map((e, i) => (p.items[e.entity]?.kind === 'entity' ? obj(e.entity as Id, names[i] ?? '') : ''))
      if (isPredicate(p, v)) { if (value !== 'true') continue; for (let i = 1; i < keys.length; i++) if (keys[0] && keys[i]) links.push({ rel: owner.id, label: owner.title.trim() || `${endName(p, owner.ends[0])} – ${endName(p, owner.ends[i])}`, a: keys[0], b: keys[i], extra: '' }) }
      else if (keys[0] && keys[1]) links.push({ rel: owner.id, label: owner.title.trim(), a: keys[0], b: keys[1], extra: `${v.title} = ${value}` })
    } else if (owner?.kind === 'entity') objs.get(obj(owner.id, names[0] ?? ''))!.attrs.push({ title: v.title, value })
  }
  // grid layout, links clipped to the box borders
  const list = [...objs.entries()]
  const cols = Math.max(1, Math.ceil(Math.sqrt(list.length)))
  const boxes: DomainBox[] = list.map(([key, o]) => {
    const head = `${o.name} : ${p.items[o.entity]?.title ?? ''}`.trim()
    const attrs = o.attrs.map((a, i) => ({ id: `${key}#${i}` as Id, text: `${a.title} = ${a.value}`, detail: '', indent: 0 }))
    const w = Math.max(110, ...[head.length + 4, ...attrs.map((a) => a.text.length)].map((n) => n * DOM.charW + 2 * DOM.pad))
    return { id: key as Id, x: 0, y: 0, w, h: DOM.head + (attrs.length ? attrs.length * DOM.row + 12 : 0), head, title: head, attrs }
  })
  const colW = Array.from({ length: cols }, (_, c) => Math.max(0, ...boxes.filter((_, i) => i % cols === c).map((b) => b.w)))
  const rows = Math.ceil(boxes.length / cols), rowH = Array.from({ length: rows }, (_, r) => Math.max(0, ...boxes.filter((_, i) => Math.floor(i / cols) === r).map((b) => b.h)))
  const gap = 90, margin = 20
  const xs = colW.map((_, c) => margin + colW.slice(0, c).reduce((s, w) => s + w + gap, 0)), ys = rowH.map((_, r) => margin + rowH.slice(0, r).reduce((s, h) => s + h + gap * 0.7, 0))
  boxes.forEach((b, i) => { const c = i % cols, r = Math.floor(i / cols); b.x = xs[c] + (colW[c] - b.w) / 2; b.y = ys[r] + (rowH[r] - b.h) / 2 })
  const by = new Map(boxes.map((b) => [b.id as string, b]))
  const edge = (a: DomainBox, b: DomainBox, shift: number): Pt[] => {
    const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
    if (a === b) return [{ x: a.x + a.w, y: a.y + 14 }, { x: a.x + a.w + 30, y: a.y + 14 }, { x: a.x + a.w + 30, y: a.y + 40 }, { x: a.x + a.w, y: a.y + 40 }]
    const clip = (box: DomainBox, from: Pt, to: Pt): Pt => {
      const dx = to.x - from.x, dy = to.y - from.y
      const t = Math.min(dx ? (box.w / 2) / Math.abs(dx) : Infinity, dy ? (box.h / 2) / Math.abs(dy) : Infinity)
      return { x: from.x + dx * t, y: from.y + dy * t }
    }
    const nx = -(cb.y - ca.y), ny = cb.x - ca.x, n = Math.hypot(nx, ny) || 1
    const off = { x: (nx / n) * shift, y: (ny / n) * shift }
    const sa = { x: ca.x + off.x, y: ca.y + off.y }, sb = { x: cb.x + off.x, y: cb.y + off.y }
    return [clip(a, sa, sb), clip(b, sb, sa)]
  }
  const seen = new Map<string, number>()
  const edges: DomainEdge[] = links.flatMap((l, i) => {
    const a = by.get(l.a), b = by.get(l.b)
    if (!a || !b) return []
    const pair = [l.a, l.b].sort().join('|'), k = seen.get(pair) ?? 0
    seen.set(pair, k + 1)
    return [{ id: `${l.rel}#${i}` as Id, a: a.id, b: b.id, kind: 'rel', pts: edge(a, b, k * 16), label: [l.label, l.extra].filter(Boolean).join(': '), fromCard: '', toCard: '', self: a === b } satisfies DomainEdge]
  })
  const width = Math.max(200, ...boxes.map((b) => b.x + b.w + margin + (edges.some((e) => e.self) ? 40 : 0))), height = Math.max(80, ...boxes.map((b) => b.y + b.h + margin))
  return { boxes, edges, width, height }
}
