import { enableMapSet, produce } from 'immer'
import { makeItem } from './create'
import { cascadeSet, rewriteRefs } from './refs'
import { children, descendants, groupKey, isTreeKind, parentKinds, siblings } from './tree'
import { specOf, type Id, type Item, type Kind, type Patch } from '../base/ids'
import type { Project } from './item'



enableMapSet()

export type Draft = Project

/** Rewrite ranks to 0..n-1 in every sibling group. */
export function renormalize(d: Draft) {
  const groups = new Map<string, Item[]>()
  for (const it of Object.values(d.items)) {
    const k = groupKey(it)
    const g = groups.get(k)
    if (g) g.push(it)
    else groups.set(k, [it])
  }
  for (const g of groups.values()) {
    g.sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1)).forEach((it, i) => (it.rank = i))
  }
}

/** Put item at `index` among its (new) siblings, optionally changing its tree parent first. */
export function placeAt(d: Draft, id: Id, parent: Id | null | undefined, index: number) {
  const it = d.items[id]
  if (parent !== undefined && parentKinds(it.kind).length) it.parent = parent
  renormalize(d)
  const sibs = siblings(d, it).filter((s) => s.id !== id)
  const i = Math.max(0, Math.min(index, sibs.length))
  sibs.splice(i, 0, it)
  sibs.forEach((s, n) => (d.items[s.id].rank = n))
  renormalize(d)
}

export function createItem<K extends Kind>(
  p: Project,
  kind: K,
  init: Patch<K> = {} as Patch<K>,
  index?: number,
): { project: Project; id: Id<K> } {
  const item = makeItem(kind, init)
  const project = produce(p, (d) => {
    d.items[item.id] = item
    placeAt(d, item.id, undefined, index ?? Number.MAX_SAFE_INTEGER)
    specOf(kind)?.onCreate?.(d, item)
  })
  return { project, id: item.id as Id<K> }
}

export function updateItem(p: Project, id: Id, patch: Patch): Project {
  if (!p.items[id]) return p
  const before = p.items[id]
  return produce(p, (d) => {
    Object.assign(d.items[id], patch)
    const v = d.items[id]
    ;(specOf(v.kind)?.onUpdate as ((d: Project, it: Item, before: Item, patch: Patch) => void) | undefined)?.(d, v, before, patch)
    renormalize(d)
  })
}

export function updateMeta(p: Project, patch: Partial<Project['meta']>): Project {
  return produce(p, (d) => {
    Object.assign(d.meta, patch)
  })
}

export function deleteItems(p: Project, ids: Id[], opts: { promote?: boolean } = {}): Project {
  return produce(p, (d) => {
    const seed = new Set<Id>()
    for (const id of ids) {
      const it = d.items[id]
      if (!it) continue
      seed.add(id)
      if (!isTreeKind(it.kind)) continue
      if (opts.promote) {
        children(d, id, it.kind).forEach((c, i) => {
          d.items[c.id].parent = it.parent
          d.items[c.id].rank = it.rank + (i + 1) / 1000
        })
      } else {
        for (const x of descendants(d, id)) seed.add(x.id)
      }
    }
    const dead = cascadeSet(d, seed)
    for (const id of dead) delete d.items[id]
    for (const it of Object.values(d.items)) for (const id of dead) rewriteRefs(it, id, null)
    renormalize(d)
  })
}


