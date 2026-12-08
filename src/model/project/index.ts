import type { FieldOf, Id, Item, ItemOf, Kind } from '../base/ids'
import type { Project } from './item'

/** Lookups over a project that would otherwise scan every item: items by kind, and items by what a field of theirs points at. Built once per frozen project (what the store holds; an edit gives a new value); drafts and plain objects, which may still change, are scanned. */
interface Index { byKind: Map<Kind, Item[]>; links: Map<string, Map<Id | null, Item[]>> }
const INDEXES = new WeakMap<Project, Index>()

/** Whether `p` can no longer change, so what is derived from it may be kept. */
export const frozen = (p: Project) => Object.isFrozen(p) && Object.isFrozen(p.items)

function indexOf(p: Project): Index | null {
  if (!frozen(p)) return null
  let ix = INDEXES.get(p)
  if (!ix) {
    ix = { byKind: new Map(), links: new Map() }
    for (const it of Object.values(p.items)) { const l = ix.byKind.get(it.kind); if (l) l.push(it); else ix.byKind.set(it.kind, [it]) }
    INDEXES.set(p, ix)
  }
  return ix
}

/** A field of an item by name: the one untyped read of an item (generic code driven by the kind specs). */
export const getField = (it: Item, f: string): unknown => (it as unknown as Record<string, unknown>)[f]
const targets = (it: Item, f: string): (Id | null)[] => { const v = getField(it, f); return Array.isArray(v) ? (v as Id[]) : [(v as Id | null | undefined) || null] }

/** Items of a kind, in project order (a fresh array). */
export function ofKind<K extends Kind>(p: Project, kind: K): ItemOf<K>[] {
  const ix = indexOf(p)
  return (ix ? [...(ix.byKind.get(kind) ?? [])] : Object.values(p.items).filter((i) => i.kind === kind)) as ItemOf<K>[]
}

/** The items of `kind` whose link `field` is `id` (a single link) or contains it (a list); `null` asks for the empty link (e.g. roots of a tree). The one reverse-link query: "which control actions affect V", "which UCAs refine U", "the children of H". */
export function linking<K extends Kind>(p: Project, kind: K, f: FieldOf<K>, id: Id | null): ItemOf<K>[] {
  const ix = indexOf(p)
  if (!ix) return ofKind(p, kind).filter((it) => targets(it, f).includes(id))
  const key = `${kind}.${f}`
  let m = ix.links.get(key)
  if (!m) {
    ix.links.set(key, (m = new Map()))
    for (const it of ix.byKind.get(kind) ?? []) for (const t of new Set(targets(it, f))) { const l = m.get(t); if (l) l.push(it); else m.set(t, [it]) }
  }
  return [...(m.get(id) ?? [])] as ItemOf<K>[]
}
