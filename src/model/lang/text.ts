import { isA, isPredicate, predicateOf } from '../query/relations'
import { ARITY, mapChildren } from '../expr/walk'
import { mention } from '../base/mention'
import { readRel } from '../domain/relationship'
import { variableName } from '../query/names'
import { itemsOfKind } from '../items/tree'
import { CMP_OPS, type CmpOp, type Expr, type Fn, FNS, TIME_UNITS, type TimeUnit } from '../expr/ast'
import type { Id } from '../base/ids'
import type { Project } from '../items/item'
import { type Ctx, ownerEnds } from './typing'

// ---- text

type NameEntry = [string, Id]
/** Names (as written) of the items a text may mention, longest first. */
export function namesOf(p: Project): NameEntry[] {
  const out: NameEntry[] = []
  for (const v of itemsOfKind(p, 'variable')) out.push([variableName(p, v).trim(), v.id])
  for (const k of ['entity', 'ca', 'feedback', 'operation', 'definition'] as const) for (const x of itemsOfKind(p, k)) out.push([x.title.trim(), x.id])
  return out.filter(([n]) => n).sort((a, b) => b[0].length - a[0].length)
}
type Tok = { t: 'num' | 'str' | 'word' | 'ref' | 'op'; v: string; /** column in its line and whether it starts the line (for /\\ and \\/ lists) */ col: number; bol: boolean }
const WORD = /^[\p{L}_][\p{L}\p{N}_.]*/u
function tokens(src: string, names: NameEntry[]): Tok[] {
  const out: Tok[] = []
  let i = 0
  const pos = () => { const ls = src.lastIndexOf('\n', i - 1) + 1; return { col: i - ls, bol: !src.slice(ls, i).trim() } }
  while (i < src.length) {
    const rest = src.slice(i)
    let m: RegExpExecArray | null
    if (/^\s/.test(rest)) { i++; continue }
    if ((m = /^@\[([^\]]+)\]/.exec(rest))) { out.push({ ...pos(), t: 'ref', v: m[1] }); i += m[0].length; continue }
    const nm = names.find(([n]) => rest.startsWith(n) && !/[\p{L}\p{N}_]/u.test(rest[n.length] ?? ''))
    if (nm) { out.push({ ...pos(), t: 'ref', v: nm[1] }); i += nm[0].length; continue }
    if ((m = /^\d+(\.\d+)?/.exec(rest))) { out.push({ ...pos(), t: 'num', v: m[0] }); i += m[0].length; continue }
    if ((m = /^"([^"]*)"/.exec(rest))) { out.push({ ...pos(), t: 'str', v: m[1] }); i += m[0].length; continue }
    if ((m = WORD.exec(rest))) { out.push({ ...pos(), t: 'word', v: m[0] }); i += m[0].length; continue }
    if ((m = /^(\/\\|\\\/|->|→|∧|∨|<=|>=|!=|≠|≤|≥|[=<>+\-−×÷*/(),{}:;?@|$'])/.exec(rest))) { out.push({ ...pos(), t: 'op', v: ({ '<=': '≤', '>=': '≥', '!=': '≠', '-': '−', '*': '×', '/': '÷', '->': '→', '/\\': '∧', '\\/': '∨' } as Record<string, string>)[m[1]] ?? m[1] }); i += m[0].length; continue }
    throw new Error(`unexpected "${rest[0]}"`)
  }
  return out
}

class Parser {
  i = 0
  scope = new Set<string>()
  constructor(readonly p: Project, readonly ts: Tok[]) {}
  bound = -1
  peek = () => { const t = this.ts[this.i]; return (t && t.bol && t.col <= this.bound ? undefined : t) as Tok }
  isOp = (v: string) => this.peek()?.t === 'op' && this.peek().v === v
  isWord = (v: string) => this.peek()?.t === 'word' && this.peek().v === v
  eat = (v: string) => { if (!this.isOp(v)) throw new Error(`expected "${v}"${this.peek() ? `, found "${this.peek().v}"` : ''}`); this.i++ }
  or(): Expr {
    const l = this.disj()
    if (!(this.isWord('iff') || this.isOp('⇔') || this.isOp('<=>'))) return l
    this.i++
    return { k: 'iff', a: l, b: this.disj() }
  }
  disj(): Expr {
    const of = [this.and()]
    while (this.isWord('or') || this.isOp('∨')) { this.i++; of.push(this.and()) }
    return of.length === 1 ? of[0] : { k: 'or', of }
  }
  and(): Expr {
    const of = [this.not()]
    while (this.isWord('and') || this.isOp('∧')) { this.i++; of.push(this.not()) }
    return of.length === 1 ? of[0] : { k: 'and', of }
  }
  /** TLA+ style list: items start with the same ∧ (/\\) or ∨ (\\/) in one column; an item runs until a line that starts at or left of that column. */
  list(): Expr {
    const c = this.ts[this.i].col, op = this.ts[this.i].v, outer = this.bound, of: Expr[] = []
    for (;;) {
      const t = this.ts[this.i]
      if (!t || t.t !== 'op' || t.v !== op || t.col !== c || (of.length && !t.bol)) break
      this.i++; this.bound = c
      of.push(this.or())
      this.bound = outer
    }
    return of.length === 1 ? of[0] : { k: op === '∧' ? 'and' : 'or', of }
  }
  not(): Expr {
    if (this.isOp('∧') || this.isOp('∨')) return this.list()
    if (this.isWord('not')) { this.i++; return { k: 'not', e: this.not() } }
    if (this.isWord('UNCHANGED')) {
      this.i++
      const x = this.atom()
      if (x.k !== 'var') throw new Error('UNCHANGED needs a variable')
      return { k: 'cmp', op: '=', l: { ...x, next: true }, r: x }
    }
    const t = this.peek()
    if (t?.t === 'word' && (t.v === 'some' || t.v === 'all' || t.v === 'no') && this.ts[this.i + 1]?.t === 'word' && (this.ts[this.i + 2]?.v === 'in' || this.ts[this.i + 2]?.v === ',')) return this.quant()
    return this.cmp()
  }
  quant(): Expr {
    const w = this.ts[this.i++].v
    // binders: `a in X`, `a, b in X` (same type), `a in X, b in Y`
    const bs: { name: string; entity: Id<'entity'> }[] = []
    for (;;) {
      const names = [this.ts[this.i++].v]
      while (this.peek()?.v === ',') { this.i++; names.push(this.ts[this.i++].v) }
      if (this.ts[this.i++]?.v !== 'in') throw new Error("expected 'in'")
      const t = this.ts[this.i++]
      const ent = t?.t === 'ref' ? this.p.items[t.v] : undefined
      if (ent?.kind !== 'entity') throw new Error('a quantifier needs an entity')
      for (const name of names) bs.push({ name, entity: ent.id })
      if (this.peek()?.v === ',' && this.ts[this.i + 1]?.t === 'word') this.i++
      else break
    }
    if (w === 'no' && bs.length > 1) throw new Error('"no" takes a single instance')
    this.eat(':')
    const had = bs.map((b) => this.scope.has(b.name))
    bs.forEach((b) => this.scope.add(b.name))
    const body = this.or()
    bs.forEach((b, k) => { if (!had[k]) this.scope.delete(b.name) })
    const q = w === 'some' ? 'some' : w === 'all' ? 'all' : 'none'
    return bs.reduceRight<Expr>((e, b) => ({ k: 'quant', q, name: b.name, entity: b.entity, body: e }), body)
  }
  cmp(): Expr {
    let l = this.sum()
    const t = this.peek()
    if (l === this.sent && t?.t === 'op' && (t.v === '=' || t.v === '≠') && l.k === 'cmp') l = l.l // `s is used by c = false`
    if (t?.t === 'op' && (CMP_OPS as readonly string[]).includes(t.v)) { this.i++; return { k: 'cmp', op: t.v as CmpOp, l, r: this.sum() } }
    const neg = this.isWord('not') && ['between', 'in'].includes(this.ts[this.i + 1]?.v)
    if (neg) this.i++
    let r: Expr | null = null
    if (this.isWord('between')) { this.i++; const lo = this.sum(); if (!this.isWord('and')) throw new Error('expected "and"'); this.i++; r = { k: 'between', e: l, lo, hi: this.sum() } }
    else if (this.isWord('in')) {
      this.i++; this.eat('{')
      const set = [this.sum()]
      while (this.isOp(',')) { this.i++; set.push(this.sum()) }
      this.eat('}')
      r = { k: 'in', e: l, set }
    }
    return r ? (neg ? { k: 'not', e: r } : r) : l
  }
  sum(): Expr {
    let l = this.prod()
    while (this.isOp('+') || this.isOp('−')) { const o = this.ts[this.i++].v as '+' | '−'; l = { k: 'app', fn: o, args: [l, this.prod()] } }
    return l
  }
  prod(): Expr {
    let l = this.unary()
    while (this.isOp('×') || this.isOp('÷')) { const o = this.ts[this.i++].v as '×' | '÷'; l = { k: 'app', fn: o, args: [l, this.unary()] } }
    return l
  }
  unary(): Expr {
    if (this.isOp('−')) { this.i++; return { k: 'app', fn: '−', args: [{ k: 'const', v: '0' }, this.unary()] } }
    return this.atom()
  }
  /** A relationship written as its sentence (`s is used by c`, ends are instance names or single-instance entities): the predicate is true there. */
  sent: Expr | null = null
  sentence(at: number): Expr | null {
    const text = (t?: Tok) => (t?.t === 'ref' ? this.p.items[t.v]?.title.trim() : t?.v)
    for (const rel of itemsOfKind(this.p, 'relationship')) {
      const pv = predicateOf(this.p, rel.id)
      if (!pv) continue
      const parts = readRel(rel, rel.ends.map((_, i) => `\0${i}\0`)).split('\0')
      const names: string[] = []
      let i = at
      for (let k = 0; k < parts.length; k++) {
        if (k % 2) {
          const t = this.ts[i++]
          if (t?.t === 'word') names[+parts[k]] = t.v
          else if (t?.t === 'ref' && this.p.items[t.v]?.kind === 'entity') names[+parts[k]] = ''
          else { i = -1; break }
        } else {
          for (const w of parts[k].trim().split(/\s+/).filter(Boolean)) if (text(this.ts[i++]) !== w) { i = -1; break }
          if (i < 0) break
        }
      }
      if (i < 0 || names.length < rel.ends.length || !parts.some((x, k) => k % 2 === 0 && x.trim())) continue
      this.i = i
      return (this.sent = { k: 'cmp', op: '=', l: { k: 'var', id: pv.id, at: names }, r: { k: 'const', v: 'true' } })
    }
    return null
  }
  atom(): Expr {
    const at = this.i, t = this.ts[this.i++]
    if (!t) throw new Error('expression ends too early')
    if (t.t === 'word' || t.t === 'ref') { const s = this.sentence(at); if (s) return s }
    if (t.t === 'num') {
      const u = this.peek()
      if (u?.t === 'word' && (TIME_UNITS as readonly string[]).includes(u.v)) { this.i++; return { k: 'const', v: t.v, unit: u.v as TimeUnit } }
      return { k: 'const', v: t.v }
    }
    if (t.t === 'str') return { k: 'const', v: t.v }
    if (t.t === 'ref') {
      const it = this.p.items[t.v]
      if (it?.kind === 'variable') {
        const nx = (x: Expr): Expr => { if (this.isOp("'")) { this.i++; return { ...x, next: true } as Expr } return x }
        if (!this.isOp('@')) return nx({ k: 'var', id: it.id })
        this.i++
        const at: string[] = []
        for (;;) {
          const n = this.peek()
          if (n?.t === 'word' || n?.t === 'ref') { at.push(n.t === 'word' ? n.v : (this.p.items[n.v]?.title ?? n.v)); this.i++ } else at.push('')
          if (this.isOp('|')) { this.i++; continue }
          break
        }
        return nx({ k: 'var', id: it.id, at })
      }
      if (it?.kind === 'ca' || it?.kind === 'feedback' || it?.kind === 'operation') return { k: 'event', id: it.id }
      if (it?.kind === 'definition') {
        this.eat('(')
        const args: string[] = []
        while (!this.isOp(')')) {
          const a = this.ts[this.i++]
          if (a?.t !== 'word' && a?.t !== 'ref') throw new Error(`${it.title} needs instance names`)
          args.push(a.t === 'word' ? a.v : (this.p.items[a.v]?.title ?? a.v))
          if (this.isOp(',')) this.i++
        }
        this.eat(')')
        return { k: 'call', def: it.id, args }
      }
      throw new Error(`${it?.title || t.v} cannot be used here`)
    }
    if (t.t === 'word') {
      if (t.v === 'if') {
        const c = this.or()
        if (!this.isWord('then')) throw new Error('expected "then"')
        this.i++
        const a = this.or()
        if (!this.isWord('else')) return { k: 'imp', a: c, b: a }
        this.i++
        return { k: 'ite', c, a, b: this.or() }
      }
      if (t.v === 'match') {
        const on = this.sum()
        if (!this.isWord('with')) throw new Error('expected "with"')
        this.i++
        const arms: { vs: string[]; e: Expr }[] = []
        for (;;) {
          const vs: string[] = []
          for (;;) {
            const s = this.ts[this.i++]
            if (!s || (s.t !== 'word' && s.t !== 'str' && s.t !== 'ref' && s.t !== 'num')) throw new Error('expected a state')
            vs.push(s.t === 'ref' ? (this.p.items[s.v]?.title ?? s.v) : s.v)
            if (this.isOp(',')) { this.i++; continue }
            break
          }
          this.eat('→')
          arms.push({ vs, e: this.or() })
          if (this.isOp(';')) { this.i++; continue }
          const n = this.ts[this.i]
          if (!n || !n.bol || (n.t !== 'word' && n.t !== 'str' && n.t !== 'ref' && n.t !== 'num')) return { k: 'case', on, arms }
        }
      }
      if (t.v === 'true' || t.v === 'false') return { k: 'const', v: t.v }
      if (t.v === 'count' && this.isOp('(') && this.ts[this.i + 1]?.t === 'word' && this.ts[this.i + 2]?.v === 'in') {
        this.i++
        const name = this.ts[this.i++].v
        this.i++ // in
        const et = this.ts[this.i++]
        const ent = et?.t === 'ref' ? this.p.items[et.v] : undefined
        if (ent?.kind !== 'entity') throw new Error('count needs an entity')
        this.eat(':')
        const had = this.scope.has(name)
        this.scope.add(name)
        const body = this.or()
        if (!had) this.scope.delete(name)
        this.eat(')')
        return { k: 'count', name, entity: ent.id, body }
      }
      if (t.v === 'text' && this.isOp('(')) { this.i++; const s = this.ts[this.i++]; if (s?.t !== 'str') throw new Error('text( needs "words"'); this.eat(')'); return { k: 'text', text: s.v } }
      if ((FNS as readonly string[]).includes(t.v) && this.isOp('(')) {
        this.i++
        const args = [this.or()]
        while (this.isOp(',')) { this.i++; args.push(this.or()) }
        this.eat(')')
        const fn = t.v as Fn
        if (args.length !== ARITY[fn]) throw new Error(`${fn} takes ${ARITY[fn]} argument${ARITY[fn] > 1 ? 's' : ''}`)
        return { k: 'app', fn, args }
      }
      if (this.scope.has(t.v)) return { k: 'name', name: t.v }
      return { k: 'const', v: t.v }
    }
    if (t.v === '(') { const e = this.or(); this.eat(')'); return e }
    if (t.v === '?') {
      const u = this.peek()
      if (u?.t === 'word' && (TIME_UNITS as readonly string[]).includes(u.v)) { this.i++; return { k: 'const', v: '', unit: u.v as TimeUnit } }
      return { k: 'hole' }
    }
    if (t.v === '$') { const n = this.ts[this.i++]; if (n?.t !== 'word') throw new Error('$ needs a parameter name'); return { k: 'param', name: n.v } }
    throw new Error(`unexpected "${t.v}"`)
  }
}

/** A binder name that is also the title of an item (a definition `intruder`, say) was lexed as a reference: it is a plain name there. */
function binderWords(p: Project, ts: Tok[]): void {
  let open = false
  ts.forEach((t, i) => {
    const prev = ts[i - 1], next = ts[i + 1]
    if (t.t === 'word' && (t.v === 'some' || t.v === 'all' || t.v === 'no') && next && (next.t === 'word' || next.t === 'ref')) open = true
    else if (t.t === 'op' && t.v === ':') open = false
    if (t.t !== 'ref' || !(next?.v === 'in' || next?.v === ',')) return
    const countBinder = prev?.v === '(' && ts[i - 2]?.v === 'count'
    if (countBinder || (open && (prev?.v === ',' || (prev?.t === 'word' && (prev.v === 'some' || prev.v === 'all' || prev.v === 'no'))))) { t.t = 'word'; t.v = p.items[t.v]?.title.trim() || t.v }
  })
}
/** Read a condition from text (`@[id]` references or names as written); throws an Error with a readable message. Not type checked: use `check`. */
export function parseExpr(p: Project, src: string, names: NameEntry[] = namesOf(p), scope: Ctx['scope'] = {}): Expr {
  const ts = tokens(src, names)
  if (!ts.length) throw new Error('empty')
  binderWords(p, ts)
  const ps = new Parser(p, ts)
  ps.scope = new Set(Object.keys(scope ?? {}))
  try {
    const e = ps.or()
    if (ps.peek()) throw new Error(`unexpected "${ps.peek().v}"`)
    return inferAt(p, e, scope)
  } catch (x) {
    const before = ts.slice(Math.max(0, ps.i - 3), ps.i).map((t) => t.v).join(' ')
    throw new Error((x as Error).message + (before ? ` (after “${before}”)` : ' (at the start)'))
  }
}

// ---- instance names left out when only one fits

/** Rewrites the instance names of every variable: `fix` gets the stored names, the end they are for and the only name in scope that fits that end (if exactly one does). */
function remapAt(p: Project, e: Expr, scope: Ctx['scope'], fix: (at: string, only: string | null) => string): Expr {
  const go = (x: Expr, sc: NonNullable<Ctx['scope']>): Expr => {
    if (x.k === 'var') {
      const v = p.items[x.id]
      if (v?.kind !== 'variable' || isPredicate(p, v)) return x
      const ends = ownerEnds(p, v)
      const at = ends.map((end, i) => {
        const names = end.many ? Object.keys(sc).filter((n) => isA(p, sc[n], end.entity as Id<'entity'>)) : []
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
export const inferAt = (p: Project, e: Expr, scope: Ctx['scope'] = {}): Expr => remapAt(p, e, scope, (at, only) => at || only || '')
/** The inverse for printing: leaves out the instance names that `inferAt` would restore. */
export const elideAt = (p: Project, e: Expr, scope: Ctx['scope'] = {}): Expr => remapAt(p, e, scope, (at, only) => (at && at === only ? '' : at))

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

