import { endsOf, isA, manyEntity } from '../domain/relations'
import { ARITY, at, children } from '../expr/walk'
import { variableName } from '../domain/names'
import { itemsOfKind } from '../project/tree'
import { type CmpOp, type Expr, type Fn, TIME_UNITS } from '../expr/ast'
import type { Id } from '../base/ids'
import { aboutOf, type Variable } from '../domain/variable'
import type { TypeSpec } from '../domain/typeSpec'
import type { Project } from '../project/item'


// ---- types

/** `unit: null` is an unknown unit (result of ×); `any` is the type of an unfinished slot. */
export type Ty =
  | { t: 'any' }
  | { t: 'bool' }
  | { t: 'num'; unit: string | null; min?: number | null; max?: number | null }
  | { t: 'enum'; states: string[]; ordered?: boolean }
  | { t: 'sym'; name: string; ordered: boolean; sequential: boolean }
  | { t: 'inst'; entity: Id<'entity'> }
  | { t: 'event' }

export const BOOL: Ty = { t: 'bool' }
export const ANY: Ty = { t: 'any' }
/** The type of a variable, control-action parameter or struct field. */
export const tyOfSpec = (s: TypeSpec): Ty =>
  s.type === 'boolean' ? BOOL : s.type === 'range' ? { t: 'num', unit: s.unit.trim(), min: s.min, max: s.max } : s.type === 'symbolic' ? { t: 'sym', name: s.symbolicType, ordered: !!s.ordered, sequential: !!s.sequential } : { t: 'enum', states: s.states, ordered: !!s.ordered }
/** Whether values of the type can be compared with < ≤ > ≥ (numbers, ordered symbols, ordered enumerations). */
const hasOrder = (t: Ty): boolean => t.t === 'any' || t.t === 'num' || (t.t === 'sym' && t.ordered) || (t.t === 'enum' && !!t.ordered)
export const isTime = (unit: string | null): boolean => !!unit && (TIME_UNITS as readonly string[]).includes(unit)
const unitOk = (a: string | null, b: string | null) => a === null || b === null || a === b || (isTime(a) && isTime(b))
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))
/** Whether a value of type `from` may stand where `to` is expected. */
function assignable(p: Project, from: Ty, to: Ty): boolean {
  if (from.t === 'any' || to.t === 'any') return true
  if (from.t !== to.t) return false
  switch (from.t) {
    case 'num': return unitOk(from.unit, (to as typeof from).unit)
    case 'enum': return sameSet(from.states, (to as typeof from).states)
    case 'sym': return from.name === (to as typeof from).name
    case 'inst': return isA(p, from.entity, (to as typeof from).entity)
    default: return true
  }
}
function tyName(t: Ty): string {
  switch (t.t) {
    case 'any': return 'anything'
    case 'bool': return 'true / false'
    case 'num': return t.unit ? `number (${t.unit})` : 'number'
    case 'enum': return `one of ${t.states.join(' | ')}`
    case 'sym': return t.name ? `symbol (${t.name})` : 'symbol'
    case 'inst': return 'an instance'
    case 'event': return 'an event'
  }
}

// ---- typing

/** What is in scope for typing: instance names bound by quantifiers (name → entity) and control-action parameters. */
export interface Ctx {
  p: Project; scope?: Record<string, Id<'entity'>>; params?: Record<string, Ty>
  /** primed variables (x') are allowed: postconditions only */
  primes?: boolean
  /** names that stand for an instance of a relationship (an operation's relationship parameter) and may be the single instance name of its predicate */
  rels?: Record<string, Id>
  /** the definition being edited (it may not call itself) */
  self?: Id
  /** quantifier name -> the one instance it ranges over (used to find the instances a condition holds for, `bindings`) */
  pins?: Record<string, string>
}
export interface Diag { path: number[]; msg: string; level: 'error' | 'warning' }

/** The ends of what a variable is about: its owner's, or for a signal / belief those of the world variable it designates. */
export function ownerEnds(p: Project, v: Variable) {
  const w = v.layer === 'domain' ? v : aboutOf(v) ? p.items[aboutOf(v)!] : undefined
  return w?.kind === 'variable' ? endsOf(p, w) : []
}

