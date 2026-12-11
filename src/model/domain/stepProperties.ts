import type { Id } from '../base/ids'
import type { Expr } from '../expr/ast'
import type { Project } from '../project/item'
import { itemsOfKind } from '../project/tree'
import { and, cmp, eq, ge, implies, is, nameRef, ne, not, num, or, prev, quant, succ, val, variable } from '../expr/build'
import { walk } from '../expr/walk'
import { world } from '../lang/scope'
import { createdEntity, manyEntity, predicateOf } from './relations'

/** Why a property exists: an assumption of role `property`, a relationship's lifetime or cardinality, or a symbolic variable's flag. */
export type StepWhy = 'property' | 'stays-once-made' | 'fixed' | 'monotonic' | 'sequential' | 'cardinality'

/** A condition that every state (or, with `prev`, every pair of consecutive steps) should satisfy, for every instance of its
 *  parameters (instance names free in `expr`). Checked on traces and, for written properties and cardinalities, against
 *  operations; never assumed (an assumed one is a law). `variable`/`at`: the lane it is about; `end`: for a cardinality, the
 *  index of the end it counts. */
export interface StepProperty { source: Id; why: StepWhy; params: { name: string; entity: Id<'entity'> }[]; expr: Expr; variable?: Id<'variable'>; at?: string[]; end?: number }

/** The bounds a cardinality string gives (`1`, `0..1`, `1..*`, `2..3`, `*`): null where there is none. */
export function cardBounds(card: string): { lo: number; hi: number | null } | null {
  const c = card.trim()
  if (!c || c === '*' || c === 'n' || c === '0..*') return null
  const m = /^(\d+)(?:\s*\.\.\s*(\d+|\*|n))?$/.exec(c)
  if (!m) return null
  const lo = Number(m[1]), hi = m[2] === undefined ? lo : /^\d+$/.test(m[2]) ? Number(m[2]) : null
  return lo === 0 && hi === null ? null : { lo, hi }
}

/** The cardinalities of a relationship as properties of every state: the card at end k bounds how many instances there are related to each combination of the other ends (UML reading: Train 1 — * Section, card 1 at Train: every section has exactly one train). At most one: no two different ones (`all x, y: x ≠ y → not (R(x) and R(y))`); at least one: `some x: R(x)`; other bounds count. Implicit part relationships are left out. */
export function cardinalityProperties(p: Project): StepProperty[] {
  const out: StepProperty[] = []
  for (const r of itemsOfKind(p, 'relationship')) {
    const pv = predicateOf(p, r.id)
    if (!pv || r.part) continue
    r.ends.forEach((end, k) => {
      const b = cardBounds(end.card)
      if (!b) return
      const names = r.ends.map((e, i) => (i === k || !manyEntity(p, e.entity) ? '' : `e${i + 1}`))
      const params = r.ends.flatMap((e, i) => (names[i] ? [{ name: names[i], entity: e.entity }] : []))
      const R = (x: string) => is(pv.id, 'true', ...names.map((n, i) => (i === k ? x : n)))
      const parts: Expr[] = []
      if (!manyEntity(p, end.entity)) { if (b.lo >= 1) parts.push(R('')) }
      else {
        const E = end.entity
        if (b.lo === 1) parts.push(quant('some', 'x', E, R('x')))
        else if (b.lo > 1) parts.push(cmp('≥', { k: 'count', name: 'x', entity: E, body: R('x') }, num(b.lo)))
        if (b.hi === 1) parts.push(quant('all', 'x', E, quant('all', 'y', E, implies(ne(nameRef('x'), nameRef('y')), not(and(R('x'), R('y')))))))
        else if (b.hi === 0) parts.push(quant('none', 'x', E, R('x')))
        else if (b.hi !== null) parts.push(cmp('≤', { k: 'count', name: 'x', entity: E, body: R('x') }, num(b.hi)))
      }
      if (parts.length) out.push({ source: r.id, why: 'cardinality', params, expr: parts.length === 1 ? parts[0] : and(...parts), variable: pv.id, end: k })
    })
  }
  return out
}

/** Whether a condition looks back a step (a step law or property, not a condition on one state). */
export const hasPrev = (e: Expr | null): boolean => { let f = false; if (e) walk(e, (x) => { if (x.k === 'app' && x.fn === 'prev') f = true }); return f }

/** Every property of the project checked on traces: the written ones, relationship cardinalities, and the step properties that relationship lifetimes (stays once made: `prev(R) → R`;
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
    const body = r.lifetime === 'fixed' ? eq(x, prev(x)) : implies(T(prev(x)), T(x))
    // only between instances that existed in the step before: a new instance starts its links, a deleted one has none
    const olds = params.filter((q) => createdEntity(p, q.entity)).map((q): Expr => ({ k: 'app', fn: 'prev', args: [{ k: 'member', name: q.name, entity: q.entity }] }))
    out.push({ source: r.id, why: r.lifetime, params, expr: olds.length ? implies(olds.length === 1 ? olds[0] : and(...olds), body) : body, variable: pv.id, at })
  }
  for (const v of itemsOfKind(p, 'variable')) {
    if (v.type !== 'symbolic') continue
    const { at, params, x } = lane(v)
    if (v.monotonic) out.push({ source: v.id, why: 'monotonic', params, expr: ge(x, prev(x)), variable: v.id, at })
    if (v.sequential) out.push({ source: v.id, why: 'sequential', params, expr: or(eq(x, prev(x)), eq(x, succ(prev(x)))), variable: v.id, at })
  }
  return [...out, ...cardinalityProperties(p)]
}
