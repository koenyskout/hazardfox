import { onLoad, type Id } from '../base/ids'
import type { Project } from '../project/item'
import { itemsOfKind } from '../project/tree'
import { createItem, deleteItems, updateItem } from '../project/edit'

/** The implicit "has <part>" relationships: one per part entity with a parent entity (whole `1` end, part `*` end), kept in line with the hierarchy. */
export const partTitle = (title: string) => `has ${title.trim().toLowerCase() || 'part'}`

export function syncParts(p: Project): Project {
  let q = p
  const have = new Map<string, Project['items'][string][]>()
  for (const r of itemsOfKind(p, 'relationship')) if (r.part) have.set(r.part, [...(have.get(r.part) ?? []), r])
  const wanted = new Set<string>()
  for (const e of itemsOfKind(p, 'entity')) {
    const whole = e.relation === 'part' && e.parent && p.items[e.parent]?.kind === 'entity' ? e.parent : null
    if (!whole) continue
    wanted.add(e.id)
    const ends = [{ entity: whole as Id<'entity'>, role: '', card: '1' }, { entity: e.id, role: '', card: '*' }]
    const [r, ...extra] = have.get(e.id) ?? []
    if (extra.length) q = deleteItems(q, extra.map((x) => x.id))
    if (!r) { q = createItem(q, 'relationship', { title: partTitle(e.title), reading: '{1} has {2}', part: e.id, ends }).project; continue }
    const cur = q.items[r.id]
    if (cur.kind === 'relationship' && (cur.title !== partTitle(e.title) || cur.ends[0].entity !== whole || cur.ends[1].entity !== e.id || cur.ends.length !== 2)) q = updateItem(q, r.id, { title: partTitle(e.title), ends })
  }
  const gone = [...have].filter(([k]) => !wanted.has(k)).flatMap(([, v]) => v.map((x) => x.id))
  return gone.length ? deleteItems(q, gone) : q
}

onLoad((p) => syncParts(p as Project))
