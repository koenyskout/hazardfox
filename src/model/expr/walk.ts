import { mention, mentions } from '../base/mention'
import { type EventId, type Expr, type Fn, unreachable } from './ast'
import type { Id } from '../base/ids'

/** The data layer of the expression language: traversal (constructors are in build.ts) (no typing, evaluation or text; see lang/). */

export const ARITY: Record<Fn, number> = { '+': 2, '−': 2, '×': 2, '÷': 2, min: 2, max: 2, abs: 1, prev: 1, succ: 1, pred: 1, since: 1, heldFor: 1, period: 2, start: 1, end: 1, contains: 2, overlaps: 2, before: 2, after: 2, size: 1, including: 2, excluding: 2 }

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
    case 'case': return [e.on, ...e.arms.map((a) => a.e)]
    case 'imp': case 'iff': return [e.a, e.b]
    case 'const': case 'var': case 'name': case 'param': case 'call': case 'text': case 'event': case 'hole': case 'member': return []
    default: return unreachable(e)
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
    case 'case': return { ...e, on: f(e.on, 0), arms: e.arms.map((a, i) => ({ ...a, e: f(a.e, i + 1) })) }
    case 'imp': case 'iff': return { ...e, a: f(e.a, 0), b: f(e.b, 1) }
    case 'const': case 'var': case 'name': case 'param': case 'call': case 'text': case 'event': case 'hole': case 'member': return e
    default: return unreachable(e)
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
  walk(e, (x) => { if (x.k === 'var' || x.k === 'event') out.add(x.id); else if (x.k === 'quant' || x.k === 'count' || x.k === 'member') out.add(x.entity); else if (x.k === 'call') out.add(x.def); else if (x.k === 'text') mentions(x.text).forEach((m) => out.add(m)) })
  return [...out]
}
/** Rewrite the ids an expression refers to (`f` returns the new id, or null to leave it). */
export function mapRefs(e: Expr, f: (id: Id) => Id | null): Expr {
  const m = mapChildren(e, (c) => mapRefs(c, f))
  if (m.k === 'var') return { ...m, id: (f(m.id) ?? m.id) }
  if (m.k === 'event') return { ...m, id: (f(m.id) ?? m.id) as EventId }
  if (m.k === 'quant' || m.k === 'count' || m.k === 'member') return { ...m, entity: (f(m.entity) ?? m.entity) }
  if (m.k === 'call') return { ...m, def: (f(m.def) ?? m.def) }
  if (m.k === 'text') return { ...m, text: mentions(m.text).reduce((t, id) => { const to = f(id); return to && to !== id ? t.split(mention(id)).join(mention(to)) : t }, m.text) }
  return m
}
/** The expression without the comparisons `hit` selects: such a comparison is dropped from its and / or (a group left empty, and a negation or quantifier of nothing, goes too); words keep the text. `header` also drops a quantifier or count whose own binder it selects. */
function without(e: Expr, hit: (leaf: Expr) => boolean, header: (q: Extract<Expr, { k: 'quant' | 'count' }>) => boolean = () => false): Expr | null {
  const go = (x: Expr): Expr | null => {
    switch (x.k) {
      case 'and': case 'or': {
        const of = x.of.flatMap((c) => go(c) ?? [])
        return of.length === 0 ? null : of.length === 1 && of.length !== x.of.length ? of[0] : { ...x, of }
      }
      case 'not': { const y = go(x.e); return y && { ...x, e: y } }
      case 'quant': case 'count': { if (header(x)) return null; const b = go(x.body); return b && { ...x, body: b } }
      case 'text': return x
      default: return hit(x) ? null : x
    }
  }
  return go(e)
}
const dropRef = (e: Expr, id: Id) => without(e, (x) => refsOf(x).includes(id), (q) => q.entity === id)

/** The condition without the comparisons that mention one of the instance or parameter names. */
export const dropNames = (e: Expr, names: string[]): Expr | null => without(e, (x) => usesNames(x, names))

/** Whether an expression names an instance or parameter among `names` (as `at` of a variable, a name or a parameter). */
export function usesNames(e: Expr, names: string[]): boolean {
  let hit = false
  walk(e, (x) => { if ((x.k === 'var' && (x.at ?? []).some((n) => names.includes(n))) || ((x.k === 'name' || x.k === 'param' || x.k === 'member') && names.includes(x.name)) || (x.k === 'call' && x.args.some((n) => names.includes(n)))) hit = true })
  return hit
}
/** The expression with instance or parameter name `from` renamed to `to`. */
export function renameName(e: Expr, from: string, to: string): Expr {
  const m = mapChildren(e, (c) => renameName(c, from, to))
  if (m.k === 'var' && m.at) return { ...m, at: m.at.map((n) => (n === from ? to : n)) }
  if ((m.k === 'name' || m.k === 'param' || m.k === 'member') && m.name === from) return { ...m, name: to }
  if (m.k === 'call') return { ...m, args: m.args.map((n) => (n === from ? to : n)) }
  return m
}

/** The condition with `from` replaced by `to`, or what refers to it removed. */
export const reref = (e: Expr | null, from: Id, to: Id | null): Expr | null => (e && (to ? mapRefs(e, (id) => (id === from ? to : null)) : dropRef(e, from)))
