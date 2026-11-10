import { mention, mentions } from './mention'
import type { CmpOp, EventId, Expr, Fn, Id, Project, Quant, TimeUnit } from './types'

/** The data layer of the expression language: node constructors and traversal (no typing, evaluation or text; see lang/). */

export const ARITY: Record<Fn, number> = { '+': 2, '−': 2, '×': 2, '÷': 2, min: 2, max: 2, abs: 1, prev: 1, succ: 1, pred: 1, since: 1, heldFor: 1 }

export const children = (e: Expr): Expr[] => {
  switch (e.k) {
    case 'app': return e.args
    case 'cmp': return [e.l, e.r]
    case 'between': return [e.e, e.lo, e.hi]
    case 'in': return [e.e, ...e.set]
    case 'not': return [e.e]
    case 'and': case 'or': return e.of
    case 'quant': case 'count': return [e.body]
    case 'ite': return [e.c, e.a, e.b]
    case 'case': return [e.on, ...e.arms.map((a) => a.e), e.other]
    case 'imp': case 'iff': return [e.a, e.b]
    default: return []
  }
}
/** The same condition without redundant structure: a one-member and/or is its member, nested and-in-and / or-in-or are one list, `not not x` is x. Same meaning; unfilled slots stay. */
export function simplify(e: Expr): Expr {
  const x = mapChildren(e, (c) => simplify(c))
  if (x.k === 'and' || x.k === 'or') {
    const of = x.of.flatMap((m) => (m.k === x.k ? m.of : [m]))
    return of.length === 1 && of[0].k !== 'hole' ? of[0] : of.length === x.of.length && of.every((m, i) => m === x.of[i]) ? x : { ...x, of }
  }
  if (x.k === 'not' && x.e.k === 'not') return x.e.e
  return x
}
/** The same node with its children replaced by `f(child, index)`. */
export function mapChildren(e: Expr, f: (c: Expr, i: number) => Expr): Expr {
  switch (e.k) {
    case 'app': return { ...e, args: e.args.map(f) }
    case 'cmp': return { ...e, l: f(e.l, 0), r: f(e.r, 1) }
    case 'between': return { ...e, e: f(e.e, 0), lo: f(e.lo, 1), hi: f(e.hi, 2) }
    case 'in': return { ...e, e: f(e.e, 0), set: e.set.map((x, i) => f(x, i + 1)) }
    case 'not': return { ...e, e: f(e.e, 0) }
    case 'and': case 'or': return { ...e, of: e.of.map(f) }
    case 'quant': case 'count': return { ...e, body: f(e.body, 0) }
    case 'ite': return { ...e, c: f(e.c, 0), a: f(e.a, 1), b: f(e.b, 2) }
    case 'case': return { ...e, on: f(e.on, 0), arms: e.arms.map((a, i) => ({ ...a, e: f(a.e, i + 1) })), other: f(e.other, e.arms.length + 1) }
    case 'imp': case 'iff': return { ...e, a: f(e.a, 0), b: f(e.b, 1) }
    default: return e
  }
}
export const walk = (e: Expr, f: (x: Expr) => void): void => { f(e); children(e).forEach((c) => walk(c, f)) }
/** The node at a path of child indices. */
export const at = (e: Expr, path: number[]): Expr | undefined => path.reduce<Expr | undefined>((x, i) => (x ? children(x)[i] : undefined), e)
/** Replace the node at a path. */
export const replaceAt = (e: Expr, path: number[], to: Expr): Expr => (path.length ? mapChildren(e, (c, i) => (i === path[0] ? replaceAt(c, path.slice(1), to) : c)) : to)
/** Items an expression refers to: variables, events, quantified entities, and `@[id]` mentions in words. */
export function refsOf(e: Expr): Id[] {
  const out = new Set<Id>()
  walk(e, (x) => { if (x.k === 'var' || x.k === 'event') out.add(x.id); else if (x.k === 'quant' || x.k === 'count') out.add(x.entity); else if (x.k === 'call') out.add(x.def); else if (x.k === 'text') mentions(x.text).forEach((m) => out.add(m)) })
  return [...out]
}
/** Rewrite the ids an expression refers to (`f` returns the new id, or null to leave it). */
export function mapRefs(e: Expr, f: (id: Id) => Id | null): Expr {
  const m = mapChildren(e, (c) => mapRefs(c, f))
  if (m.k === 'var' || m.k === 'event') return { ...m, id: (f(m.id) ?? m.id) as never }
  if (m.k === 'quant' || m.k === 'count') return { ...m, entity: (f(m.entity) ?? m.entity) as Id<'entity'> }
  if (m.k === 'call') return { ...m, def: (f(m.def) ?? m.def) as Id<'definition'> }
  if (m.k === 'text') return { ...m, text: mentions(m.text).reduce((t, id) => { const to = f(id); return to && to !== id ? t.split(mention(id)).join(mention(to)) : t }, m.text) }
  return m
}
/** The expression without what refers to `id`: a comparison that mentions it is dropped from its and / or (a group left empty, and a negation or quantifier of nothing, goes too); words keep the text. Null when nothing is left. */
export function dropRef(e: Expr, id: Id): Expr | null {
  switch (e.k) {
    case 'and': case 'or': {
      const of = e.of.flatMap((c) => dropRef(c, id) ?? [])
      return of.length === 0 ? null : of.length === 1 && of.length !== e.of.length ? of[0] : { ...e, of }
    }
    case 'not': { const x = dropRef(e.e, id); return x && { ...e, e: x } }
    case 'quant': case 'count': { if (e.entity === id) return null; const b = dropRef(e.body, id); return b && { ...e, body: b } }
    case 'text': return e
    default: return refsOf(e).includes(id) ? null : e
  }
}

