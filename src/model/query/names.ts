import type { Project } from '../project/item'
import { readRel, type Relationship, type RelEnd } from '../domain/relationship'
import type { Variable } from '../domain/variable'
import type { Labels } from '../base/ids'
import { itemsOfKind } from '../project/tree'


/** Name of a variable as shown: world variables by name, the others namespaced by their owner ("Pump controller.Line occlusion").
 *  A relationship's untitled predicate is named after it ("Pump infuses Patient"). */
export const variableName = (p: Project, v: Variable): string => {
  const par = v.parent ? p.items[v.parent] : null
  const owner = v.layer !== 'domain' && par ? par.title.trim() : ''
  return v.title.trim() && owner ? `${owner}.${v.title.trim()}` : shortName(p, v)
}

/** Name of a relationship end: its role, by default the entity's title. */
export const endName = (p: Project, e: RelEnd): string => e.role.trim() || p.items[e.entity]?.title.trim() || '?'

export const relName = (p: Project, r: Relationship): string => readRel(r, r.ends.map((e) => endName(p, e)))

/** Name of a variable without its owner (chips show the owner on hover only). */
export const shortName = (p: Project, v: Variable): string => {
  const par = v.parent ? p.items[v.parent] : null
  if (par?.kind === 'relationship' && !v.title.trim()) return relName(p, par)
  return v.title.trim()
}

/** Labels for the UI: entities and variables show their name instead of their E-n / V-n id (a clashing variable name gets its owner prefixed). */
export function displayLabels(p: Project, ids: Labels): Labels {
  const out = { ...ids }
  for (const e of itemsOfKind(p, 'entity')) if (e.title.trim()) out[e.id] = e.title.trim()
  const vars = itemsOfKind(p, 'variable').map((x) => [x, variableName(p, x)] as const)
  const count = new Map<string, number>()
  for (const [, n] of vars) count.set(n.toLowerCase(), (count.get(n.toLowerCase()) ?? 0) + 1)
  for (const [x, name] of vars) {
    if (!name) continue
    const owner = x.parent ? p.items[x.parent]?.title.trim() : ''
    out[x.id] = (count.get(name.toLowerCase())! > 1 && owner && x.layer === 'domain' && x.title.trim()) ? `${owner}.${name}` : name
  }
  return out
}