export const isConst = (e: Expr) => e.k === 'const' || e.k === 'hole'

export function infer(ctx: Ctx, e: Expr, path: number[], d: Diag[], expect: Ty = ANY): Ty {
  const { p } = ctx
  const err = (msg: string, level: Diag['level'] = 'error') => d.push({ path, msg, level })
  const sub = (x: Expr, i: number, ex: Ty = ANY) => infer(ctx, x, [...path, i], d, ex)
  const want = (x: Expr, i: number, ex: Ty): Ty => {
    const t = sub(x, i, ex)
    if (!assignable(p, t, ex)) d.push({ path: [...path, i], msg: `expected ${tyName(ex)}, found ${tyName(t)}`, level: 'error' })
    return t
  }
  /** Two operands of one type: the non-constant one fixes the type of a constant one. */
  const pair = (a: Expr, b: Expr, ia: number, ib: number): [Ty, Ty] => {
    if (isConst(a) && !isConst(b)) { const tb = sub(b, ib); return [sub(a, ia, tb), tb] }
    const ta = sub(a, ia)
    return [ta, sub(b, ib, ta)]
  }
  const nums = (...ts: Ty[]) => ts.every((t) => t.t === 'num' || t.t === 'any')
  switch (e.k) {
    case 'const': {
      if (e.unit) {
        if (e.v.trim() === '') err('incomplete', 'warning')
        else if (!Number.isFinite(Number(e.v))) err(`"${e.v}" is not a number`)
        if (expect.t !== 'any' && !(expect.t === 'num' && (expect.unit === null || isTime(expect.unit)))) err(`a duration is not ${tyName(expect)}`)
        return { t: 'num', unit: e.unit }
      }
      switch (expect.t) {
        case 'any': return ANY
        case 'bool': if (e.v !== 'true' && e.v !== 'false') err(`"${e.v}" is not true or false`); return expect
        case 'num':
          if (e.v.trim() === '') err('incomplete', 'warning')
          else if (!Number.isFinite(Number(e.v))) err(`"${e.v}" is not a number`)
          else if ((expect.min != null && Number(e.v) < expect.min) || (expect.max != null && Number(e.v) > expect.max)) err(`${e.v} is outside the range ${expect.min ?? '…'}–${expect.max ?? '…'}`, 'warning')
          return expect
        case 'enum': if (!expect.states.includes(e.v)) err(`"${e.v}" is not one of ${expect.states.join(', ')}`); return expect
        case 'sym': if (!e.v.trim()) err('empty symbol'); return expect
        default: err(`a constant is not ${tyName(expect)}`); return expect
      }
    }
    case 'var': {
      const v = p.items[e.id]
      if (v?.kind !== 'variable') { err('a variable no longer exists'); return ANY }
      const ends = ownerEnds(p, v)
      if (e.next && !ctx.primes) err("x' (the value after) is only meaningful in a postcondition")
      if (e.at?.length === 1 && e.at[0] && ctx.rels?.[e.at[0]] && ctx.rels[e.at[0]] === v.parent) return tyOfSpec(v)
      ;(e.at ?? []).forEach((n, i) => {
        if (!n) return
        const end = ends[i]
        if (!end) return err(`${variableName(p, v)} has no end ${i + 1} to name`)
        if (!end.many) return err(`end ${i + 1} of ${variableName(p, v)} has a single instance and cannot be named`)
        const ent = ctx.scope?.[n]
        if (!ent) return err(`${n} is not introduced by a quantifier`)
        if (!isA(p, ent, end.entity as Id<'entity'>)) err(`${n} is not a ${p.items[end.entity]?.title || 'matching entity'}`)
      })
      if ((e.at?.length ?? 0) > ends.length) err('more instance names than ends')
      return tyOfSpec(v)
    }
    case 'name': { const ent = ctx.scope?.[e.name]; if (!ent) { err(`${e.name} is not introduced by a quantifier`); return ANY } return { t: 'inst', entity: ent } }
    case 'param': { const t = ctx.params?.[e.name]; if (!t) { err(`no parameter ${e.name}`); return ANY } return t }
    case 'app': {
      if (e.args.length !== ARITY[e.fn]) { err(`${e.fn} takes ${ARITY[e.fn]} argument${ARITY[e.fn] > 1 ? 's' : ''}`); return ANY }
      const [a, b] = e.args
      switch (e.fn) {
        case '+': case '−': case 'min': case 'max': {
          const [ta, tb] = pair(a, b, 0, 1)
          if (!nums(ta, tb)) { d.push({ path, msg: `${e.fn} needs numbers`, level: 'error' }); return { t: 'num', unit: null } }
          const ua = ta.t === 'num' ? ta.unit : null, ub = tb.t === 'num' ? tb.unit : null
          if (!unitOk(ua, ub)) err(`units differ: ${ua || 'none'} and ${ub || 'none'}`)
          return { t: 'num', unit: ua ?? ub }
        }
        case '×': case '÷': {
          const [ta, tb] = pair(a, b, 0, 1)
          if (!nums(ta, tb)) err(`${e.fn} needs numbers`)
          return { t: 'num', unit: null }
        }
        case 'abs': { const t = want(a, 0, { t: 'num', unit: null }); return t.t === 'num' ? t : { t: 'num', unit: null } }
        case 'prev': return sub(a, 0, expect)
        case 'succ': case 'pred': {
          const t = sub(a, 0)
          if (t.t !== 'any' && !(t.t === 'sym' && t.sequential)) err(`${e.fn} needs a sequential symbolic type`)
          return t
        }
        case 'since': want(a, 0, { t: 'event' }); return { t: 'num', unit: 's' }
        case 'heldFor': want(a, 0, BOOL); return { t: 'num', unit: 's' }
      }
      return ANY
    }
    case 'cmp': {
      const [tl, tr] = pair(e.l, e.r, 0, 1)
      if (isConst(e.l) && isConst(e.r) && e.l.k === 'const' && e.r.k === 'const') err('compares two constants')
      if (!assignable(p, tl, tr) && !assignable(p, tr, tl)) err(`cannot compare ${tyName(tl)} with ${tyName(tr)}`)
      const t = tl.t === 'any' ? tr : tl
      if (e.op !== '=' && e.op !== '≠' && !hasOrder(t)) err(`${tyName(t)} has no order`)
      return BOOL
    }
    case 'between': {
      const t = sub(e.e, 0)
      if (!hasOrder(t)) err(`${tyName(t)} has no order`)
      want(e.lo, 1, t); want(e.hi, 2, t)
      return BOOL
    }
    case 'in': {
      const t = sub(e.e, 0)
      if (t.t === 'bool' || t.t === 'inst' || t.t === 'event') err(`"in" does not apply to ${tyName(t)}`)
      e.set.forEach((x, i) => want(x, i + 1, t))
      return BOOL
    }
    case 'ite': {
      want(e.c, 0, BOOL)
      const [ta, tb] = pair(e.a, e.b, 1, 2)
      if (!assignable(p, ta, tb) && !assignable(p, tb, ta)) err(`the branches differ: ${tyName(ta)} and ${tyName(tb)}`)
      return ta.t === 'any' ? tb : ta
    }
    case 'case': {
      const ts = sub(e.on, 0)
      if (ts.t !== 'enum' && ts.t !== 'bool' && ts.t !== 'any') err(`"match" needs an enumerated or yes/no value, found ${tyName(ts)}`)
      const states = ts.t === 'enum' ? ts.states : ts.t === 'bool' ? ['true', 'false'] : null
      const seen = new Set<string>()
      e.arms.forEach((a, i) => {
        if (!a.vs.length) d.push({ path: [...path, i + 1], msg: 'a case needs at least one state', level: 'error' })
        a.vs.forEach((v) => {
          if (states && !states.includes(v)) err(`"${v}" is not one of ${states.join(', ')}`)
          if (seen.has(v)) err(`"${v}" is in more than one case`)
          seen.add(v)
        })
      })
      if (states) { const miss = states.filter((s) => !seen.has(s)); if (miss.length) err(`not covered: ${miss.join(', ')}`) }
      let res: Ty = ANY
      e.arms.forEach((a, i) => {
        const t = sub(a.e, i + 1, res)
        if (res.t === 'any') res = t
        else if (!assignable(p, t, res) && !assignable(p, res, t)) d.push({ path: [...path, i + 1], msg: `the results differ: ${tyName(res)} and ${tyName(t)}`, level: 'error' })
      })
      return res
    }
    case 'not': want(e.e, 0, BOOL); return BOOL
    case 'imp': case 'iff': want(e.a, 0, BOOL); want(e.b, 1, BOOL); return BOOL
    case 'and': case 'or': e.of.forEach((x, i) => want(x, i, BOOL)); return BOOL
    case 'quant': case 'count': {
      const ent = p.items[e.entity]
      if (ent?.kind !== 'entity') err('a quantifier needs an entity')
      else if (!manyEntity(p, ent.id)) err(`${ent.title || 'the entity'} has a single instance`)
      if (!e.name.trim()) err('a quantifier needs a name')
      else if (ctx.scope?.[e.name]) err(`${e.name} is already introduced`)
      infer({ ...ctx, scope: { ...ctx.scope, [e.name]: e.entity } }, e.body, [...path, 0], d, BOOL)
        .t !== 'bool' && d.push({ path: [...path, 0], msg: 'the body must be true / false', level: 'error' })
      return e.k === 'count' ? { t: 'num', unit: null } : BOOL
    }
    case 'call': {
      const d0 = p.items[e.def]
      if (d0?.kind !== 'definition') { err('a definition no longer exists'); return BOOL }
      if (e.args.length !== d0.params.length) err(`${d0.title || 'the definition'} takes ${d0.params.length} argument${d0.params.length === 1 ? '' : 's'}`)
      else d0.params.forEach((q, i) => {
        const ent = ctx.scope?.[e.args[i]]
        if (!ent) err(`${e.args[i] || '?'} is not introduced by a quantifier`)
        else if (!isA(p, ent, q.entity)) err(`${e.args[i]} is not a ${p.items[q.entity]?.title || 'matching entity'}`)
      })
      return BOOL
    }
    case 'text': if (!e.text.trim()) err('empty text'); return BOOL
    case 'event': { const k = p.items[e.id]?.kind; if (k !== 'ca' && k !== 'feedback' && k !== 'operation') err('not a control action, feedback or operation'); return { t: 'event' } }
    case 'hole': err('incomplete', 'warning'); return expect
  }
}

