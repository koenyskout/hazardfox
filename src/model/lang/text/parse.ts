import { inferAt } from '../instances'
import { isTimeUnit } from '../../expr/time'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'
import { itemsOfKind } from '../../project/tree'
import { CMP_OPS, type CmpOp, type EventId, type Expr, isEventItem, type Fn, FNS } from '../../expr/ast'
import { ARITY } from '../../expr/walk'
import { withDistinct } from './print'
import type { TypeCtx } from '../typing'
import { world } from '../scope'

type NameEntry = [string, Id]

/** Names (as written) of the items a text may mention, longest first. */
export function namesOf(p: Project): NameEntry[] {
  const out: NameEntry[] = []
  for (const v of itemsOfKind(p, 'variable')) out.push([world.variableName(p, v).trim(), v.id])
  for (const k of ['entity', 'ca', 'feedback', 'operation', 'definition'] as const) for (const x of itemsOfKind(p, k)) out.push([x.title.trim(), x.id])
  return out.filter(([n]) => n).sort((a, b) => b[0].length - a[0].length)
}

type Tok = { t: 'num' | 'str' | 'word' | 'ref' | 'inst' | 'op'; v: string; /** column in its line and whether it starts the line (for /\\ and \\/ lists) */ col: number; bol: boolean }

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
    if ((m = /^\[([^\]\[\n]+)\]/.exec(rest))) { out.push({ ...pos(), t: 'inst', v: m[1].trim() }); i += m[0].length; continue }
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
  bindings = new Set<string>()
  /** the entities of the names bound from outside (parameters), for `delete x` */
  ents: Record<string, Id<'entity'>> = {}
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
    if (this.isWord('delete') && this.ts[this.i + 1]?.t === 'word' && this.bindings.has(this.ts[this.i + 1].v)) {
      const n = this.ts[this.i + 1].v, ent = this.ents[n]
      if (!ent) throw new Error(`delete needs an instance parameter (${n})`)
      this.i += 2
      return { k: 'not', e: { k: 'member', name: n, entity: ent, next: true } }
    }
    if (this.isWord('UNCHANGED')) {
      this.i++
      const x = this.atom()
      if (x.k !== 'var') throw new Error('UNCHANGED needs a variable')
      return { k: 'cmp', op: '=', l: { ...x, next: true }, r: x }
    }
    const t = this.peek()
    const d = this.ts[this.i + 1]?.v === 'distinct' ? 1 : 0
    if (t?.t === 'word' && (t.v === 'some' || t.v === 'all' || t.v === 'no') && this.ts[this.i + 1 + d]?.t === 'word' && (this.ts[this.i + 2 + d]?.v === 'in' || this.ts[this.i + 2 + d]?.v === ',')) return this.quant()
    return this.cmp()
  }
  quant(): Expr {
    const w = this.ts[this.i++].v
    // `distinct`: every two binders of one entity differ
    const distinct = this.peek()?.v === 'distinct' && this.ts[this.i + 1]?.t === 'word' ? (this.i++, true) : false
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
    if (distinct && w === 'no') throw new Error('"distinct" needs some or all')
    this.eat(':')
    const had = bs.map((b) => this.bindings.has(b.name))
    bs.forEach((b) => this.bindings.add(b.name))
    const body = this.or()
    bs.forEach((b, k) => { if (!had[k]) this.bindings.delete(b.name) })
    const q = w === 'some' ? 'some' : w === 'all' ? 'all' : 'none'
    const inner = distinct && q !== 'none' ? withDistinct(q, bs, body) : body
    return bs.reduceRight<Expr>((e, b) => ({ k: 'quant', q, name: b.name, entity: b.entity, body: e }), inner)
  }
  cmp(): Expr {
    let l = this.sum()
    const t = this.peek()
    if (l === this.sent && t?.t === 'op' && (t.v === '=' || t.v === '≠') && l.k === 'cmp') l = l.l // `s is used by c = false`
    if (t?.t === 'op' && (CMP_OPS as readonly string[]).includes(t.v)) { this.i++; return { k: 'cmp', op: t.v as CmpOp, l, r: this.sum() } }
    const neg = this.isWord('not') && ['between', 'in'].includes(this.ts[this.i + 1]?.v)
    if (neg) this.i++
    let r: Expr | null = null
    const et = this.ts[this.i + 1], ent = et?.t === 'ref' ? this.p.items[et.v] : undefined
    if (l.k === 'name' && this.isWord('in') && ent?.kind === 'entity') {
      this.i += 2
      const next = this.isOp("'") ? (this.i++, true) : false
      const m: Expr = { k: 'member', name: l.name, entity: ent.id, ...(next ? { next } : {}) }
      return neg ? { k: 'not', e: m } : m
    }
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
      const pv = world.predicateOf(this.p, rel.id)
      if (!pv) continue
      const parts = world.readRel(rel, rel.ends.map((_, i) => `\0${i}\0`)).split('\0')
      const names: string[] = []
      let i = at
      for (let k = 0; k < parts.length; k++) {
        if (k % 2) {
          const t = this.ts[i++]
          if (t?.t === 'inst') names[+parts[k]] = !this.bindings.has(t.v) && [rel.ends[+parts[k]] && world.endName(this.p, rel.ends[+parts[k]]), this.p.items[rel.ends[+parts[k]]?.entity]?.title.trim()].includes(t.v) ? '' : t.v
          else if (t?.t === 'word') names[+parts[k]] = t.v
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
    if (t.t === 'word' || t.t === 'ref' || t.t === 'inst') { const s = this.sentence(at); if (s) return s }
    if (t.t === 'num') {
      const u = this.peek()
      if (u?.t === 'word' && isTimeUnit(u.v)) { this.i++; return { k: 'const', v: t.v, unit: u.v } }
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
      if (it && isEventItem(it)) return { k: 'event', id: it.id as EventId }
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
        const had = this.bindings.has(name)
        this.bindings.add(name)
        const body = this.or()
        if (!had) this.bindings.delete(name)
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
      if (this.bindings.has(t.v)) return { k: 'name', name: t.v }
      return { k: 'const', v: t.v }
    }
    if (t.v === '(') { const e = this.or(); this.eat(')'); return e }
    if (t.v === '?') {
      const u = this.peek()
      if (u?.t === 'word' && isTimeUnit(u.v)) { this.i++; return { k: 'const', v: '', unit: u.v } }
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
    if (countBinder || (open && (prev?.v === ',' || (prev?.t === 'word' && (prev.v === 'some' || prev.v === 'all' || prev.v === 'no' || prev.v === 'distinct'))))) { t.t = 'word'; t.v = p.items[t.v]?.title.trim() || t.v }
  })
}

/** Read a condition from text (`@[id]` references or names as written); throws an Error with a readable message. Not type checked: use `check`. */
export function parseExpr(p: Project, src: string, names: NameEntry[] = namesOf(p), bindings: TypeCtx['bindings'] = {}): Expr {
  const ts = tokens(src, names)
  if (!ts.length) throw new Error('empty')
  binderWords(p, ts)
  const ps = new Parser(p, ts)
  ps.bindings = new Set(Object.keys(bindings ?? {}))
  ps.ents = { ...bindings }
  try {
    const e = ps.or()
    if (ps.peek()) throw new Error(`unexpected "${ps.peek().v}"`)
    return inferAt(p, e, bindings)
  } catch (x) {
    const before = ts.slice(Math.max(0, ps.i - 3), ps.i).map((t) => t.v).join(' ')
    throw new Error((x as Error).message + (before ? ` (after “${before}”)` : ' (at the start)'))
  }
}

// ---- instance names left out when only one fits
