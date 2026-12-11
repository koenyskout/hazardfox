import type { Id } from '../base/ids'
import type { Expr } from '../expr/ast'
import type { Project } from '../project/item'
import { itemsOfKind } from '../project/tree'
import { eq, ge, implies, or, prev, succ, val, variable } from '../expr/build'
import { walk } from '../expr/walk'
import { world } from '../lang/scope'
import { predicateOf } from './relations'

/** Why a step property exists: an assumption of role `property`, a relationship's lifetime, or a symbolic variable's flag. */
export type StepWhy = 'property' | 'stays-once-made' | 'fixed' | 'monotonic' | 'sequential'

/** A condition over two consecutive steps (`prev` reads the step before) that every pair of steps should satisfy, for every
 *  instance of its parameters (instance names free in `expr`). Checked on traces and, for written properties, against
 *  operations; never assumed (a step condition that is assumed is a law with `prev`). `variable`/`at`: the lane it is about. */
export interface StepProperty { source: Id; why: StepWhy; params: { name: string; entity: Id<'entity'> }[]; expr: Expr; variable?: Id<'variable'>; at?: string[] }

/** Whether a condition looks back a step (a step law or property, not a condition on one state). */
export const hasPrev = (e: Expr | null): boolean => { let f = false; if (e) walk(e, (x) => { if (x.k === 'app' && x.fn === 'prev') f = true }); return f }

/** Every step property of the project: the written ones, and those that relationship lifetimes (stays once made: `prev(R) → R`;
 *  fixed: `R = prev(R)`) and symbolic flags (monotonic: `x ≥ prev(x)`; sequential: `x = prev(x) or x = succ(prev(x))`) declare. */
export function stepProperties(p: Project): StepProperty[] {
  const out: StepProperty[] = []
  for (const a of itemsOfKind(p, 'assumption')) if (a.role === 'property' && a.when) out.push({ source: a.id, why: 'property', params: [], expr: a.when })
  const lane = (v: { id: Id<'variable'> } & Parameters<typeof world.endsOf>[1]) => {
    const ends = world.endsOf(p, v)
    const at = ends.map((e, k) => (e.many ? `x${k + 1}` : ''))
    return { at, params: ends.flatMap((e, k) => (e.many ? [{ name: at[k], entity: e.entity as Id<'entity'> }] : [])), x: variable(v.id, ...at) }
  }
  for (const r of itemsOfKind(p, 'relationship')) {
    if (r.lifetime !== 'stays-once-made' && r.lifetime !== 'fixed') continue
    const pv = predicateOf(p, r.id)
    if (!pv) continue
    const { at, params, x } = lane(pv)
    const T = (e: Expr) => eq(e, val('true'))
    out.push({ source: r.id, why: r.lifetime, params, expr: r.lifetime === 'fixed' ? eq(x, prev(x)) : implies(T(prev(x)), T(x)), variable: pv.id, at })
  }
  for (const v of itemsOfKind(p, 'variable')) {
    if (v.type !== 'symbolic') continue
    const { at, params, x } = lane(v)
    if (v.monotonic) out.push({ source: v.id, why: 'monotonic', params, expr: ge(x, prev(x)), variable: v.id, at })
    if (v.sequential) out.push({ source: v.id, why: 'sequential', params, expr: or(eq(x, prev(x)), eq(x, succ(prev(x)))), variable: v.id, at })
  }
  return out
}
