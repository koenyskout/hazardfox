import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk.bundled.js'
import { DOM, elk, type DomainBox, type DomainEdge, type DomainLayout } from './domainLayout'
import { manyEntity } from '../core/variables'
import { isPredicate } from '../core/relations'
import { endName } from '../core/labels'
import type { Id, Project, Variable } from '../core/types'
import { ownerEnds } from '../lang/typing'
import { requiredAtoms } from '../lang/atoms'
import type { Expr } from '../core/types'

/** Solver numbers for opaque values read as names: "Delivery address" 0 → ad1. Variables sharing a named symbolic type share a prefix; others get distinct ones (the shortest letters of the last word that tell them apart). */
const symKey = (v: Variable) => (v.type === 'symbolic' && v.symbolicType) || v.id
function symPrefixes(p: Project): Map<string, string> {
  const base = new Map<string, string>()
  for (const v of Object.values(p.items)) if (v.kind === 'variable' && v.type === 'symbolic') base.set(symKey(v), (((v.symbolicType || v.title).trim().split(/\s+/).pop() ?? '').replace(/\W/g, '').toLowerCase()) || 'v')
  const out = new Map<string, string>()
  for (const [k, w] of base) {
    let n = 2
    const clash = (x: number) => [...base].some(([k2, w2]) => k2 !== k && w2.slice(0, x) === w.slice(0, x))
    while (n < w.length && clash(n)) n++
    out.set(k, w.slice(0, n))
  }
  // identical words: number them apart
  const seen = new Map<string, string[]>()
  for (const [k, pre] of out) seen.set(pre, [...(seen.get(pre) ?? []), k])
  for (const ks of seen.values()) if (ks.length > 1) ks.forEach((k, i) => out.set(k, out.get(k)! + String.fromCharCode(97 + i)))
  return out
}

/** A `no x in E: body` the state obeys: drawn as a crossed-out instance with the attributes and links the body asks for. `text` is the rule in words (shown as a note when the body has nothing to draw). */
export interface Forbidden { name: string; entity: Id<'entity'>; body: Expr; text: string }
export type Witness = { label: string; value: string; id?: string; names?: string[] }[]

/**
 * A solver state as an object diagram (like Alloy's instance view), laid out in the class diagram's terms so `DomainSvg` draws it:
 * one box per named instance (`name : Entity`) with the attribute values found, and a labelled link per relationship that holds between two instances.
 * Only the variables in `only` are shown (when given). `rename` gives instances the names the condition uses for them.
 */