// ---- constructors (examples, tests, editors)

export const num = (v: number | string, unit?: TimeUnit): Expr => ({ k: 'const', v: String(v), ...(unit ? { unit } : {}) })
export const val = (v: string): Expr => ({ k: 'const', v })
export const variable = (id: Id<'variable'>, ...atNames: string[]): Expr => ({ k: 'var', id, ...(atNames.some(Boolean) ? { at: atNames } : {}) })
/** The value after the operation, x' (postconditions). */
export const primed = (id: Id<'variable'>, ...atNames: string[]): Expr => ({ ...variable(id, ...atNames), next: true } as Expr)
export const ite = (c: Expr, a: Expr, b: Expr): Expr => ({ k: 'ite', c, a, b })
export const caseOf = (on: Expr, arms: [string, Expr][], other: Expr): Expr => ({ k: 'case', on, arms: arms.map(([v, e]) => ({ v, e })), other })
export const implies = (a: Expr, b: Expr): Expr => ({ k: 'imp', a, b })
export const iff = (a: Expr, b: Expr): Expr => ({ k: 'iff', a, b })
export const nameRef = (name: string): Expr => ({ k: 'name', name })
export const param = (name: string): Expr => ({ k: 'param', name })
const app = (fn: Fn, ...args: Expr[]): Expr => ({ k: 'app', fn, args })
export const add = (l: Expr, r: Expr) => app('+', l, r)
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
export const quant = (q: Quant, name: string, entity: Id<'entity'>, body: Expr): Expr => ({ k: 'quant', q, name, entity, body })
export const count = (name: string, entity: Id<'entity'>, body: Expr): Expr => ({ k: 'count', name, entity, body })
export const some = (name: string, entity: Id<'entity'>, body: Expr) => quant('some', name, entity, body)
export const every = (name: string, entity: Id<'entity'>, body: Expr) => quant('all', name, entity, body)
export const none = (name: string, entity: Id<'entity'>, body: Expr) => quant('none', name, entity, body)
export const HOLE: Expr = { k: 'hole' }

/** Whether an expression names an instance or parameter among `names` (as `at` of a variable, a name or a parameter). */
export function usesNames(e: Expr, names: string[]): boolean {
  let hit = false
  walk(e, (x) => { if ((x.k === 'var' && (x.at ?? []).some((n) => names.includes(n))) || ((x.k === 'name' || x.k === 'param') && names.includes(x.name)) || (x.k === 'call' && x.args.some((n) => names.includes(n)))) hit = true })
  return hit
}
/** The expression with instance or parameter name `from` renamed to `to`. */
export function renameName(e: Expr, from: string, to: string): Expr {
  const m = mapChildren(e, (c) => renameName(c, from, to))
  if (m.k === 'var' && m.at) return { ...m, at: m.at.map((n) => (n === from ? to : n)) }
  if ((m.k === 'name' || m.k === 'param') && m.name === from) return { ...m, name: to }
  if (m.k === 'call') return { ...m, args: m.args.map((n) => (n === from ? to : n)) }
  return m
}
/** Calls of named conditions replaced by their bodies (parameters by the instance names given; bound names renamed apart from every name in the expression, the arguments and `used`). A call that cannot be inlined (missing or empty definition, wrong arity, recursion) stays. */
export function unfold(p: Project, e: Expr, used: string[] = []): Expr {
  const taken = new Set(used)
  walk(e, (x) => { if (x.k === 'quant' || x.k === 'count') taken.add(x.name); else if (x.k === 'call') x.args.forEach((a) => taken.add(a)) })
  const rename = (x: Expr, m: Record<string, string>): Expr => {
    if (x.k === 'quant' || x.k === 'count') {
      let n = x.name
      for (let i = 2; taken.has(n); i++) n = x.name + i
      taken.add(n)
      return { ...x, name: n, body: rename(x.body, { ...m, [x.name]: n }) }
    }
    const r = mapChildren(x, (c) => rename(c, m))
    if (r.k === 'name' && m[r.name]) return { ...r, name: m[r.name] }
    if (r.k === 'var' && r.at) return { ...r, at: r.at.map((n) => m[n] ?? n) }
    if (r.k === 'call') return { ...r, args: r.args.map((n) => m[n] ?? n) }
    return r
  }
  const go = (x: Expr, depth: number): Expr => {
    if (x.k !== 'call') return mapChildren(x, (c) => go(c, depth))
    const d = p.items[x.def]
    if (d?.kind !== 'definition' || !d.body || depth > 12 || d.params.length !== x.args.length) return x
    return go(rename(d.body, Object.fromEntries(d.params.map((q, i) => [q.name, x.args[i]]))), depth + 1)
  }
  return go(e, 0)
}

