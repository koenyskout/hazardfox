import { isA, manyEntity, predicateOf } from '../domain/relations'
import { variableName } from '../domain/names'
import { idOf, Lane } from '../trace/lane'
import { compareSymbols } from '../expr/typeSpec'
import { allParams, assignment, choice, quantAssign } from '../operation/operations'
import { laneFor, secs } from '../lang/eval'
import { type TypeCtx, type Ty, tyOfSpec, typeOf } from '../lang/typing'
import type { Expr } from '../expr/ast'
import { is } from '../expr/build'
import { unfold } from '../lang/unfold'
import { itemsOfKind } from '../project/tree'
import { computedOf, otherwiseOf, rulesOf, type Variable } from '../domain/variable'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'



/**
 * Lowering of conditions (`Expr`) to SMT-LIB, one state at a time: "can this ever hold?". Pure (no solver here, see `smtSolve.ts`).
 * Sorts: boolean → Bool, range → Real (times in seconds), enumeration / symbolic → Int (state index / distinct constants, ordered ones ranked).
 * Instances of many-entities are a fixed universe of `instances` names per entity; a variable with no instance named is its own lane, independent of the instance lanes, so a finding of "never holds" stays sound.
 * Domain rules (`computed`, refinement `rules`) of the world variables used are added as axioms.
 * Two states (before and after an operation): a part marked `after` reads the new state, `x'` in a postcondition always does; with `frame`, every variable that the operation's rows do not assign stays unchanged (TLA+ style).
 * Not lowered (→ `Unsupported`): prev, since, heldFor, events, successor / predecessor, holes.
 */

export class Unsupported extends Error {}

type Bind = Record<string, string>
export interface SmtPart { expr: Expr; ctx: TypeCtx; /** read the state after the operation (= step 1) */ after?: boolean; /** the state read: 0 = start; `x'` reads the next one */ step?: number; /** instance names bound from outside (an operation's instance parameters) */ bind?: Bind }
/** The formal domain laws: assumptions of role `invariant` with a condition. They hold in every state. */
export const lawsOf = (p: Project): { id: Id<'assumption'>; expr: Expr }[] => itemsOfKind(p, 'assumption').flatMap((a) => (a.role === 'invariant' && a.when ? [{ id: a.id, expr: a.when }] : []))
/** Name of the i-th (0-based) solver instance of an entity. */
export const instanceName = (p: Project, entity: Id, i: number): string => `${(p.items[entity]?.title || 'x').replace(/[^\w]+/g, '') || 'x'}${i + 1}`
export interface SmtLane { smt: string; label: string; id: Id | null; names: string[]; decode: (raw: string) => string }
export interface Lowered { smt: string; lanes: SmtLane[] }

const isConst = (e: Expr) => e.k === 'const' || e.k === 'hole'
const real = (n: number): string => {
  if (!Number.isFinite(n)) throw new Unsupported('number out of range')
  const s = Number.isInteger(n) ? n.toFixed(1) : String(n)
  if (/e/i.test(s)) throw new Unsupported('number too large or small')
  return n < 0 ? `(- ${s.slice(1)})` : s
}
const q = (s: string) => `|${s.replace(/[|\\]/g, '_')}|`

