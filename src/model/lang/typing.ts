import { isTimeUnit } from '../expr/time'
import { ARITY, children } from '../expr/walk'
import { litOf } from './literals'
import { satisfies } from './litCmp'
import { type Expr, isEventItem } from '../expr/ast'
import type { Id, ItemOf } from '../base/ids'
import type { TypeSpec } from '../types/typeSpec'
import type { Project } from '../project/item'
import { world } from './scope'


// ---- types

/** `unit: null` is an unknown unit (result of ×); `any` is the type of an unfinished slot. */
export type Ty =
  | { t: 'any' }
  | { t: 'bool' }
  | { t: 'num'; unit: string | null; min?: number | null; max?: number | null }
  | { t: 'enum'; states: string[]; ordered?: boolean }
  | { t: 'sym'; name: string; ordered: boolean; sequential: boolean }
  | { t: 'period'; name: string; ordered: boolean }
  /** a set of states of an enumeration (`states` empty: any set, used for slots) */
  | { t: 'set'; states: string[] }
  | { t: 'inst'; entity: Id<'entity'> }
  | { t: 'event' }

export const BOOL: Ty = { t: 'bool' }
export const ANY: Ty = { t: 'any' }
/** The type of a variable, control-action parameter or struct field. */
export const tyOfSpec = (s: TypeSpec): Ty =>
  s.type === 'boolean' ? BOOL : s.type === 'range' ? { t: 'num', unit: s.unit.trim(), min: s.min, max: s.max } : s.type === 'symbolic' ? { t: 'sym', name: s.symbolicType, ordered: !!s.ordered, sequential: !!s.sequential } : s.type === 'period' ? { t: 'period', name: s.symbolicType, ordered: !!s.ordered } : s.type === 'set' ? { t: 'set', states: s.states } : { t: 'enum', states: s.states, ordered: !!s.ordered }
/** Whether a named symbolic type holds points in time (subtracting two gives seconds). */
export const isTimeType = (p: Project, name: string) => !!name && !!p.symbolicTypes?.[name]?.time
/** Whether values of the type can be compared with < ≤ > ≥ (numbers, ordered symbols, ordered enumerations). */
const hasOrder = (t: Ty): boolean => t.t === 'any' || t.t === 'num' || (t.t === 'sym' && t.ordered) || (t.t === 'enum' && !!t.ordered)
const unitOk = (a: string | null, b: string | null) => a === null || b === null || a === b || (isTimeUnit(a) && isTimeUnit(b))
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))
/** Whether a value of type `from` may stand where `to` is expected. */
export function assignable(p: Project, from: Ty, to: Ty): boolean {
  if (from.t === 'any' || to.t === 'any') return true
  if (from.t !== to.t) return false
  switch (from.t) {
    case 'num': return unitOk(from.unit, (to as typeof from).unit)
    case 'enum': return sameSet(from.states, (to as typeof from).states)
    case 'set': return !from.states.length || !(to as typeof from).states.length || sameSet(from.states, (to as typeof from).states)
    case 'sym': return from.name === (to as typeof from).name
    case 'period': return !from.name || !(to as typeof from).name || from.name === (to as typeof from).name
    case 'inst': return world.isA(p, from.entity, (to as typeof from).entity)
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
    case 'period': return t.name ? `period (${t.name})` : 'period'
    case 'set': return t.states.length ? `set of ${t.states.join(' | ')}` : 'a set'
    case 'inst': return 'an instance'
    case 'event': return 'an event'
  }
}

// ---- typing

/** What is in scope for typing: instance names bound by quantifiers (name → entity) and control-action parameters. */
export interface TypeCtx {
  p: Project; bindings?: Record<string, Id<'entity'>>; params?: Record<string, Ty>
  /** primed variables (x') are allowed: postconditions only */
  primes?: boolean
  /** names that stand for an instance of a relationship (an operation's relationship parameter) and may be the single instance name of its predicate */
  rels?: Record<string, Id>
  /** names in `bindings` that are parameters of the operation or definition (the rest are bound by quantifiers or by the variable's own instance) */
  given?: string[]
  /** the definition being edited (it may not call itself) */
  self?: Id
  /** quantifier name -> the one instance it ranges over (used to find the instances a condition holds for, `bindings`) */
  pins?: Record<string, string>
}
interface Diag { path: number[]; msg: string; level: 'error' | 'warning' }