/** Problems of a condition: it must be true / false. Holes give a warning (incomplete), everything else an error. */
export function check(ctx: Ctx, e: Expr): Diag[] {
  const d: Diag[] = []
  const t = infer(ctx, e, [], d, BOOL)
  if (!assignable(ctx.p, t, BOOL)) d.push({ path: [], msg: `a condition must be true / false, found ${tyName(t)}`, level: 'error' })
  return d
}
/** The first error message, or null when the condition is well typed and complete enough. */
export const checkError = (ctx: Ctx, e: Expr): string | null => check(ctx, e).find((x) => x.level === 'error')?.msg ?? null
export function typeOf(ctx: Ctx, e: Expr, expect: Ty = ANY): Ty { return infer(ctx, e, [], [], expect) }

// ---- type-directed editing: what may go where

/** Scope at a path: the names the quantifiers on the way down introduce. */
export function scopeAt(ctx: Ctx, root: Expr, path: number[]): Ctx {
  let scope = { ...ctx.scope }
  let x: Expr | undefined = root
  for (const i of path) {
    if (!x) break
    if (x.k === 'quant' || x.k === 'count') scope = { ...scope, [x.name]: x.entity }
    x = children(x)[i]
  }
  return { ...ctx, scope }
}
/** The type the slot at `path` expects (any when anything may go there, e.g. the left side of a comparison). */
export function slotType(ctx: Ctx, root: Expr, path: number[]): Ty {
  if (!path.length) return BOOL
  const parent = at(root, path.slice(0, -1))
  const i = path[path.length - 1]
  if (!parent) return ANY
  const c = scopeAt(ctx, root, path.slice(0, -1))
  switch (parent.k) {
    case 'not': case 'and': case 'or': case 'imp': case 'iff': case 'quant': case 'count': return BOOL
    case 'ite': return i === 0 ? BOOL : i === 1 ? ANY : typeOf(c, parent.a)
    case 'case': return i <= 1 ? ANY : typeOf(c, parent.arms[0].e)
    case 'cmp': return i === 1 ? typeOf(c, parent.l) : ANY
    case 'between': return i === 0 ? ANY : typeOf(c, parent.e)
    case 'in': return i === 0 ? ANY : typeOf(c, parent.e)
    case 'app':
      switch (parent.fn) {
        case 'since': return { t: 'event' }
        case 'heldFor': return BOOL
        case 'abs': return { t: 'num', unit: null }
        case 'succ': case 'pred': case 'prev': return ANY
        default: return i === 1 ? typeOf(c, parent.args[0]) : { t: 'num', unit: null }
      }
    default: return ANY
  }
}
/** Operators that may follow a left side of this type. */
export const opsFor = (t: Ty): readonly (CmpOp | 'between' | 'in')[] =>
  t.t === 'num' ? ['=', '≠', '<', '≤', '>', '≥', 'between', 'in'] : t.t === 'sym' ? (t.ordered ? ['=', '≠', '<', '≤', '>', '≥', 'between', 'in'] : ['=', '≠', 'in']) : t.t === 'enum' ? (t.ordered ? ['=', '≠', '<', '≤', '>', '≥', 'between', 'in'] : ['=', '≠', 'in']) : t.t === 'bool' ? ['=', '≠'] : t.t === 'inst' ? ['=', '≠'] : []