/** Lower the conjunction of `parts` (all must hold) with the domain axioms of what they use. */
export function lower(p: Project, parts: SmtPart[], opts: { instances?: number; frame?: ItemOf<'operation'>; /** a sequence of operations, one per step (step i → i+1), each framed */ frames?: { op: ItemOf<'operation'>; step: number }[]; /** add the domain laws (default true) */ laws?: boolean } = {}): Lowered {
  const N = Math.max(1, opts.instances ?? 2)
  const decls = new Map<string, string>(), lanes = new Map<string, SmtLane>()
  let cur = 0
  const lanesOfVar: Map<Id, string[]>[] = []
  const stepLanes = (n: number) => (lanesOfVar[n] ??= new Map<Id, string[]>())
  const syms = new Map<string, Map<string, { ordered: boolean }>>()

  const declare = (smt: string, sort: string, lane: SmtLane) => {
    if (!decls.has(smt)) { decls.set(smt, `(declare-const ${smt} ${sort})`); lanes.set(smt, lane) }
    return smt
  }
  const bounds: string[] = []
  const varLane = (v: Variable, key: string, step = cur): string => {
    const smt = q((step === 0 ? 'v:' : step === 1 ? 'w:' : `s${step}:`) + key)
    if (decls.has(smt)) return smt
    const names = key.includes('@') ? key.slice(key.indexOf('@') + 1).split('|') : []
    const label = `${variableName(p, v) || 'variable'}${step === 0 ? '' : step === 1 ? '′' : '′' + step}${names.length ? '@' + names.join('|') : ''}`
    const base = { id: v.id as Id, names, label }
    if (v.type === 'boolean') declare(smt, 'Bool', { ...base, smt, decode: (r) => r })
    else if (v.type === 'range') {
      declare(smt, 'Real', { ...base, smt, decode: (r) => r })
      if (v.min !== null) bounds.push(`(>= ${smt} ${real(v.min)})`)
      if (v.max !== null) bounds.push(`(<= ${smt} ${real(v.max)})`)
    } else if (v.type === 'symbolic') declare(smt, 'Int', { ...base, smt, decode: (r) => `#${r}` })
    else {
      declare(smt, 'Int', { ...base, smt, decode: (r) => v.states[Number(r)] ?? r })
      bounds.push(`(and (>= ${smt} 0) (< ${smt} ${Math.max(1, v.states.length)}))`)
    }
    const lv = stepLanes(step)
    lv.set(v.id, [...(lv.get(v.id) ?? []), key])
    return smt
  }
  const symConst = (type: string, name: string, ordered: boolean): string => {
    const smt = q(`sym:${type}:${name}`)
    declare(smt, 'Int', { smt, label: name, id: null, names: [], decode: (r) => r })
    const m = syms.get(type) ?? new Map<string, { ordered: boolean }>()
    m.set(name, { ordered }); syms.set(type, m)
    return smt
  }
  const universe = (entity: Id, universeOf: Map<Id, string[]>): string[] => {
    let u = universeOf.get(entity)
    if (!u) { u = Array.from({ length: N }, (_, i) => instanceName(p, entity, i)); universeOf.set(entity, u) }
    return u
  }
  const universes = new Map<Id, string[]>()

  const scaled = (v: Variable, t: string) => (v.type === 'range' && secs(v.unit.trim()) !== 1 ? `(* ${t} ${real(secs(v.unit.trim()))})` : t)
  const sum = (xs: string[]) => (xs.length === 0 ? '0' : xs.length === 1 ? xs[0] : `(+ ${xs.join(' ')})`)

  function low(ctx: TypeCtx, bind: Bind, e: Expr, want: Ty = { t: 'any' }): string {
    const lo = (x: Expr, w?: Ty) => low(ctx, bind, x, w)
    const numUnit = (t: Ty) => (t.t === 'num' ? t.unit : null)
    switch (e.k) {
      case 'const': {
        if (e.unit) return real(Number(e.v) * secs(e.unit))
        switch (want.t) {
          case 'bool': return e.v === 'true' ? 'true' : 'false'
          case 'num': { const n = Number(e.v); if (e.v.trim() === '' || !Number.isFinite(n)) throw new Unsupported('incomplete number'); return real(n * secs(want.unit)) }
          case 'enum': { const i = want.states.indexOf(e.v); if (i < 0) throw new Unsupported(`"${e.v}" is not a state`); return String(i) }
          case 'sym': return symConst(want.name, e.v, want.ordered)
          default: if (e.v === 'true' || e.v === 'false') return e.v; if (e.v.trim() !== '' && Number.isFinite(Number(e.v))) return real(Number(e.v)); throw new Unsupported('constant of unknown type')
        }
      }
      case 'var': {
        const v = p.items[e.id]
        if (v?.kind !== 'variable') throw new Unsupported('a variable no longer exists')
        const key = laneFor(e.id, e.at, bind).key
        return scaled(v, varLane(v, key, e.next ? cur + 1 : cur))
      }
      case 'param': {
        const t = ctx.params?.[e.name]
        if (!t) throw new Unsupported(`no parameter ${e.name}`)
        const smt = q('param:' + e.name)
        declare(smt, t.t === 'bool' ? 'Bool' : t.t === 'num' ? 'Real' : 'Int', { smt, label: '$' + e.name, id: null, names: [], decode: (r) => (t.t === 'enum' ? t.states[Number(r)] ?? r : r) })
        if (t.t === 'enum') bounds.push(`(and (>= ${smt} 0) (< ${smt} ${Math.max(1, t.states.length)}))`)
        return smt
      }
      case 'text': {
        const smt = q('text:' + e.text.trim())
        declare(smt, 'Bool', { smt, label: `“${e.text.trim()}”`, id: null, names: [], decode: (r) => r })
        return smt
      }
      case 'app': {
        if (!['+', '−', '×', '÷', 'min', 'max', 'abs'].includes(e.fn)) throw new Unsupported(`${e.fn} is not supported`)
        const u = e.args.filter((x) => !isConst(x)).map((x) => numUnit(typeOf(ctx, x))).find((x) => x !== null) ?? numUnit(want)
        const w: Ty = { t: 'num', unit: u }
        const a = e.args.map((x) => lo(x, w))
        switch (e.fn) {
          case '+': return `(+ ${a[0]} ${a[1]})`
          case '−': return `(- ${a[0]} ${a[1]})`
          case '×': return `(* ${a[0]} ${a[1]})`
          case '÷': return `(/ ${a[0]} ${a[1]})`
          case 'min': return `(ite (< ${a[0]} ${a[1]}) ${a[0]} ${a[1]})`
          case 'max': return `(ite (> ${a[0]} ${a[1]}) ${a[0]} ${a[1]})`
          default: return `(ite (< ${a[0]} 0.0) (- ${a[0]}) ${a[0]})`
        }
      }
      case 'cmp': {
        const tl = typeOf(ctx, e.l), tr = typeOf(ctx, e.r)
        if (tl.t === 'inst' || tr.t === 'inst') {
          // different names stand for different instances
          const x = e.l.k === 'name' ? bind[e.l.name] : undefined, y = e.r.k === 'name' ? bind[e.r.name] : undefined
          if (x === undefined || y === undefined) throw new Unsupported('instance comparison')
          return (e.op === '=') === (x === y) ? 'true' : 'false'
        }
        const t = isConst(e.l) ? tr : tl
        const a = lo(e.l, t), b = lo(e.r, t)
        switch (e.op) {
          case '=': return `(= ${a} ${b})`
          case '≠': return `(not (= ${a} ${b}))`
          case '<': return `(< ${a} ${b})`
          case '≤': return `(<= ${a} ${b})`
          case '>': return `(> ${a} ${b})`
          default: return `(>= ${a} ${b})`
        }
      }
      case 'between': {
        const t = typeOf(ctx, e.e)
        const x = lo(e.e), lw = lo(e.lo, t), hg = lo(e.hi, t)
        return `(and (>= ${x} ${lw}) (<= ${x} ${hg}))`
      }
      case 'in': {
        const t = typeOf(ctx, e.e)
        const x = lo(e.e)
        const ms = e.set.map((s) => `(= ${x} ${lo(s, t)})`)
        return ms.length === 0 ? 'false' : ms.length === 1 ? ms[0] : `(or ${ms.join(' ')})`
      }
      case 'ite': return `(ite ${lo(e.c, { t: 'bool' })} ${lo(e.a, want)} ${lo(e.b, want)})`
      case 'case': {
        const t = typeOf(ctx, e.on)
        if (t.t !== 'enum' && t.t !== 'bool') throw new Unsupported('match needs an enumerated or yes/no value')
        const x = lo(e.on)
        if (!e.arms.length) throw new Unsupported('a case needs arms')
        const last = e.arms.length - 1
        const hit = (vs: string[]) => { const m = vs.map((v) => `(= ${x} ${lo({ k: 'const', v }, t)})`); return m.length === 1 ? m[0] : `(or ${m.join(' ')})` }
        return e.arms.reduceRight((rest, a, i) => (i === last ? lo(a.e, want) : `(ite ${hit(a.vs)} ${lo(a.e, want)} ${rest})`), '')
      }
      case 'not': return `(not ${lo(e.e)})`
      case 'imp': return `(=> ${lo(e.a)} ${lo(e.b)})`
      case 'iff': return `(= ${lo(e.a)} ${lo(e.b)})`
      case 'and': return e.of.length === 0 ? 'true' : `(and ${e.of.map((x) => lo(x)).join(' ')})`
      case 'or': return e.of.length === 0 ? 'false' : `(or ${e.of.map((x) => lo(x)).join(' ')})`
      case 'quant': case 'count': {
        const inner: TypeCtx = { ...ctx, scope: { ...ctx.scope, [e.name]: e.entity } }
        // names of the same entity already bound stand for other instances
        const taken = Object.entries(ctx.scope ?? {}).filter(([n, en]) => n in bind && (isA(p, en, e.entity) || isA(p, e.entity, en))).map(([n]) => bind[n])
        const insts = universe(e.entity, universes).filter((i) => !taken.includes(i))
        const bs = insts.map((i) => low(inner, { ...bind, [e.name]: i }, e.body))
        if (e.k === 'count') return `(to_real ${sum(bs.map((b) => `(ite ${b} 1 0)`))})`
        if (e.q === 'all') return bs.length === 0 ? 'true' : `(and ${bs.join(' ')})`
        const any = bs.length === 0 ? 'false' : `(or ${bs.join(' ')})`
        return e.q === 'some' ? any : `(not ${any})`
      }
      case 'call': { const u = unfold(p, e, Object.keys(ctx.scope ?? {})); if (u.k === 'call') throw new Unsupported('a named condition that cannot be unfolded'); return lo(u, want) }
      case 'name': throw new Unsupported('instance name outside a comparison')
      case 'event': throw new Unsupported('events are not supported')
      case 'hole': throw new Unsupported('incomplete condition')
    }
  }

  const framesAll = opts.frames ?? (opts.frame ? [{ op: opts.frame, step: 0 }] : [])
  const paramInst = (op: ItemOf<'operation'>): Record<string, string> => {
    const used = new Map<Id, number>(), out: Record<string, string> = {}
    for (const x of allParams(op)) if (x.entity && !x.data && x.name) { const k = used.get(x.entity as Id) ?? 0; used.set(x.entity as Id, k + 1); out[x.name] = universe(x.entity as Id, universes)[k % N] }
    return out
  }
  const asserts: string[] = []
  for (const part of parts) {
    // bound outside: instance names stand for themselves
    const bind: Bind = { ...Object.fromEntries(Object.keys(part.ctx.scope ?? {}).map((n) => [n, n])), ...part.bind }
    cur = part.step ?? (part.after ? 1 : 0)
    // an operation's instance parameters are members of the universe (so hazards quantifying over the entity can speak about them)
    const fr = framesAll.find((f) => f.step === (part.step ?? 0))
    if (fr && !part.after) for (const [n, i] of Object.entries(paramInst(fr.op))) if (n in (part.ctx.scope ?? {}) && !part.bind?.[n]) bind[n] = i
    asserts.push(low(part.ctx, bind, part.expr, { t: 'bool' }))
  }
  cur = 0
  // a parameter found through a relationship is the instance related to the one it is found from
  for (const { op, step } of framesAll) {
    const inst = paramInst(op)
    for (const x of allParams(op)) {
      const via = x.via, rel = via && p.items[via.rel], from = via && allParams(op).find((q) => q.name === via.from), pred = rel?.kind === 'relationship' ? predicateOf(p, rel.id) : null
      if (!via || rel?.kind !== 'relationship' || !from || !pred || !x.entity || !from.entity || !(x.name in inst) || !(via.from in inst)) continue
      const fi = rel.ends.findIndex((e) => isA(p, from.entity as Id<'entity'>, e.entity))
      const ti = rel.ends.findIndex((e, i) => i !== fi && isA(p, x.entity as Id<'entity'>, e.entity))
      if (fi < 0 || ti < 0) continue
      const at = rel.ends.map((_, i) => (i === fi ? 'f' : i === ti ? 't' : ''))
      cur = step
      asserts.push(low({ p }, { f: inst[via.from], t: inst[x.name] }, is(pred.id, 'true', ...at), { t: 'bool' }))
    }
  }
  cur = 0

  // domain laws hold in every state used; a law that cannot be lowered is skipped
  if (opts.laws !== false) {
    const last = Math.max(lanesOfVar.length - 1, 0, ...(opts.frames ?? (opts.frame ? [{ step: 0 }] : [])).map((f) => f.step + 1))
    for (const law of lawsOf(p)) for (let st = 0; st <= last; st++) {
      cur = st
      try { asserts.push(low({ p }, {}, law.expr, { t: 'bool' })) } catch (e) { if (!(e instanceof Unsupported)) throw e }
    }
    cur = 0
  }

  // frame of an operation: variables its rows do not assign stay unchanged
  const frames = opts.frames ?? (opts.frame ? [{ op: opts.frame, step: 0 }] : [])
  const assignedBy = frames.map(({ op }) => {
    const assigned = new Set<string>()
    if (op.post.length) {
      const identity = { ...Object.fromEntries(allParams(op).filter((x) => x.name).map((x) => [x.name, x.name])), ...paramInst(op) }
      for (const row of op.post) {
        const qa = quantAssign(row), a = qa ? null : assignment(row) ?? choice(row)
        if (qa) { const l = (assignment(qa.inner) ?? choice(qa.inner))!.l; assigned.add(l.id) }
        else if (a) assigned.add(laneFor(a.l.id, a.l.at, identity).key)
      }
    }
    return assigned
  })
  const framed = new Set<string>()
  const frame = () => {
    frames.forEach(({ op, step }, i) => {
      if (!op.post.length) return
      for (const st of [step, step + 1]) for (const keys of [...stepLanes(st).values()]) for (const key of [...keys]) {
        if (framed.has(step + ':' + key)) continue
        framed.add(step + ':' + key)
        const id = idOf(Lane.parse(key)), v = p.items[id]
        if (v?.kind !== 'variable') continue
        const b = varLane(v, key, step), a = varLane(v, key, step + 1)
        if (!assignedBy[i].has(key) && !assignedBy[i].has(id)) asserts.push(`(= ${b} ${a})`)
      }
    })
  }

  // domain axioms for the variables used (plain lanes only, in each state), until nothing new is pulled in
  const done = new Set<string>()
  for (let again = true; again;) {
    again = false
    frame()
    for (let st = 0; st < lanesOfVar.length; st++) for (const [id, keys] of [...stepLanes(st)]) {
      const v = p.items[id]
      if (v?.kind !== 'variable' || !keys.includes(id) || done.has(id + st)) continue
      done.add(id + st); again = true
      cur = st
      const rules = rulesOf(v), comp = computedOf(v)
      if (!rules.length && !comp) continue
      const own = scaled(v, varLane(v, id, st)), ctx: TypeCtx = { p }
      if (comp) asserts.push(`(= ${own} ${low(ctx, {}, comp, tyOfSpec(v))})`)
      else {
        const whens = rules.map((r) => low(ctx, {}, r.when, { t: 'bool' }))
        const ty = tyOfSpec(v)
        const val = (s: string) => low(ctx, {}, { k: 'const', v: s }, ty)
        const none = (n: number) => whens.slice(0, n).map((w) => `(not ${w})`)
        const all = (xs: string[]) => (xs.length === 0 ? 'true' : `(and ${xs.join(' ')})`)
        rules.forEach((r, i) => asserts.push(`(=> ${all([whens[i], ...none(i)])} (= ${own} ${val(r.state)}))`))
        const ow = otherwiseOf(v)
        if (ow) asserts.push(`(=> ${all(none(rules.length))} (= ${own} ${val(ow)}))`)
      }
    }
    cur = 0
  }

  for (const [type, m] of syms) {
    const names = [...m.keys()]
    if (names.length > 1) asserts.push(`(distinct ${names.map((n) => q(`sym:${type}:${n}`)).join(' ')})`)
    const ord = names.filter((n) => m.get(n)!.ordered).sort(compareSymbols)
    for (let i = 1; i < ord.length; i++) asserts.push(`(< ${q(`sym:${type}:${ord[i - 1]}`)} ${q(`sym:${type}:${ord[i]}`)})`)
  }

  // implicit "has part" relationships: each part instance has exactly one whole (trivially true for a single whole)
  for (let st = 0; st < lanesOfVar.length; st++) for (const [id, keys] of [...stepLanes(st)]) {
    const v = p.items[id], r = v?.kind === 'variable' && v.parent ? p.items[v.parent] : null
    if (v?.kind !== 'variable' || r?.kind !== 'relationship' || !r.part || r.ends.length !== 2) continue
    const [whole, part] = r.ends.map((e) => e.entity)
    const wholeMany = manyEntity(p, whole), partMany = manyEntity(p, part)
    cur = st
    for (const key of [...new Set(keys)]) {
      const names = key.includes('@') ? key.slice(key.indexOf('@') + 1).split('|') : []
      if (!names.length || (wholeMany && partMany && names.length < 2)) continue // the aggregate lane, not an instance
      if (!wholeMany) { asserts.push(varLane(v, key, st)); continue }
      const pn = partMany ? names[1] ?? '' : ''
      const ls = Array.from({ length: N }, (_, j) => varLane(v, `${id}@${instanceName(p, whole, j)}${pn ? '|' + pn : ''}`, st))
      asserts.push(`(= 1 (+ ${ls.map((l) => `(ite ${l} 1 0)`).join(' ')}))`)
    }
  }
  return { smt: [...decls.values(), ...bounds.map((b) => `(assert ${b})`), ...asserts.map((a) => `(assert ${a})`)].join('\n'), lanes: [...lanes.values()] }
}


