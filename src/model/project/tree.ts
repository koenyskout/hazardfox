import { KINDS, specOf, type Id, type Item, type ItemOf, type Kind } from '../base/ids'
import type { Project } from './item'



/** Kinds that form their own hierarchy through `parent`. */
export const treeKinds = (): Kind[] => KINDS.filter((k) => specOf(k)?.tree)

export const isTreeKind = (k: Kind): boolean => !!specOf(k)?.tree

/** Kinds a `parent` may have: tree kinds nest under their own kind, variables under their owners (by layer); others have none. */
export const parentKinds = (k: Kind): Kind[] => [...(specOf(k)?.parents ?? (isTreeKind(k) ? [k] : []))]
/** Allowed owner kinds of this item's parent. */
export const ownerKinds = (it: Item): Kind[] | null => {
  const s = specOf(it.kind) as { ownersOf?: (i: Item) => readonly Kind[] } | undefined
  return s?.ownersOf ? [...s.ownersOf(it)] : isTreeKind(it.kind) ? [it.kind] : null
}

/** Items that are siblings share a group key; ranks are 0..n-1 within a group. */
export function groupKey(it: Item): string {
  const g = (specOf(it.kind) as { group?: (i: Item) => string } | undefined)?.group
  return g ? g(it) : parentKinds(it.kind).length ? `${it.kind}:${it.parent}` : it.kind
}

const byRank = (a: Item, b: Item) => a.rank - b.rank || (a.id < b.id ? -1 : 1)

const isKind = <K extends Kind>(kind: K) => (i: Item): i is ItemOf<K> => i.kind === kind

export function itemsOfKind<K extends Kind>(p: Project, kind: K): ItemOf<K>[] {
  return Object.values(p.items).filter(isKind(kind))
}

/** Ordered siblings (including the item itself) in the item's group. */
export function siblings(p: Project, it: Item): Item[] {
  const key = groupKey(it)
  return Object.values(p.items)
    .filter((o) => groupKey(o) === key)
    .sort(byRank)
}

export function children<K extends Kind>(p: Project, id: Id | null, kind: K): ItemOf<K>[] {
  return itemsOfKind(p, kind)
    .filter((o) => o.parent === id)
    .sort(byRank)
}

export function ancestors(p: Project, id: Id): Item[] {
  const out: Item[] = []
  let cur = p.items[id]
  const seen = new Set<Id>()
  while (cur && cur.parent && !seen.has(cur.id)) {
    seen.add(cur.id)
    const par = p.items[cur.parent]
    if (!par) break
    out.unshift(par)
    cur = par
  }
  return out
}

export function descendants(p: Project, id: Id): Item[] {
  const it = p.items[id]
  if (!it) return []
  const out: Item[] = []
  const walk = (pid: Id) => {
    for (const c of children(p, pid, it.kind)) {
      out.push(c)
      walk(c.id)
    }
  }
  walk(id)
  return out
}

export const isLeaf = (p: Project, id: Id) => {
  const it = p.items[id]
  return !!it && children(p, id, it.kind).length === 0
}

/** Depth-first ordered list of a tree kind. */
export function flatten<K extends Kind>(p: Project, kind: K): { item: ItemOf<K>; depth: number }[] {
  const out: { item: ItemOf<K>; depth: number }[] = []
  const walk = (pid: Id | null, depth: number) => {
    for (const c of children(p, pid, kind)) {
      out.push({ item: c, depth })
      walk(c.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}