/** The ends of what a variable is about: its owner's, or for a signal / belief those of the world variable it designates. */
export function ownerEnds(p: Project, v: ItemOf<'variable'>) {
  const about = 'about' in v ? v.about : null
  const w = v.layer === 'domain' ? v : about ? p.items[about] : undefined
  return w?.kind === 'variable' ? world.endsOf(p, w) : []
}

export const isConst = (e: Expr) => e.k === 'const' || e.k === 'hole'

export function infer(ctx: TypeCtx, e: Expr, path: number[], d: Diag[], expect: Ty = ANY): Ty {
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
        if (expect.t !== 'any' && !(expect.t === 'num' && (expect.unit === null || isTimeUnit(expect.unit)))) err(`a duration is not ${tyName(expect)}`)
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
        if (!end) return err(`${world.variableName(p, v)} has no end ${i + 1} to name`)
        if (!end.many) return err(`end ${i + 1} of ${world.variableName(p, v)} has a single instance and cannot be named`)
        const ent = ctx.bindings?.[n]
        if (!ent) return err(`${n} is not introduced by a quantifier`)
        if (!world.isA(p, ent, end.entity)) err(`${n} is not a ${p.items[end.entity]?.title || 'matching entity'}`)
      })
      if ((e.at?.length ?? 0) > ends.length) err('more instance names than ends')
      ends.forEach((end, i) => { if (end.many && !e.at?.[i]) err(`${world.variableName(p, v)}: name the ${p.items[end.entity]?.title || 'instance'} it is about (bind one with some / all, or use a parameter)`) })
      return tyOfSpec(v)
    }
    case 'name': { const ent = ctx.bindings?.[e.name]; if (!ent) { err(`${e.name} is not introduced by a quantifier`); return ANY } return { t: 'inst', entity: ent } }
    case 'param': { const t = ctx.params?.[e.name]; if (!t) { err(`no parameter ${e.name}`); return ANY } return t }
    case 'app': {
      if (e.args.length !== ARITY[e.fn]) { err(`${e.fn} takes ${ARITY[e.fn]} argument${ARITY[e.fn] > 1 ? 's' : ''}`); return ANY }
      const [a, b] = e.args
      switch (e.fn) {
        case '+': case '−': case 'min': case 'max': {
          const [ta, tb] = pair(a, b, 0, 1)
          if (e.fn === '−' && (ta.t === 'sym' || tb.t === 'sym')) {
            // the time between two points in time
            const st = [ta, tb].find((t) => t.t === 'sym') as Extract<Ty, { t: 'sym' }>
            if (![ta, tb].every((t) => t.t === 'any' || (t.t === 'sym' && t.name === st.name))) err(`− needs two points in time of one type, found ${tyName(ta)} and ${tyName(tb)}`)
            else if (!isTimeType(p, st.name)) err(`${tyName(st)} is not a time type, so its values have no distance`)
            return { t: 'num', unit: 's' }
          }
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
        case 'period': {
          const [ta, tb] = pair(a, b, 0, 1)
          const ts = [ta, tb].filter((t) => t.t === 'sym')[0] ?? ANY
          for (const t of [ta, tb]) if (t.t !== 'any' && t.t !== 'sym') err(`a period runs from one ${t.t === 'period' ? 'timestamp' : 'symbolic value'} to another, found ${tyName(t)}`)
          if (ts.t === 'sym' && !ts.ordered) err(`${tyName(ts)} is not ordered, so it cannot bound a period`)
          if (ta.t === 'sym' && tb.t === 'sym' && ta.name !== tb.name) err('the two ends are of different types')
          return ts.t === 'sym' ? { t: 'period', name: ts.name, ordered: ts.ordered } : { t: 'period', name: '', ordered: true }
        }
        case 'start': case 'end': {
          const t = sub(a, 0)
          if (t.t !== 'any' && t.t !== 'period') { err(`${e.fn} needs a period, found ${tyName(t)}`); return ANY }
          return t.t === 'period' ? { t: 'sym', name: t.name, ordered: t.ordered, sequential: false } : ANY
        }
        case 'size': {
          const t = sub(a, 0)
          if (t.t !== 'any' && t.t !== 'set') err(`size needs a set, found ${tyName(t)}`)
          return { t: 'num', unit: '' }
        }
        case 'including': case 'excluding': {
          const t = sub(a, 0)
          if (t.t !== 'any' && t.t !== 'set') { err(`${e.fn} needs a set first, found ${tyName(t)}`); return ANY }
          if (t.t === 'set') want(b, 1, { t: 'enum', states: t.states })
          else sub(b, 1)
          return t
        }
        case 'contains': case 'overlaps': case 'before': case 'after': {
          if (e.fn === 'contains') {
            const probe = infer(ctx, a, [...path, 0], [], ANY)
            if (probe.t === 'set') { sub(a, 0); want(b, 1, { t: 'enum', states: probe.states }); return BOOL }
          }
          const stamp = (t: Ty): Ty => (t.t === 'period' ? { t: 'sym', name: t.name, ordered: t.ordered, sequential: false } : t.t === 'sym' ? t : ANY)
          const exp = (x: Expr, t: Ty): Ty => (isConst(x) ? (e.fn === 'overlaps' ? t : stamp(t)) : ANY)
          const [ta, tb] = isConst(a) && !isConst(b) ? (() => { const y = sub(b, 1); return [sub(a, 0, exp(a, y)), y] as [Ty, Ty] })() : (() => { const x = sub(a, 0); return [x, sub(b, 1, exp(b, x))] as [Ty, Ty] })()
          const what = e.fn === 'overlaps' ? 'a period' : e.fn === 'contains' ? 'a period first and a timestamp or period second' : 'a period or timestamp'
          const okA = ta.t === 'any' || ta.t === 'period' || (ta.t === 'sym' && (e.fn === 'before' || e.fn === 'after'))
          const okB = tb.t === 'any' || tb.t === 'period' || (tb.t === 'sym' && e.fn !== 'overlaps')
          if (!okA || !okB) err(`${e.fn} needs ${what}, found ${tyName(okA ? tb : ta)}`)
          else {
            for (const t of [ta, tb]) if (t.t === 'sym' && !t.ordered) err(`${tyName(t)} is not ordered`)
            const nm = (t: Ty) => (t.t === 'period' || t.t === 'sym' ? t.name : null)
            if (nm(ta) !== null && nm(tb) !== null && nm(ta) !== nm(tb)) err('the two sides are of different timestamp types')
          }
          return BOOL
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
      else if (!world.manyEntity(p, ent.id)) err(`${ent.title || 'the entity'} has a single instance`)
      if (!e.name.trim()) err('a quantifier needs a name')
      else if (ctx.bindings?.[e.name]) err(`${e.name} is already introduced`)
      infer({ ...ctx, bindings: { ...ctx.bindings, [e.name]: e.entity } }, e.body, [...path, 0], d, BOOL)
        .t !== 'bool' && d.push({ path: [...path, 0], msg: 'the body must be true / false', level: 'error' })
      return e.k === 'count' ? { t: 'num', unit: null } : BOOL
    }
    case 'call': {
      const d0 = p.items[e.def]
      if (d0?.kind !== 'definition') { err('a definition no longer exists'); return BOOL }
      if (e.args.length !== d0.params.length) err(`${d0.title || 'the definition'} takes ${d0.params.length} argument${d0.params.length === 1 ? '' : 's'}`)
      else d0.params.forEach((q, i) => {
        const ent = ctx.bindings?.[e.args[i]]
        if (!ent) err(`${e.args[i] || '?'} is not introduced by a quantifier`)
        else if (!world.isA(p, ent, q.entity)) err(`${e.args[i]} is not a ${p.items[q.entity]?.title || 'matching entity'}`)
      })
      return defType(p, d0, ctx.self)
    }
    case 'member': {
      const ent = p.items[e.entity], own = ctx.bindings?.[e.name]
      if (e.next && !ctx.primes) err("an instance after the operation (′) is only meaningful in a postcondition")
      if (ent?.kind !== 'entity') err('an entity no longer exists')
      else if (!own) err(`${e.name || '?'} is not introduced by a quantifier or parameter`)
      else if (!world.isA(p, own, ent.id) && !world.isA(p, ent.id, own)) err(`${e.name} can never be a ${ent.title || 'instance of that entity'}`)
      return BOOL
    }
    case 'text': if (!e.text.trim()) err('empty text'); return BOOL
    case 'event': { if (!isEventItem(p.items[e.id])) err('not a control action, feedback, information or operation'); return { t: 'event' } }
    case 'hole': err('incomplete', 'warning'); return expect
  }
}

/** Problems of a condition: it must be true / false. Holes give a warning (incomplete), everything else an error. */
const typing = new Set<Id>()
/** The type of a definition's body (a definition may name a value of any type: `Total(o)`, `Due(o)`); true / false while it has none, any while it is being typed (a cycle, reported by `def-cycle`). */
function defType(p: Project, d: ItemOf<'definition'>, self?: Id): Ty {
  if (!d.body) return BOOL
  if (typing.has(d.id) || d.id === self) return ANY
  typing.add(d.id)
  try { return infer({ p, bindings: Object.fromEntries(d.params.map((x) => [x.name, x.entity])) }, d.body, [], [], ANY) } finally { typing.delete(d.id) }
}

/** Type errors of an expression of any type (a definition's body): like `check`, without requiring true / false; an event alone is no value. */
export function checkTerm(ctx: TypeCtx, e: Expr): Diag[] {
  const d: Diag[] = []
  if (infer(ctx, e, [], d, ANY).t === 'event') d.push({ path: [], msg: 'an event is not a value: use since(…) or occurs', level: 'error' })
  zeroDivisors(ctx.p, e, [], d)
  return d
}

export function check(ctx: TypeCtx, e: Expr): Diag[] {
  const d: Diag[] = []
  const t = infer(ctx, e, [], d, BOOL)
  if (!assignable(ctx.p, t, BOOL)) d.push({ path: [], msg: `a condition must be true / false, found ${tyName(t)}`, level: 'error' })
  zeroDivisors(ctx.p, e, [], d)
  return d
}

/** Divisions by 0 have no value (the result is unknown, like a missing value, which would hide the mistake), so they are reported: a constant divisor 0 is an error; a variable divisor whose range admits 0 a warning, unless an enclosing guard keeps it away from 0 (`if d ≠ 0 then … ÷ d else …`, `d > 0 and … ÷ d …`, `if d > 0 then …`). */
function zeroDivisors(p: Project, e: Expr, guards: Expr[], out: Diag[]) {
  if (e.k === 'app' && e.fn === '÷') {
    const b = e.args[1]
    if (b?.k === 'const' && Number(b.v) === 0 && b.v.trim() !== '') out.push({ path: [], msg: 'division by 0', level: 'error' })
    else if (b?.k === 'var') {
      const v = p.items[b.id]
      const admitsZero = v?.kind === 'variable' && v.type === 'range' && (v.min == null || v.min <= 0) && (v.max == null || v.max >= 0)
      const guarded = guards.some((g) => { const l = litOf(g).lit; return l?.kind === 'value' && l.id === b.id && (l.at ?? []).join('|') === (b.at ?? []).join('|') && v?.kind === 'variable' && satisfies(v, l.c, '0') === false })
      if (admitsZero && !guarded) out.push({ path: [], msg: `the divisor ${v.title || 'variable'} can be 0, where the division has no value; guard it (if ${v.title || 'it'} ≠ 0 then … else …)`, level: 'warning' })
    }
  }
  if (e.k === 'ite') { zeroDivisors(p, e.c, guards, out); zeroDivisors(p, e.a, [...guards, e.c], out); zeroDivisors(p, e.b, [...guards, { k: 'not', e: e.c }], out); return }
  if (e.k === 'imp') { zeroDivisors(p, e.a, guards, out); zeroDivisors(p, e.b, [...guards, e.a], out); return }
  if (e.k === 'and') { e.of.forEach((x, i) => zeroDivisors(p, x, [...guards, ...e.of.filter((_, j) => j !== i)], out)); return }
  for (const c of children(e)) zeroDivisors(p, c, guards, out)
}
/** The first error message, or null when the condition is well typed and complete enough. */
export const checkError = (ctx: TypeCtx, e: Expr): string | null => check(ctx, e).find((x) => x.level === 'error')?.msg ?? null
export function typeOf(ctx: TypeCtx, e: Expr, expect: Ty = ANY): Ty { return infer(ctx, e, [], [], expect) }
