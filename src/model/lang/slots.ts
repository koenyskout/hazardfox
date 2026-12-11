import { isTimeUnit } from '../expr/time'
import { ARITY, at, children } from '../expr/walk'
import { itemsOfKind } from '../project/tree'
import type { CmpOp, Expr, Fn } from '../expr/ast'
import type { Id } from '../base/ids'
import { world } from './scope'
import { ANY, assignable, BOOL, ownerEnds, type Ty, tyOfSpec, type TypeCtx, typeOf } from './typing'

/** Type-directed editing: what may go where. Drives the condition editor, so ill-typed choices are never offered. */


/** Bindings at a path: the names the quantifiers on the way down introduce. */
export function bindingsAt(ctx: TypeCtx, root: Expr, path: number[]): TypeCtx {
  let bindings = { ...ctx.bindings }
  let x: Expr | undefined = root
  for (const i of path) {
    if (!x) break
    if (x.k === 'quant' || x.k === 'count') bindings = { ...bindings, [x.name]: x.entity }
    x = children(x)[i]
  }
  return { ...ctx, bindings }
}
/** The type the slot at `path` expects (any when anything may go there, e.g. the left side of a comparison). */
export function slotType(ctx: TypeCtx, root: Expr, path: number[]): Ty {
  if (!path.length) return BOOL
  const parent = at(root, path.slice(0, -1))
  const i = path[path.length - 1]
  if (!parent) return ANY
  const c = bindingsAt(ctx, root, path.slice(0, -1))
  switch (parent.k) {
    case 'not': case 'and': case 'or': case 'imp': case 'iff': case 'quant': case 'count': return BOOL
    case 'ite': { if (i === 0) return BOOL; const up = slotType(ctx, root, path.slice(0, -1)); return up.t !== 'any' ? up : i === 1 ? ANY : typeOf(c, parent.a) } // a branch is what the whole `if` is expected to be
    case 'case': { if (i === 0) return ANY; const up = slotType(ctx, root, path.slice(0, -1)); return up.t !== 'any' ? up : i === 1 ? ANY : typeOf(c, parent.arms[0].e) }
    case 'cmp': return i === 1 ? typeOf(c, parent.l) : ANY
    case 'between': return i === 0 ? ANY : typeOf(c, parent.e)
    case 'in': return i === 0 ? ANY : typeOf(c, parent.e)
    case 'app':
      switch (parent.fn) {
        case 'since': return { t: 'event' }
        case 'heldFor': return BOOL
        case 'abs': return { t: 'num', unit: null }
        case 'succ': case 'pred': case 'prev': return ANY
        case 'period': return i === 1 ? typeOf(c, parent.args[0]) : ANY
        case 'start': case 'end': return { t: 'period', name: '', ordered: true }
        case 'contains': { const t0 = i === 1 ? typeOf(c, parent.args[0]) : ANY; return t0.t === 'set' ? { t: 'enum', states: t0.states } : ANY } // a period or a set
        case 'overlaps': return { t: 'period', name: '', ordered: true }
        case 'size': return { t: 'set', states: [] }
        case 'including': case 'excluding': { const t0 = typeOf(c, parent.args[0]); return i === 0 ? { t: 'set', states: [] } : t0.t === 'set' ? { t: 'enum', states: t0.states } : ANY }
        case 'before': case 'after': return ANY
        case '−': return i === 1 ? typeOf(c, parent.args[0]) : ANY // numbers, or two points in time
        default: return i === 1 ? typeOf(c, parent.args[0]) : { t: 'num', unit: null }
      }
    default: return ANY
  }
}
/** Operators that may follow a left side of this type. */
export const opsForType = (t: Ty): readonly (CmpOp | 'between' | 'in')[] =>
  t.t === 'num' ? ['=', '≠', '<', '≤', '>', '≥', 'between', 'in'] : t.t === 'sym' ? (t.ordered ? ['=', '≠', '<', '≤', '>', '≥', 'between', 'in'] : ['=', '≠', 'in']) : t.t === 'enum' ? (t.ordered ? ['=', '≠', '<', '≤', '>', '≥', 'between', 'in'] : ['=', '≠', 'in']) : t.t === 'bool' || t.t === 'period' || t.t === 'set' ? ['=', '≠'] : t.t === 'inst' ? ['=', '≠'] : []
export type Candidate =
  | { k: 'var'; id: Id<'variable'>; ends: { end: number; entity: Id<'entity'>; many: boolean; names: string[] }[] }
  | { k: 'const'; v: string }
  | { k: 'number'; min: number | null; max: number | null; unit: string | null }
  | { k: 'duration' }
  | { k: 'symbol' }
  | { k: 'name'; name: string }
  | { k: 'param'; name: string }
  | { k: 'fn'; fn: Fn; args: number }
/** Everything that may fill a slot of type `ty`: variables with the instance names their ends accept (a many end with none in scope gets a new quantifier from the editor, `ensureNames`), constants, instance names, parameters, functions. */
export function fills(ctx: TypeCtx, ty: Ty): Candidate[] {
  const { p } = ctx
  const out: Candidate[] = []
  for (const v of itemsOfKind(p, 'variable')) {
    if (!assignable(p, tyOfSpec(v), ty)) continue
    const ends = ownerEnds(p, v).map((e, end) => ({ end, entity: e.entity, many: e.many, names: e.many ? Object.entries(ctx.bindings ?? {}).filter(([, ent]) => world.isA(p, ent, e.entity)).map(([n]) => n) : [] }))
    out.push({ k: 'var', id: v.id, ends })
  }
  if (ty.t === 'bool') out.push({ k: 'const', v: 'true' }, { k: 'const', v: 'false' })
  if (ty.t === 'enum') ty.states.forEach((v) => out.push({ k: 'const', v }))
  if (ty.t === 'num') { out.push({ k: 'number', min: ty.min ?? null, max: ty.max ?? null, unit: ty.unit }); if (isTimeUnit(ty.unit) || ty.unit === null) out.push({ k: 'duration' }) }
  if (ty.t === 'sym') out.push({ k: 'symbol' })
  if (ty.t === 'any' || ty.t === 'inst') for (const [name, entity] of Object.entries(ctx.bindings ?? {})) if (assignable(p, { t: 'inst', entity }, ty)) out.push({ k: 'name', name })
  for (const [name, t] of Object.entries(ctx.params ?? {})) if (assignable(p, t, ty)) out.push({ k: 'param', name })
  const fnResult: [Fn, boolean][] = [['+', ty.t === 'num'], ['−', ty.t === 'num'], ['×', ty.t === 'num'], ['÷', ty.t === 'num'], ['min', ty.t === 'num'], ['max', ty.t === 'num'], ['abs', ty.t === 'num'], ['prev', true], ['succ', ty.t === 'sym' && ty.sequential], ['pred', ty.t === 'sym' && ty.sequential], ['since', ty.t === 'num' && (isTimeUnit(ty.unit) || ty.unit === null)], ['heldFor', ty.t === 'num' && (isTimeUnit(ty.unit) || ty.unit === null)], ['period', ty.t === 'period'], ['start', ty.t === 'sym' && ty.ordered], ['end', ty.t === 'sym' && ty.ordered], ['contains', ty.t === 'bool'], ['overlaps', ty.t === 'bool'], ['before', ty.t === 'bool'], ['after', ty.t === 'bool'], ['size', ty.t === 'num'], ['including', ty.t === 'set'], ['excluding', ty.t === 'set']]
  for (const [fn, ok] of fnResult) if (ok || ty.t === 'any') out.push({ k: 'fn', fn, args: ARITY[fn] })
  return out
}


