import { type TimeBound } from '../expr/time'
import { children, renameName } from '../expr/walk'
import { unfold } from './unfold'
import type { CmpOp, EventId, Expr, Quantifier } from '../expr/ast'
import type { LitCmp, LitOp } from './litCmp'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'
import { Lane, type VarLane } from '../trace/lane'


/** The shapes of simple conditions (what traces, drafts, diagnosis and refinement understand); anything else is opaque. */
type Lit =
  | { kind: 'text'; text: string; neg: boolean }
  | { kind: 'value'; id: Id<'variable'>; at: string[]; c: LitCmp }
  | { kind: 'var'; id: Id<'variable'>; at: string[]; other: Id<'variable'>; otherAt: string[]; op: CmpOp }
  | { kind: 'event'; event: EventId }
/** `of`: the name in the expression when the binder was renamed apart from a sibling. */
export interface Binder { q: Quantifier; entity: Id<'entity'>; of?: string }
/** A required condition: the expression, its simple shape (if any), a timing bound on it, and the names bound around it. */
export interface Atom { e: Expr; lit: Lit | null; time?: TimeBound; binders: Record<string, Binder> }

const NOT: Record<LitOp, LitOp> = { '=': '≠', '≠': '=', in: 'not in', 'not in': 'in', '<': '≥', '≥': '<', '≤': '>', '>': '≤', between: 'not between', 'not between': 'between' }
export const negateOp = (op: LitOp): LitOp => NOT[op]
/** The negation of a comparison between two variables (never `in` or `between`). */
const NOT_CMP: Record<CmpOp, CmpOp> = { '=': '≠', '≠': '=', '<': '≥', '≥': '<', '≤': '>', '>': '≤' }
export const negateCmp = (op: CmpOp): CmpOp => NOT_CMP[op]

/** The lane a `var` node reads. */
export const laneOfVar = (e: { id: Id<'variable'>; at?: string[] }): VarLane => Lane.variable(e.id, e.at)

const isConst = (e: Expr): e is Extract<Expr, { k: 'const' }> => e.k === 'const'
const FLIP: Record<CmpOp, CmpOp> = { '<': '>', '≤': '≥', '>': '<', '≥': '≤', '=': '=', '≠': '≠' }
const toVar = (e: Expr): { id: Id<'variable'>; at: string[] } | null => (e.k === 'var' ? { id: e.id, at: e.at ?? [] } : null)

/** The simple shape of a condition expression, if it has one. */
export function litOf(e: Expr): { lit: Lit | null; time?: TimeBound } {
  if (e.k === 'cmp' && e.l.k === 'app' && (e.l.fn === 'heldFor' || e.l.fn === 'since') && isConst(e.r) && (e.op === '≥' || e.op === '<')) {
    const time: TimeBound = { op: e.op, amount: e.r.v, unit: e.r.unit ?? 's' }
    const a = e.l.args[0]
    if (e.l.fn === 'since') return a.k === 'event' ? { lit: { kind: 'event', event: a.id }, time } : { lit: null, time }
    return { ...litOf(a), time }
  }
  if (e.k === 'text') return { lit: { kind: 'text', text: e.text, neg: false } }
  if (e.k === 'not') {
    const x = litOf(e.e).lit
    if (x?.kind === 'text') return { lit: { ...x, neg: !x.neg } }
    if (x?.kind === 'value') return { lit: { ...x, c: { ...x.c, op: NOT[x.c.op] } } }
    if (x?.kind === 'var') return { lit: { ...x, op: negateCmp(x.op) } }
    return { lit: null }
  }
  if (e.k === 'var') return { lit: { kind: 'value', id: e.id, at: e.at ?? [], c: { op: '=', state: 'true' } } }
  if (e.k === 'between') {
    const v = toVar(e.e)
    return v && isConst(e.lo) && isConst(e.hi) ? { lit: { kind: 'value', ...v, c: { op: 'between', state: e.lo.v, to: e.hi.v } } } : { lit: null }
  }
  if (e.k === 'in') {
    const v = toVar(e.e)
    return v && e.set.every(isConst) ? { lit: { kind: 'value', ...v, c: { op: 'in', state: '', set: e.set.map((x) => (x as { v: string }).v) } } } : { lit: null }
  }
  if (e.k === 'cmp') {
    const l = toVar(e.l), r = toVar(e.r)
    if (l && isConst(e.r)) return { lit: { kind: 'value', ...l, c: { op: e.op, state: e.r.v } } }
    if (r && isConst(e.l)) return { lit: { kind: 'value', ...r, c: { op: FLIP[e.op], state: e.l.v } } }
    if (l && r) return { lit: { kind: 'var', ...l, other: r.id, otherAt: r.at, op: e.op } }
  }
  return { lit: null }
}

