import { endName } from '../domain/names'
import { manyEntity, predicateOf } from '../domain/relations'
import { readRel } from '../domain/relationship'
import { eq, is, primed, val } from '../expr/build'
import type { Id, Patch } from '../base/ids'
import type { Project } from '../project/item'

/** The fields of a new operation that makes (`make`) or ends a relationship: a parameter per end (named after it), a precondition that it does not / does hold, and the row that sets it. Spontaneous, the usual answer (a reset, a hand-over, an expiry); a command is a control action that realizes it. Null when `rel` is no relationship with a predicate. */
export function relationshipOperation(p: Project, rel: Id, make: boolean): Patch<'operation'> | null {
  const r = p.items[rel]
  const v = r?.kind === 'relationship' ? predicateOf(p, r.id) : null
  if (r?.kind !== 'relationship' || !v) return null
  const used = new Set<string>()
  const names = r.ends.map((e) => {
    const words = endName(p, e).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    const base = words.map((w, i) => (i ? w[0].toUpperCase() : w[0].toLowerCase()) + w.slice(1)).join('') || 'x'
    let n = base, i = 1
    while (used.has(n)) n = `${base}${++i}`
    used.add(n)
    return n
  })
  const at = r.ends.map((e, i) => (manyEntity(p, e.entity) ? names[i] : ''))
  return {
    title: `${make ? 'Make' : 'End'}: ${readRel(r, r.ends.map((e) => endName(p, e)))}`,
    spontaneous: true,
    params: r.ends.map((e, i) => ({ name: names[i], entity: e.entity })),
    pre: is(v.id, make ? 'false' : 'true', ...at),
    post: [eq(primed(v.id, ...at), val(make ? 'true' : 'false'))],
  }
}
