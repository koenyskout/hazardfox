import { mapChildren } from '../expr/walk'
import { mention } from '../base/mention'
import type { Expr } from '../expr/ast'
import type { Id } from '../base/ids'
import type { Project } from '../project/item'
import { type TypeCtx, ownerEnds } from './typing'
import { world } from './scope'


// ---- text

/** Rewrites the instance names of every variable: `fix` gets the stored names, the end they are for and the only name in scope that fits that end (if exactly one does). */
function remapAt(p: Project, e: Expr, scope: TypeCtx['scope'], fix: (at: string, only: string | null) => string): Expr {
  const go = (x: Expr, sc: NonNullable<TypeCtx['scope']>): Expr => {
    if (x.k === 'var') {
      const v = p.items[x.id]
      if (v?.kind !== 'variable' || world.isPredicate(p, v)) return x
      const ends = ownerEnds(p, v)
      const at = ends.map((end, i) => {
        const names = end.many ? Object.keys(sc).filter((n) => world.isA(p, sc[n], end.entity as Id<'entity'>)) : []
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
  return go(e, scope ?? {})
}
/** Fills the instance name a variable leaves out when exactly one name in scope fits that end (`Order status` inside `all o in Order:` means `Order status@o`). */
export const inferAt = (p: Project, e: Expr, scope: TypeCtx['scope'] = {}): Expr => remapAt(p, e, scope, (at, only) => at || only || '')
/** The inverse for printing: leaves out the instance names that `inferAt` would restore. */
export const elideAt = (p: Project, e: Expr, scope: TypeCtx['scope'] = {}): Expr => remapAt(p, e, scope, (at, only) => (at && at === only ? '' : at))

/** Directly nested quantifiers of one kind (some / all) read as one: the binders and the innermost body. */
export function quantChain(x: Extract<Expr, { k: 'quant' }>): { binders: { name: string; entity: Id<'entity'> }[]; body: Expr } {
  const binders = [{ name: x.name, entity: x.entity }]
  const one = (e: Expr): Expr => ((e.k === 'and' || e.k === 'or') && e.of.length === 1 ? one(e.of[0]) : e)
  let body = one(x.body)
  while (x.q !== 'none' && body.k === 'quant' && body.q === x.q) { binders.push({ name: body.name, entity: body.entity }); body = one(body.body) }
  return { binders, body }
}
/** `a, b in X, c in Y`: consecutive binders of one entity share their `in`. */
/** Report text marks keywords with these characters (`words` mode of `formatExpr`); renderers make them bold, `plainKw` strips them. */
export const KW_OPEN = '\uE000', KW_CLOSE = '\uE001'
export const plainKw = (t: string) => t.replace(/[\uE000\uE001]/g, '')
let K = (w: string) => w
function binderText(binders: { name: string; entity: Id<'entity'> }[], name: (id: Id) => string): string {
  const out: string[] = []
  for (let k = 0; k < binders.length; k++) {
    const names = [binders[k].name]
    while (binders[k + 1]?.entity === binders[k].entity) names.push(binders[++k].name)
    out.push(`${names.join(', ')} ${K('in')} ${name(binders[k].entity)}`)
  }
  return out.join(', ')
}

/** Text as a TLA+ style block: and / or as aligned /\\ and \\/ lists, a quantifier's body indented under it. Parses back with `parseExpr`. */
/** Reads a relationship predicate over instance names as a sentence (`s fulfils o`); null for anything else. */
export type Reader = (id: Id, at: string[], next: boolean) => string | null
/** `words`: report style, and / or written out and the first clause indented as if its word stood there (no symbols; not parseable). */
export function formatExpr(e: Expr, name: (id: Id) => string = mention, read?: Reader, words = false): string {
  const saved = K, q = quoteWords
  if (words) { K = (w) => KW_OPEN + w + KW_CLOSE; quoteWords = false }
  try { return formatBlock(e, name, read, words) } finally { K = saved; quoteWords = q }
}
function formatBlock(e: Expr, name: (id: Id) => string, read: Reader | undefined, words: boolean): string {
  const fmt = (x: Expr): string[] => {
    if ((x.k === 'and' || x.k === 'or') && x.of.length === 1) return fmt(x.of[0])
    if ((x.k === 'and' || x.k === 'or') && x.of.length >= 2) {
      const b = words ? x.k : x.k === 'and' ? '∧' : '∨', kb = words ? K(b) : b
      const flat = (xs: Expr[]): Expr[] => xs.flatMap((m) => (m.k === x.k ? flat(m.of) : [m]))
      if (words) return flat(x.of).flatMap((m, i) => { const w = i ? kb + ' ' : ' '.repeat(b.length + 1), l = fmt(m); return [w + l[0], ...l.slice(1).map((r) => ' '.repeat(b.length + 1) + r)] })
      return flat(x.of).flatMap((m) => { const l = fmt(m); return [b + ' ' + l[0], ...l.slice(1).map((r) => '  ' + r)] })
    }
    if (x.k === 'quant') {
      const c = quantChain(x)
      const head = `${K(x.q === 'none' ? 'no' : x.q)} ${binderText(c.binders, name)}:`, body = fmt(c.body)
      return body.length === 1 ? [head + ' ' + body[0]] : [head, ...body.map((r) => '  ' + r)]
    }
    if (x.k === 'not' && (x.e.k === 'quant' || ((x.e.k === 'and' || x.e.k === 'or') && x.e.of.length >= 2))) {
      const l = fmt(x.e)
      return x.e.k === 'quant' ? [K('not') + ' ' + l[0], ...l.slice(1)] : [K('not'), ...l.map((r) => '  ' + r)]
    }
    return [printExpr(x, name, 0, true, !words, read)]
  }
  return fmt(e).join('\n')
}

/** x' = x, written UNCHANGED x. */
export const isUnchanged = (e: Expr): boolean => e.k === 'cmp' && e.op === '=' && e.l.k === 'var' && !!e.l.next && e.r.k === 'var' && !e.r.next && e.l.id === e.r.id && (e.l.at ?? []).join('|') === (e.r.at ?? []).join('|')
const PREC: Record<string, number> = { quant: 0, ite: 0, case: 0, imp: 0, iff: 0.5, or: 1, and: 2, not: 3, cmp: 4, between: 4, in: 4, '+': 5, '−': 5, '×': 6, '÷': 6 }
const precOf = (e: Expr) => (e.k === 'app' ? PREC[e.fn] ?? 7 : PREC[e.k] ?? 7)
let quoteWords = true
const constText = (e: Extract<Expr, { k: 'const' }>) => (e.unit && e.v === '' ? `? ${e.unit}` : e.unit ? `${e.v} ${e.unit}` : /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(e.v) || /^-?\d+(\.\d+)?$/.test(e.v) ? e.v : quoteWords ? `"${e.v}"` : e.v)
/** Text of an expression; `name` writes the item an id refers to (as a reference `@[id]` by default, as a label in the UI). */
export function printExpr(e: Expr, name: (id: Id) => string = mention, parent = 0, last = true, uni = false, read?: Reader): string {
  const sub = (x: Expr, prec: number, l = true) => printExpr(x, name, prec, l, uni, read)
  let s: string
  switch (e.k) {
    case 'const': return constText(e)
    case 'var': { const at = [...(e.at ?? [])]; while (at.length && !at[at.length - 1]) at.pop(); return name(e.id) + (at.length ? '@' + at.join('|') : '') + (e.next ? "'" : '') }
    case 'name': return e.name
    case 'param': return '$' + e.name
    case 'text': return `text("${e.text}")`
    case 'event': return name(e.id)
    case 'hole': return '?'
    case 'app':
      if (e.fn === '+' || e.fn === '−' || e.fn === '×' || e.fn === '÷') {
        const pr = PREC[e.fn]
        s = `${sub(e.args[0], pr)} ${e.fn} ${sub(e.args[1], pr + 1)}`
        return pr < parent ? `(${s})` : s
      }
      return `${e.fn}(${e.args.map((x) => sub(x, 0)).join(', ')})`
    case 'cmp':
      if (isUnchanged(e)) return `${K('UNCHANGED')} ${sub(e.r, 5)}`
      if (read && e.l.k === 'var' && e.r.k === 'const' && (e.op === '=' || e.op === '≠') && (e.r.v === 'true' || e.r.v === 'false')) {
        const t = read(e.l.id, e.l.at ?? [], !!e.l.next)
        if (t) return (e.r.v === 'true') === (e.op === '=') ? t : `${K('not')} ${t}`
      }
      s = `${sub(e.l, 5)} ${e.op} ${e.r.k === 'ite' && last ? sub(e.r, 0) : sub(e.r, 5)}`; break
    case 'ite': s = `${K('if')} ${sub(e.c, 1)} ${K('then')} ${sub(e.a, 1)} ${K('else')} ${sub(e.b, 1)}`; break
    case 'case': s = `${K('match')} ${sub(e.on, 5)} ${K('with')} ${e.arms.map((a, i) => `${a.vs.map((v) => constText({ k: 'const', v })).join(', ')} → ${sub(a.e, 1, i === e.arms.length - 1)}`).join('; ')}`; break
    case 'imp': s = `${K('if')} ${sub(e.a, 1)} ${K('then')} ${sub(e.b, 1)}`; break
    case 'iff': s = `${sub(e.a, 1)} ${K('iff')} ${sub(e.b, 1)}`; break
    case 'between': s = `${sub(e.e, 5)} ${K('between')} ${sub(e.lo, 5)} ${K('and')} ${sub(e.hi, 5)}`; break
    case 'in': s = `${sub(e.e, 5)} ${K('in')} {${e.set.map((x) => sub(x, 5)).join(', ')}}`; break
    case 'not': s = `${K('not')} ${sub(e.e, 4)}`; break
    case 'and': s = e.of.length ? e.of.map((x, i) => sub(x, 3, i === e.of.length - 1)).join(uni ? ' ∧ ' : ` ${K('and')} `) : 'true'; break
    case 'or': s = e.of.length ? e.of.map((x, i) => sub(x, 2, i === e.of.length - 1)).join(uni ? ' ∨ ' : ` ${K('or')} `) : 'false'; break
    case 'call': s = `${name(e.def)}(${e.args.join(', ')})`; break
    case 'count': s = `count(${e.name} ${K('in')} ${name(e.entity)}: ${sub(e.body, 0)})`; break
    case 'quant': { const c = quantChain(e); s = `${K(e.q === 'some' ? 'some' : e.q === 'all' ? 'all' : 'no')} ${binderText(c.binders, name)}: ${sub(c.body, 0)}`; break }
  }
  const pr = precOf(e)
  return pr < parent || ((e.k === 'ite' || e.k === 'imp' || e.k === 'case') && !last && parent > 0) || (e.k === 'quant' && !last) ? `(${s})` : s
}