/** The expression as a literal: the shape of `lit` back as an expression. */
export function litExpr(l: Lit): Expr {
  switch (l.kind) {
    case 'text': { const t: Expr = { k: 'text', text: l.text }; return l.neg ? { k: 'not', e: t } : t }
    case 'event': return { k: 'hole' }
    case 'var': return { k: 'cmp', op: l.op, l: { k: 'var', id: l.id, ...(l.at.some(Boolean) ? { at: l.at } : {}) }, r: { k: 'var', id: l.other, ...(l.otherAt.some(Boolean) ? { at: l.otherAt } : {}) } }
    case 'value': {
      const x: Expr = { k: 'var', id: l.id, ...(l.at.some(Boolean) ? { at: l.at } : {}) }, c = l.c, val = (v: string): Expr => ({ k: 'const', v })
      switch (c.op) {
        case 'between': return { k: 'between', e: x, lo: val(c.state), hi: val(c.to ?? '') }
        case 'not between': return { k: 'not', e: { k: 'between', e: x, lo: val(c.state), hi: val(c.to ?? '') } }
        case 'in': return { k: 'in', e: x, set: (c.set ?? []).map(val) }
        case 'not in': return { k: 'not', e: { k: 'in', e: x, set: (c.set ?? []).map(val) } }
        default: return { k: 'cmp', op: c.op, l: x, r: val(c.state) }
      }
    }
  }
}

/** The conditions an expression requires (its conjuncts; quantifiers are looked through, of an `or` only the first alternative counts; a negated conjunction requires nothing). */
export function requiredAtoms(e: Expr | null, binders: Record<string, Binder> = {}, p?: Project): Atom[] {
  return atomsOf(e, binders, p, new Map())
}

/** `used`: binder names met so far with their quantifier; a sibling quantifier of another kind reusing a name gets a name of its own (otherwise "some p: A(p)" and "none p: B(p)" would share the lanes of `p`). */
function atomsOf(e: Expr | null, binders: Record<string, Binder>, p: Project | undefined, used: Map<string, string>): Atom[] {
  const requiredAtoms = (x: Expr | null, b: Record<string, Binder>, pp?: Project) => atomsOf(x, b, pp, used)
  if (!e) return []
  switch (e.k) {
    case 'call': { const u = p ? unfold(p, e, Object.keys(binders)) : e; return u.k === 'call' ? [{ e, lit: null, binders }] : requiredAtoms(u, binders, p) }
    case 'and': return e.of.flatMap((x) => requiredAtoms(x, binders, p))
    case 'or': return e.of.length ? requiredAtoms(e.of[0], binders, p) : []
    case 'quant': {
      let name = e.name
      for (let k = 2; used.has(name) && used.get(name) !== e.q + e.entity; k++) name = `${e.name}${k}`
      used.set(name, e.q + e.entity)
      return requiredAtoms(name === e.name ? e.body : renameName(e.body, e.name, name), { ...binders, [name]: { q: e.q, entity: e.entity, of: e.name } }, p)
    }
    case 'hole': return []
    case 'not': {
      // negation pushed inward, so "not (A and B)", "not some …", "not Named(x)" still give the atoms that make them hold
      const x = e.e, neg = (y: Expr): Expr => ({ k: 'not', e: y })
      switch (x.k) {
        case 'not': return requiredAtoms(x.e, binders, p)
        case 'and': return requiredAtoms({ k: 'or', of: x.of.map(neg) }, binders, p)
        case 'or': return requiredAtoms({ k: 'and', of: x.of.map(neg) }, binders, p)
        case 'quant': return requiredAtoms(x.q === 'some' ? { ...x, q: 'none' } : x.q === 'none' ? { ...x, q: 'some' } : { ...x, q: 'some', body: neg(x.body) }, binders, p)
        case 'call': { const u = p ? unfold(p, x, Object.keys(binders)) : x; return u.k === 'call' ? [] : requiredAtoms(neg(u), binders, p) }
        default: return [{ e, ...litOf(e), binders }]
      }
    }
    default: return [{ e, ...litOf(e), binders }]
  }
}
/** Every leaf condition (words, comparisons, …) anywhere in an expression. */
function leafExprs(e: Expr | null): Expr[] {
  if (!e) return []
  if (e.k === 'and' || e.k === 'or' || e.k === 'not' || e.k === 'quant') return children(e).flatMap(leafExprs)
  return e.k === 'hole' ? [] : [e]
}
/** Words conditions anywhere in an expression, as lanes. */
export const textLanes = (e: Expr | null): string[] => leafExprs(e).flatMap((x) => { const l = litOf(x).lit; return l?.kind === 'text' ? [l.text.trim()] : [] })

/** The names an atom's variable reads that a `none` quantifier binds ("no instance"). */
export const underNone = (a: Atom): boolean => a.lit?.kind === 'value' || a.lit?.kind === 'var' ? a.lit.at.some((n) => a.binders[n]?.q === 'none') : false

/** Every `var` node's lane (for dependency listings). */
export function varsOf(e: Expr | null, p?: Project): Id<'variable'>[] {
  const out: Id<'variable'>[] = []
  const go = (x: Expr) => { if (x.k === 'var') out.push(x.id); children(x).forEach(go) }
  if (e) go(p ? unfold(p, e) : e)
  return [...new Set(out)]
}


