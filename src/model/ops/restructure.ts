import { produce } from 'immer'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'
import { children, descendants, isTreeKind, ownerKinds, siblings } from '../project/tree'
import { placeAt, renormalize } from './edit'
import { makeItem } from '../project/create'
import { effectiveLosses } from '../query/hazards'
import { getList, listRefs, replaceInLists, rewriteRefs, setField } from '../project/refs'


export function moveItem(p: Project, id: Id, parent: Id | null, index: number): Project {
  const it = p.items[id]
  const pk = it && ownerKinds(it)
  if (!pk) return p
  if (parent) {
    const par = p.items[parent]
    if (!par || par.id === id || !pk.includes(par.kind) || descendants(p, id).some((x) => x.id === parent)) return p
  } else if (!isTreeKind(it.kind)) return p
  return produce(p, (d) => placeAt(d, id, parent, index))
}

/** Reorder within the current sibling group. */
export function reorder(p: Project, id: Id, index: number): Project {
  if (!p.items[id]) return p
  return produce(p, (d) => placeAt(d, id, undefined, index))
}

export function shift(p: Project, id: Id, delta: number): Project {
  const it = p.items[id]
  if (!it) return p
  const i = siblings(p, it).findIndex((s) => s.id === id)
  return reorder(p, id, i + delta)
}

export function indent(p: Project, id: Id): Project {
  const it = p.items[id]
  if (!it || !isTreeKind(it.kind)) return p
  const sibs = siblings(p, it)
  const i = sibs.findIndex((s) => s.id === id)
  if (i <= 0) return p
  const prev = sibs[i - 1]
  return moveItem(p, id, prev.id, children(p, prev.id, it.kind).length)
}

export function outdent(p: Project, id: Id): Project {
  const it = p.items[id]
  if (!it || !isTreeKind(it.kind) || !it.parent) return p
  const par = p.items[it.parent]
  const idx = siblings(p, par).findIndex((s) => s.id === par.id)
  return moveItem(p, id, par.parent, idx + 1)
}

/** Group sibling items under a new parent of the same kind. */
export function group(p: Project, ids: Id[], title: string): { project: Project; id: Id } {
  const items = ids.map((i) => p.items[i]).filter(Boolean)
  if (items.length === 0) throw new Error('Nothing to group')
  const kind = items[0].kind
  if (!isTreeKind(kind) || items.some((i) => i.kind !== kind || i.parent !== items[0].parent))
    throw new Error('Items to group must be siblings of the same kind')
  const ordered = [...items].sort((a, b) => a.rank - b.rank)
  const index = ordered[0].rank
  const parent = makeItem(kind, { title, parent: items[0].parent as never })
  const before = new Map<Id, Id[]>()
  if (kind === 'hazard') for (const h of ordered) before.set(h.id, effectiveLosses(p, h.id as Id<'hazard'>))
  const project = produce(p, (d) => {
    d.items[parent.id] = parent
    placeAt(d, parent.id, undefined, index)
    ordered.forEach((it, i) => placeAt(d, it.id, parent.id, i))
    if (kind === 'hazard') {
      const old = parent.parent ? effectiveLosses(p, parent.parent as Id<'hazard'>) : []
      const union = [...new Set([...before.values()].flat())].filter((l) => !old.includes(l))
      ;(d.items[parent.id] as ItemOf<'hazard'>).lossLinks = union
      const parentEff = effectiveLosses(d, parent.id as Id<'hazard'>)
      for (const h of ordered) {
        const hz = d.items[h.id] as ItemOf<'hazard'>
        const keep = before.get(h.id)!
        hz.lossExclude = [...new Set([...hz.lossExclude, ...parentEff.filter((l) => !keep.includes(l))])]
      }
    }
  })
  return { project, id: parent.id }
}

/**
 * Split an item into sub-items. The original stays as the parent; `assign` maps referrer id →
 * indices of the new children that should take over the link (unassigned links stay on the parent).
 */
export function split(
  p: Project,
  id: Id,
  titles: string[],
  assign: Record<Id, number[]> = {},
): { project: Project; ids: Id[] } {
  const it = p.items[id]
  if (!it || !isTreeKind(it.kind)) throw new Error('Cannot split this item')
  const kids = titles.map((t) =>
    makeItem(it.kind, {
      title: t,
      parent: id,
      description: it.description,
      status: it.status,
      tags: [...it.tags],
      ...(it.kind === 'hazard' ? { security: it.security } : {}),
    }),
  )
  const project = produce(p, (d) => {
    for (const k of kids) {
      d.items[k.id] = k
      placeAt(d, k.id, undefined, Number.MAX_SAFE_INTEGER)
    }
    for (const [ref, idxs] of Object.entries(assign)) {
      const target = d.items[ref]
      const ids = idxs.map((i) => kids[i]?.id).filter(Boolean)
      if (target && ids.length) replaceInLists(target, id, ids)
    }
  })
  return { project, ids: kids.map((k) => k.id) }
}

/** Merge items into the first one (its id and links are kept; everything else is folded in). */
export function merge(p: Project, ids: Id[], title?: string): Project {
  const items = ids.map((i) => p.items[i]).filter(Boolean)
  if (items.length < 2) return p
  const kind = items[0].kind
  if (!isTreeKind(kind) || items.some((i) => i.kind !== kind)) throw new Error('Can only merge tree items of one kind')
  for (const a of items)
    for (const b of items)
      if (a !== b && descendants(p, a.id).some((x) => x.id === b.id))
        throw new Error('Cannot merge an item with its own descendant')
  const [keep, ...rest] = items
  return produce(p, (d) => {
    const k = d.items[keep.id]
    const losses = kind === 'hazard' ? [...new Set(items.flatMap((h) => effectiveLosses(p, h.id as Id<'hazard'>)))] : []
    for (const o of rest) {
      const other = d.items[o.id]
      for (const c of children(d, o.id, kind)) placeAt(d, c.id, keep.id, Number.MAX_SAFE_INTEGER)
      for (const f of listRefs(kind)) {
        if (f === 'lossExclude') continue
        setField(k, f, [...new Set([...getList(k, f), ...getList(other, f)])])
      }
      if (other.description && other.description !== k.description)
        k.description = [k.description, other.description].filter(Boolean).join('\n\n')
      if (other.notes) k.notes = [k.notes, other.notes].filter(Boolean).join('\n\n')
      k.tags = [...new Set([...k.tags, ...other.tags])]
      for (const x of Object.values(d.items)) if (x.id !== o.id) rewriteRefs(x, o.id, keep.id)
      delete d.items[o.id]
    }
    if (k.kind === 'hazard') {
      const inherited = k.parent ? effectiveLosses(d, k.parent) : []
      k.lossLinks = losses.filter((l) => !inherited.includes(l))
      k.lossExclude = []
    }
    if (title !== undefined) k.title = title
    renormalize(d)
  })
}

