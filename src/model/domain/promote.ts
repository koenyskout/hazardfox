import { typeOf } from '../lang/typing'
import { produce } from 'immer'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'
import { mapChildren, refsOf } from '../expr/walk'
import { createItem, deleteItems } from '../project/edit'
import type { Expr } from '../expr/ast'
import { is } from '../expr/build'

/** Why the named condition cannot become a variable (it needs a body, no parameters, since a variable has no instance parameters, and no way back to itself), or null when it can. */
export function promoteBlocker(p: Project, id: Id): string | null {
  const d = p.items[id]
  if (d?.kind !== 'definition') return 'Not a named condition.'
  if (!d.body) return 'It has no condition yet.'
  if (d.params.length) return 'It has parameters; a variable cannot take any.'
  const seen = new Set<Id>(), todo: Id[] = refsOf(d.body)
  while (todo.length) {
    const x = todo.pop()!
    if (x === id) return 'It uses itself, directly or through other conditions.'
    const o = p.items[x]
    if (o?.kind === 'definition' && o.body && !seen.has(x)) { seen.add(x); todo.push(...refsOf(o.body)) }
  }
  if (typeOf({ p }, { k: 'call', def: d.id, args: [] }).t !== 'bool') return 'It names a value, not a condition; only a true / false one becomes a yes/no variable.'
  return null
}

export const canPromoteDefinition = (p: Project, id: Id): boolean => promoteBlocker(p, id) === null

/** A parameterless named condition becomes a boolean world variable of `owner` (entity or relationship) computed from the same body; every use `Title()` reads `variable = true` and the definition goes. Null when it cannot (`canPromoteDefinition`). */
export function promoteDefinition(p: Project, id: Id, owner: Id<'entity' | 'relationship'>): { project: Project; id: Id<'variable'> } | null {
  const d = p.items[id]
  if (d?.kind !== 'definition' || !d.body || !canPromoteDefinition(p, id) || !['entity', 'relationship'].includes(p.items[owner]?.kind)) return null
  const made = createItem(p, 'variable', { title: d.title, parent: owner, type: 'boolean', definition: d.description, computed: d.body })
  const v = made.id
  const sw = (e: Expr): Expr => { const m = mapChildren(e, sw); return m.k === 'call' && m.def === id ? is(v, 'true') : m }
  const swn = (e: Expr | null) => e && sw(e)
  const project = produce(made.project, (q) => {
    for (const it of Object.values(q.items)) {
      if (it.kind === 'uca' || it.kind === 'hazard') it.when = swn(it.when)
      else if (it.kind === 'assumption') it.when = swn(it.when)
      else if (it.kind === 'definition') it.body = swn(it.body)
      else if (it.kind === 'operation') { it.pre = swn(it.pre); it.post = it.post.map(sw); it.interrupt = it.interrupt.map(sw) }
      else if (it.kind === 'variable' && it.layer === 'domain') { it.rules = it.rules.map((r) => ({ ...r, when: sw(r.when) })); it.computed = swn(it.computed) }
    }
  })
  return { project: deleteItems(project, [id]), id: v }
}
