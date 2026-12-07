import { Base, defineKind, Id } from '../base/ids'
import { Expr } from '../expr/ast'
import { refsOf, reref, usesNames } from '../expr/walk'

/** A named condition: a boolean expression over instance parameters (`paid in full(o)`), written once and called by name from any condition (`call` in `Expr`). It is inlined wherever the condition is evaluated or solved, so it never changes what a condition means, only how it reads. */
export interface Definition extends Base<'definition'> {
  kind: 'definition'
  /** Instance parameters: a name and the entity each stands for. */
  params: DefParam[]
  /** What it says (boolean) over the parameters (as `name` expressions) and the world variables; null = not yet written. */
  body: Expr | null
}

export interface DefParam { name: string; entity: Id<'entity'> }

declare module '../base/ids' {
  interface ItemKinds { definition: Definition }
}

defineKind<'definition'>({
  kind: 'definition', name: 'Definition', prefix: 'DEF',
  defaults: () => ({ params: [], body: null }),
  refs: (d) => [...d.params.map((x) => x.entity).filter(Boolean), ...(d.body ? refsOf(d.body) : [])],
  rewrite: (d, from, to) => {
    const gone = d.params.filter((x) => x.entity === from && !to).map((x) => x.name)
    d.params = d.params.flatMap((x) => (x.entity !== from ? [x] : to ? [{ ...x, entity: to as Id<'entity'> }] : []))
    if (d.body) { const w = reref(d.body, from, to); d.body = w && !usesNames(w, gone) ? w : null }
  },
})