export async function instanceLayout(p: Project, witness: Witness, only?: Set<string>, rename: Record<string, string> = {}, forbidden: Forbidden[] = []): Promise<DomainLayout> {
  const pre = symPrefixes(p)
  const objs = new Map<string, { entity: Id; name: string; attrs: { title: string; value: string }[] }>()
  const links: { rel: Id; label: string; a: string; b: string; extra: string; absent?: boolean; ghost?: boolean }[] = []
  const obj = (entity: Id, name: string) => {
    if (!manyEntity(p, entity)) name = '' // a single instance has one name, however a condition calls it
    name = rename[`${entity}:${name}`] ?? rename[name] ?? name
    const key = `${entity}:${name}`
    if (!objs.has(key)) objs.set(key, { entity, name: name || (p.items[entity]?.title ?? '').trim().toLowerCase() || 'x', attrs: [] })
    return key
  }
  // a lane for "any instance" of a repeated entity says nothing about a particular one: not drawn when instances of that entity are named
  const named = new Set<string>(Object.keys(rename).filter((k) => !k.endsWith(':')).map((k) => k.split(':')[0]))
  witness.forEach((w) => { const v = p.items[w.id ?? ''] as Variable | undefined; if (v?.kind === 'variable' && w.names?.[0]) named.add(v.parent as string) })
  for (const w of witness) {
    const v = p.items[w.id ?? ''] as Variable | undefined
    if (!v || v.kind !== 'variable' || (only && !only.has(v.id)) || w.label.includes('′') || w.value === '') continue
    const ends = ownerEnds(p, v), names = w.names ?? []
    const raw = w.value.replace(/^#/, '')
    const value = v.type === 'symbolic' && /^\d+$/.test(raw) ? `${pre.get(symKey(v)) ?? 'v'}${+raw + 1}` : raw + (v.type === 'range' && v.unit ? ` ${v.unit}` : '')
    const owner = p.items[v.parent ?? '']
    if (owner?.kind === 'relationship') {
      const keys = ends.map((e, i) => (p.items[e.entity]?.kind === 'entity' ? obj(e.entity as Id, names[i] ?? '') : ''))
      if (isPredicate(p, v)) { if (!names.some(Boolean) && ends.some((e) => manyEntity(p, e.entity))) continue; if (value !== 'true' && value !== 'false') continue; const absent = value === 'false'; for (let i = 1; i < keys.length; i++) if (keys[0] && keys[i]) links.push({ rel: owner.id, label: (absent ? 'not ' : '') + (owner.title.trim() || `${endName(p, owner.ends[0])} – ${endName(p, owner.ends[i])}`), a: keys[0], b: keys[i], extra: '', absent }) }
      else if (keys[0] && keys[1]) links.push({ rel: owner.id, label: owner.title.trim(), a: keys[0], b: keys[1], extra: `${v.title} = ${value}` })
    } else if (owner?.kind === 'entity') { if (!names[0] && manyEntity(p, owner.id) && named.has(owner.id)) continue; objs.get(obj(owner.id, names[0] ?? ''))!.attrs.push({ title: v.title, value }) }
  }
  const list = [...objs.entries()]
  const boxes: DomainBox[] = list.map(([key, o]) => {
    const head = `${o.name} : ${p.items[o.entity]?.title ?? ''}`.trim()
    const attrs = o.attrs.map((a, i) => ({ id: `${key}#${i}` as Id, text: `${a.title} = ${a.value}`, detail: '', indent: 0 }))
    const w = Math.max(110, ...[head.length + 4, ...attrs.map((a) => a.text.length)].map((n) => n * DOM.charW + 2 * DOM.pad))
    return { id: key as Id, x: 0, y: 0, w, h: DOM.head + (attrs.length ? attrs.length * DOM.row + 12 : 0), head, title: head, attrs }
  })
  const notes: string[] = []
  forbidden.forEach((g, i) => {
    const key = `ghost:${i}`, attrs: DomainBox['attrs'] = [], plain = g.name.replace(/\d+$/, '') || g.name
    const firstOf = (en: Id) => list.find(([, o]) => o.entity === en)?.[0]
    let dup = false
    for (const a of requiredAtoms(g.body, { [g.name]: { q: 'some', entity: g.entity } }, p)) {
      const l = a.lit
      if (l?.kind !== 'value') continue
      const v = p.items[l.id] as Variable | undefined, owner = p.items[v?.parent ?? '']
      if (!v || v.kind !== 'variable' || !owner) continue
      const c = l.c, val = c.op === 'between' ? `[${c.state}, ${c.to}]` : c.op === 'in' ? `{${(c.set ?? []).join(', ')}}` : c.state
      if (owner.kind === 'entity' && (l.at[0] === g.name || (!l.at.length && owner.id === g.entity))) attrs.push({ id: `${key}#${attrs.length}` as Id, text: `${v.title} ${c.op === 'between' ? '∈' : c.op} ${val}`, detail: '', indent: 0 })
      else if (owner.kind === 'relationship' && isPredicate(p, v)) {
        const keys = ownerEnds(p, v).map((e, k) => (l.at[k] === g.name || (!l.at.length && e.entity === g.entity && k === 0) ? key : (l.at[k] && objs.has(`${e.entity}:${l.at[k]}`) ? `${e.entity}:${l.at[k]}` : firstOf(e.entity as Id) ?? '')))
        const absent = (c.op === '=' && c.state === 'false') || (c.op === '≠' && c.state === 'true')
        // a real instance of that entity already lacks the link (`not operated by`): a crossed-out copy would say the same twice
        const covered = !absent && links.some((x) => !x.ghost && x.absent && x.rel === owner.id && x.a === keys[0] && objs.get(x.b)?.entity === g.entity)
        if (covered) { dup = true; continue }
        if (keys[0] && keys.includes(key)) for (let k = 1; k < keys.length; k++) if (keys[k]) links.push({ rel: owner.id, label: (absent ? 'not ' : '') + (owner.title.trim() || `${endName(p, owner.ends[0])} – ${endName(p, owner.ends[k])}`), a: keys[0], b: keys[k], extra: '', ghost: true })
      }
    }
    if (!attrs.length && !links.some((x) => x.ghost && (x.a === key || x.b === key))) { if (!dup) notes.push(g.text); return }
    const head = `${plain} : ${p.items[g.entity]?.title ?? ''}`.trim()
    const w = Math.max(110, ...[head.length + 4, ...attrs.map((x) => x.text.length)].map((n) => n * DOM.charW + 2 * DOM.pad))
    boxes.push({ id: key as Id, x: 0, y: 0, w, h: DOM.head + (attrs.length ? attrs.length * DOM.row + 12 : 0), head, title: head, attrs, forbidden: true })
  })
  const by = new Map(boxes.map((b) => [b.id as string, b]))
  // links that do not hold between the same two instances share one crossed edge: "not inside, lives in"
  const merged: typeof links = []
  for (const l of links) {
    const g = l.absent && merged.find((m) => m.absent && m.a === l.a && m.b === l.b)
    if (g) g.label = `${g.label}, ${l.label.replace(/^not /, '')}`
    else merged.push({ ...l })
  }
  const kept = merged.flatMap((l, i) => (by.has(l.a) && by.has(l.b) ? [{ ...l, id: `${l.rel}#${i}` }] : []))
  const res = await (await elk()).layout(<ElkNode>{
    id: 'root',
    children: boxes.map((b) => ({ id: b.id, width: b.w, height: b.h })),
    edges: kept.map((l) => ({ id: l.id, sources: [l.a], targets: [l.b] })),
    layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL', 'elk.spacing.nodeNode': '30', 'elk.layered.spacing.nodeNodeBetweenLayers': '80', 'elk.spacing.edgeNode': '16', 'elk.separateConnectedComponents': 'true', 'elk.padding': '[top=20,left=20,bottom=20,right=20]' },
  })
  for (const c of res.children ?? []) Object.assign(by.get(c.id)!, { x: c.x ?? 0, y: c.y ?? 0 })
  const routes = new Map((res.edges ?? []).map((e) => { const s = (e as ElkExtendedEdge).sections?.[0]; return [e.id, s ? [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] : []] }))
  const edges: DomainEdge[] = kept.map((l) => ({ id: l.id as Id, a: l.a as Id, b: l.b as Id, kind: 'rel', pts: routes.get(l.id) ?? [], label: [l.label, l.extra].filter(Boolean).join(': '), fromCard: '', toCard: '', self: l.a === l.b, ...(l.absent ? { absent: true } : {}), ...(l.ghost ? { mark: 'del' as const } : {}) } satisfies DomainEdge)).filter((e) => e.pts.length >= 2)
  const nh = notes.length * 18 + (notes.length ? 8 : 0), h0 = res.height ?? 80
  return { boxes, edges, width: Math.max((res.width ?? 200) + 20, ...notes.map((t) => t.length * 6.5 + 30)), height: h0 + nh, ...(notes.length ? { notes } : {}) }
}

/** What changed between two states drawn by `instanceLayout`: attribute values and links that differ, as short sentences. */
export function diffLayouts(before: DomainLayout, after: DomainLayout): string[] {
  const out: string[] = []
  const old = new Map(before.boxes.map((b) => [b.id as string, b]))
  for (const b of after.boxes) {
    const was = old.get(b.id as string)
    for (const a of b.attrs) {
      const t = a.text.split(' = ')[0], v = a.text.slice(t.length + 3)
      const o = was?.attrs.find((x) => x.text.startsWith(t + ' = '))
      const ov = o ? o.text.slice(t.length + 3) : null
      if (ov !== v) out.push(`${t} of ${b.head.split(' : ')[0]}: ${ov ?? '–'} → ${v}`)
    }
  }
  const name = (l: DomainLayout, id: string) => l.boxes.find((b) => b.id === id)?.head.split(' : ')[0] ?? ''
  const key = (l: DomainLayout, e: DomainEdge) => `${name(l, e.a)} ${e.label || '–'} ${name(l, e.b)}`
  const was = new Set(before.edges.map((e) => key(before, e))), now = new Set(after.edges.map((e) => key(after, e)))
  for (const k of now) if (!was.has(k)) out.push(`now: ${k}`)
  for (const k of was) if (!now.has(k)) out.push(`no longer: ${k}`)
  return out
}

/** Marks the differences on two layouts of `diffLayouts`: gone things red in `before`, new things green in `after`, changed or new attribute values highlighted in `after`. */
export function markDiff(before: DomainLayout, after: DomainLayout): void {
  const name = (l: DomainLayout, id: string) => l.boxes.find((b) => b.id === id)?.head.split(' : ')[0] ?? ''
  const key = (l: DomainLayout, e: DomainEdge) => `${name(l, e.a)}|${e.label}|${name(l, e.b)}`
  const was = new Map(before.boxes.map((b) => [b.id as string, b])), now = new Map(after.boxes.map((b) => [b.id as string, b]))
  const attr = (t: string) => t.split(' = ')[0]
  for (const b of after.boxes) {
    const o = was.get(b.id as string)
    if (!o) { b.mark = 'add'; continue }
    for (const a of b.attrs) { const x = o.attrs.find((y) => attr(y.text) === attr(a.text)); if (!x || x.text !== a.text) a.mark = 'chg' }
  }
  for (const b of before.boxes) {
    const n = now.get(b.id as string)
    if (!n) { b.mark = 'del'; continue }
    for (const a of b.attrs) if (!n.attrs.some((y) => attr(y.text) === attr(a.text))) a.mark = 'del'
  }
  const k0 = new Set(before.edges.map((e) => key(before, e))), k1 = new Set(after.edges.map((e) => key(after, e)))
  for (const e of after.edges) if (!k0.has(key(after, e))) e.mark = 'add'
  for (const e of before.edges) if (!k1.has(key(before, e))) e.mark = 'del'
}
