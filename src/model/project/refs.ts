import { mention, mentions } from '../base/mention'
import { type Id, type Item, type Kind, specOf } from '../base/ids'
import { frozen } from './index'
import type { Project } from './item'



export const requiredRefs = (kind: Kind): readonly string[] => specOf(kind)?.required ?? []
export const optionalRefs = (kind: Kind): readonly string[] => specOf(kind)?.optional ?? []
export const singleRefs = (kind: Kind) => [...requiredRefs(kind), ...optionalRefs(kind)]
export const listRefs = (kind: Kind): readonly string[] => specOf(kind)?.list ?? []
export const textFields = (kind: Kind): readonly string[] => ['description', 'notes', ...(specOf(kind)?.text ?? [])]

/** Dynamic field access by a registry field name; the only untyped view on items. */
const getField = (it: Item, f: string): unknown => (it as unknown as Record<string, unknown>)[f]
export const setField = (it: Item, f: string, v: unknown) => {
  ;(it as unknown as Record<string, unknown>)[f] = v
}
export const getList = (it: Item, f: string) => (getField(it, f) as Id[] | undefined) ?? []

/** All ids an item refers to (excluding its tree parent). */
export function refsOf(it: Item): Id[] {
  const out: Id[] = []
  for (const f of singleRefs(it.kind)) {
    const v = getField(it, f)
    if (typeof v === 'string' && v) out.push(v)
  }
  for (const f of listRefs(it.kind)) out.push(...getList(it, f))
  out.push(...((specOf(it.kind)?.refs as ((i: Item) => Id[]) | undefined)?.(it) ?? []))
  for (const f of textFields(it.kind)) out.push(...mentions(getField(it, f) as string))
  return out
}

/** Who refers to whom (parent, links, mentions), kept for a frozen project. */
const INCOMING = new WeakMap<Project, Map<Id, Item[]>>()
function incomingMap(p: Project): Map<Id, Item[]> {
  const m = new Map<Id, Item[]>()
  for (const o of Object.values(p.items)) for (const t of new Set([...(o.parent ? [o.parent] : []), ...refsOf(o)])) if (t !== o.id) { const l = m.get(t); if (l) l.push(o); else m.set(t, [o]) }
  return m
}
/** Items that refer to `id` (via parent, refs or mentions). */
export function incoming(p: Project, id: Id): Item[] {
  if (!frozen(p)) return [...(incomingMap(p).get(id) ?? [])]
  let m = INCOMING.get(p)
  if (!m) INCOMING.set(p, (m = incomingMap(p)))
  return [...(m.get(id) ?? [])]
}

/** Items whose list references contain `id`. */
export function linkedTo(p: Project, id: Id): Item[] {
  return Object.values(p.items).filter((o) => listRefs(o.kind).some((f) => getList(o, f).includes(id)))
}

/** Replace (to !== null) or remove (to === null) every reference to `from` in the draft item. */
export function rewriteRefs(it: Item, from: Id, to: Id | null) {
  for (const f of requiredRefs(it.kind)) if (to && getField(it, f) === from) setField(it, f, to)
  for (const f of optionalRefs(it.kind)) if (getField(it, f) === from) setField(it, f, to)
  for (const f of listRefs(it.kind)) {
    const next: Id[] = []
    for (const x of getList(it, f)) {
      const y = x === from ? to : x
      if (y && !next.includes(y)) next.push(y)
    }
    setField(it, f, next)
  }
  ;(specOf(it.kind)?.rewrite as ((i: Item, f: Id, t: Id | null) => void) | undefined)?.(it, from, to)
  if (to) {
    for (const f of textFields(it.kind)) setField(it, f, (getField(it, f) as string).split(mention(from)).join(mention(to)))
  }
}

/** Replace `from` by several ids in every list reference of the draft item. */
export function replaceInLists(it: Item, from: Id, tos: Id[]) {
  for (const f of listRefs(it.kind)) {
    const list = getList(it, f)
    const at = list.indexOf(from)
    if (at >= 0) setField(it, f, [...new Set([...list.slice(0, at), ...tos, ...list.slice(at + 1)])])
  }
}

/** Ids whose required refs or owners point into `dead` (transitively) – cascade set. */
export function cascadeSet(p: Project, seed: Iterable<Id>): Set<Id> {
  const dead = new Set<Id>(seed)
  const ownerDead = (it: Item) =>
    requiredRefs(it.kind).some((f) => dead.has(getField(it, f) as Id)) ||
    !!(specOf(it.kind)?.dependsOn as ((i: Item) => Id[]) | undefined)?.(it).some((d) => dead.has(d))
  let changed = true
  while (changed) {
    changed = false
    for (const it of Object.values(p.items)) {
      if (dead.has(it.id) || !ownerDead(it)) continue
      dead.add(it.id)
      changed = true
    }
  }
  return dead
}


