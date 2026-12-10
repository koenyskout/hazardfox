import { type TimeUnit } from './time'
import type { CmpOp, EventId, Expr, Fn, Quantifier } from './ast'
import type { Id } from '../base/ids'

export const num = (v: number | string, unit?: TimeUnit): Expr => ({ k: 'const', v: String(v), ...(unit ? { unit } : {}) })

export const val = (v: string): Expr => ({ k: 'const', v })

export const variable = (id: Id<'variable'>, ...atNames: string[]): Expr => ({ k: 'var', id, ...(atNames.some(Boolean) ? { at: atNames } : {}) })

/** The value after the operation, x' (postconditions). */
export const primed = (id: Id<'variable'>, ...atNames: string[]): Expr => ({ ...variable(id, ...atNames), next: true } as Expr)

export const ite = (c: Expr, a: Expr, b: Expr): Expr => ({ k: 'ite', c, a, b })

export const caseOf = (on: Expr, arms: [string | string[], Expr][]): Expr => ({ k: 'case', on, arms: arms.map(([v, e]) => ({ vs: [v].flat(), e })) })

export const implies = (a: Expr, b: Expr): Expr => ({ k: 'imp', a, b })

export const iff = (a: Expr, b: Expr): Expr => ({ k: 'iff', a, b })

export const nameRef = (name: string): Expr => ({ k: 'name', name })

export const param = (name: string): Expr => ({ k: 'param', name })

const app = (fn: Fn, ...args: Expr[]): Expr => ({ k: 'app', fn, args })

export const add = (l: Expr, r: Expr) => app('+', l, r)

/** Difference of two numbers, or the time from one timestamp (of a time type) to another, in seconds. */
export const sub = (l: Expr, r: Expr) => app('−', l, r)

export const mul = (l: Expr, r: Expr) => app('×', l, r)

export const div = (l: Expr, r: Expr) => app('÷', l, r)

export const prev = (e: Expr) => app('prev', e)

export const succ = (e: Expr) => app('succ', e)

export const since = (id: EventId): Expr => app('since', { k: 'event', id })

export const heldFor = (e: Expr) => app('heldFor', e)

export const cmp = (op: CmpOp, l: Expr, r: Expr): Expr => ({ k: 'cmp', op, l, r })

export const eq = (l: Expr, r: Expr) => cmp('=', l, r)

export const ne = (l: Expr, r: Expr) => cmp('≠', l, r)

export const lt = (l: Expr, r: Expr) => cmp('<', l, r)

export const le = (l: Expr, r: Expr) => cmp('≤', l, r)

export const gt = (l: Expr, r: Expr) => cmp('>', l, r)

export const ge = (l: Expr, r: Expr) => cmp('≥', l, r)

/** `variable = state` / `variable ≠ state` (the commonest condition). */
export const is = (id: Id<'variable'>, state: string, ...atNames: string[]): Expr => eq(variable(id, ...atNames), val(state))

export const isNot = (id: Id<'variable'>, state: string, ...atNames: string[]): Expr => ne(variable(id, ...atNames), val(state))

export const between = (e: Expr, lo: Expr, hi: Expr): Expr => ({ k: 'between', e, lo, hi })

export const oneOf = (e: Expr, ...set: string[]): Expr => ({ k: 'in', e, set: set.map(val) })

export const and = (...of: Expr[]): Expr => ({ k: 'and', of })

export const or = (...of: Expr[]): Expr => ({ k: 'or', of })

export const not = (e: Expr): Expr => ({ k: 'not', e })

export const inWords = (text: string): Expr => ({ k: 'text', text })

export const quant = (q: Quantifier, name: string, entity: Id<'entity'>, body: Expr): Expr => ({ k: 'quant', q, name, entity, body })

export const count = (name: string, entity: Id<'entity'>, body: Expr): Expr => ({ k: 'count', name, entity, body })

export const some = (name: string, entity: Id<'entity'>, body: Expr) => quant('some', name, entity, body)

export const every = (name: string, entity: Id<'entity'>, body: Expr) => quant('all', name, entity, body)

export const none = (name: string, entity: Id<'entity'>, body: Expr) => quant('none', name, entity, body)

export const HOLE: Expr = { k: 'hole' }

/** Periods: the period from one timestamp to another, its ends, and the relations between periods and timestamps. */
export const period = (start: Expr, end: Expr) => app('period', start, end)

export const startOf = (p: Expr) => app('start', p)

export const endOf = (p: Expr) => app('end', p)

export const contains = (p: Expr, x: Expr) => app('contains', p, x)

export const overlaps = (a: Expr, b: Expr) => app('overlaps', a, b)

export const before = (a: Expr, b: Expr) => app('before', a, b)

export const after = (a: Expr, b: Expr) => app('after', a, b)

/** Sets (of states of an enumeration): `contains(s, x)` is membership; the number of members; the set with a member added or removed. */
export const size = (s: Expr) => app('size', s)

export const including = (s: Expr, x: Expr) => app('including', s, x)

export const excluding = (s: Expr, x: Expr) => app('excluding', s, x)
