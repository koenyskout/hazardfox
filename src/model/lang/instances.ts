import { mapChildren } from '../expr/walk'
import type { Expr } from '../expr/ast'
import type { Id } from '../base/ids'
import type { Project } from '../project/item'
import { type TypeCtx, ownerEnds } from './typing'
import { world } from './scope'

/** Rewrites the instance names of every variable: `fix` gets the stored names, the end they are for and the only name in scope that fits that end (if exactly one does). */
function remapAt(p: Project, e: Expr, scope: TypeCtx['scope'], fix: (at: string, only: string | null) => string): Expr {
  const go = (x: Expr, sc: NonNullable<TypeCtx['scope']>): Expr => {
    if (x.k === 'var') {
      const v = p.items[x.id]
      if (v?.kind !== 'variable' || world.isPredicate(p, v)) return x
      const ends = ownerEnds(p, v)
      const at = ends.map((end, i) => {
        const names = end.many ? Object.keys(sc).filter((n) => world.isA(p, sc[n], end.entity as Id<'entity'>)) : []
        return end.many ? fix(x.at?.[i] ?? '', names.length === 1 ? names[0] : null) : x.at?.[i] ?? ''
      })
      for (let i = ends.length; i < (x.at?.length ?? 0); i++) at.push(x.at![i])
      while (at.length && !at[at.length - 1]) at.pop()
      const { at: _, ...rest } = x
      return (at.length ? { ...rest, at } : rest) as Expr
    }
    const inner = x.k === 'quant' || x.k === 'count' ? { ...sc, [x.name]: x.entity } : sc
    return mapChildren(x, (c) => go(c, inner))
  }
  return go(e, scope ?? {})
}
/** Fills the instance name a variable leaves out when exactly one name in scope fits that end (`Order status` inside `all o in Order:` means `Order status@o`). */
export const inferAt = (p: Project, e: Expr, scope: TypeCtx['scope'] = {}): Expr => remapAt(p, e, scope, (at, only) => at || only || '')
/** The inverse for printing: leaves out the instance names that `inferAt` would restore. */
export const elideAt = (p: Project, e: Expr, scope: TypeCtx['scope'] = {}): Expr => remapAt(p, e, scope, (at, only) => (at && at === only ? '' : at))
