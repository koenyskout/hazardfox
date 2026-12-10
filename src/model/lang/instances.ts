import { mapChildren } from '../expr/walk'
import type { Expr } from '../expr/ast'
import type { Project } from '../project/item'
import type { Id, ItemOf } from '../base/ids'
import { type TypeCtx, ownerEnds } from './typing'
import { world } from './scope'

/** Rewrites the instance names of every variable: `fix` gets the stored names, the end they are for and the only name in scope that fits that end (if exactly one does). */
function remapAt(p: Project, e: Expr, bindings: TypeCtx['bindings'], fix: (at: string, only: string | null) => string): Expr {
  const go = (x: Expr, sc: NonNullable<TypeCtx['bindings']>): Expr => {
    if (x.k === 'var') {
      const v = p.items[x.id]
      if (v?.kind !== 'variable' || world.isPredicate(p, v)) return x
      const ends = ownerEnds(p, v)
      const at = ends.map((end, i) => {
        const names = end.many ? Object.keys(sc).filter((n) => world.isA(p, sc[n], end.entity)) : []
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
  return go(e, bindings ?? {})
}
/** Fills the instance name a variable leaves out when exactly one name in scope fits that end (`Order status` inside `all o in Order:` means `Order status@o`). */
export const inferAt = (p: Project, e: Expr, bindings: TypeCtx['bindings'] = {}): Expr => remapAt(p, e, bindings, (at, only) => at || only || '')
/** The inverse for printing: leaves out the instance names that `inferAt` would restore. */
export const elideAt = (p: Project, e: Expr, bindings: TypeCtx['bindings'] = {}): Expr => remapAt(p, e, bindings, (at, only) => (at && at === only ? '' : at))

/** The names that stand for the instance whose value a defined value or refinement rule of `v` gives: `this` for its one many end, `this1`, `this2`, … when it has several. */
export function selfNames(p: Project, v: ItemOf<'variable'>): { name: string; end: number; entity: Id }[] {
  const many = ownerEnds(p, v).flatMap((e, end) => (e.many ? [{ end, entity: e.entity as Id }] : []))
  return many.map((m, i) => ({ ...m, name: many.length === 1 ? 'this' : `this${i + 1}` }))
}
/** The bindings of `selfNames` (for typing). */
export const selfBindings = (p: Project, v: ItemOf<'variable'>): Record<string, Id<'entity'>> => Object.fromEntries(selfNames(p, v).map((s) => [s.name, s.entity as Id<'entity'>]))
/** A defined value or rule of `v` with the owner's instance filled in: an unnamed end that only `this` fits means the instance being defined. */
export const withSelf = (p: Project, v: ItemOf<'variable'>, e: Expr): Expr => inferAt(p, e, selfBindings(p, v))
/** The values of `selfNames` for the lane `at` of `v`. */
export const selfBind = (p: Project, v: ItemOf<'variable'>, at: readonly string[]): Record<string, string> => Object.fromEntries(selfNames(p, v).map((s) => [s.name, at[s.end] ?? '']))