export type Candidate =
  | { k: 'var'; id: Id<'variable'>; ends: { end: number; entity: Id<'entity'>; many: boolean; names: string[] }[] }
  | { k: 'const'; v: string }
  | { k: 'number'; min: number | null; max: number | null; unit: string | null }
  | { k: 'duration' }
  | { k: 'symbol' }
  | { k: 'name'; name: string }
  | { k: 'param'; name: string }
  | { k: 'fn'; fn: Fn; args: number }
/** Everything that may fill a slot of type `ty` (always well typed): variables with the instance names their ends accept, constants, instance names, parameters, functions. */
export function fills(ctx: Ctx, ty: Ty): Candidate[] {
  const { p } = ctx
  const out: Candidate[] = []
  for (const v of itemsOfKind(p, 'variable')) {
    if (!assignable(p, tyOfSpec(v), ty)) continue
    const ends = ownerEnds(p, v).map((e, end) => ({ end, entity: e.entity as Id<'entity'>, many: e.many, names: e.many ? Object.entries(ctx.scope ?? {}).filter(([, ent]) => isA(p, ent, e.entity as Id<'entity'>)).map(([n]) => n) : [] }))
    out.push({ k: 'var', id: v.id, ends })
  }
  if (ty.t === 'bool') out.push({ k: 'const', v: 'true' }, { k: 'const', v: 'false' })
  if (ty.t === 'enum') ty.states.forEach((v) => out.push({ k: 'const', v }))
  if (ty.t === 'num') { out.push({ k: 'number', min: ty.min ?? null, max: ty.max ?? null, unit: ty.unit }); if (isTime(ty.unit) || ty.unit === null) out.push({ k: 'duration' }) }
  if (ty.t === 'sym') out.push({ k: 'symbol' })
  if (ty.t === 'any' || ty.t === 'inst') for (const [name, entity] of Object.entries(ctx.scope ?? {})) if (assignable(p, { t: 'inst', entity }, ty)) out.push({ k: 'name', name })
  for (const [name, t] of Object.entries(ctx.params ?? {})) if (assignable(p, t, ty)) out.push({ k: 'param', name })
  const fnResult: [Fn, boolean][] = [['+', ty.t === 'num'], ['−', ty.t === 'num'], ['×', ty.t === 'num'], ['÷', ty.t === 'num'], ['min', ty.t === 'num'], ['max', ty.t === 'num'], ['abs', ty.t === 'num'], ['prev', true], ['succ', ty.t === 'sym' && ty.sequential], ['pred', ty.t === 'sym' && ty.sequential], ['since', ty.t === 'num' && (isTime(ty.unit) || ty.unit === null)], ['heldFor', ty.t === 'num' && (isTime(ty.unit) || ty.unit === null)]]
  for (const [fn, ok] of fnResult) if (ok || ty.t === 'any') out.push({ k: 'fn', fn, args: ARITY[fn] })
  return out
}


