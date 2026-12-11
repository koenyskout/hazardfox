import { secs } from '../expr/time'
import { createdEntity, isA, isPredicate, manyEntity, predicateOf } from '../domain/relations'
import { hasPrev } from '../domain/stepProperties'
import { variableName } from '../domain/names'
import { idOf, Lane } from '../trace/lane'
import { compareSymbols, parseInstant } from '../types/symbolic'
import { setText } from '../types/sets'
import { allParams } from '../operation/operations'
import { assignment, choice, existence, quantAssign } from '../operation/postcondition'
import { laneFor } from '../lang/eval'
import { selfBind, selfBindings, withSelf } from '../lang/instances'
import { isTimeType, ownerEnds, type TypeCtx, type Ty, tyOfSpec, typeOf } from '../lang/typing'
import type { Expr } from '../expr/ast'
import { is } from '../expr/build'
import { unfold } from '../lang/unfold'
import { itemsOfKind } from '../project/tree'
import { computedOf, rulesOf, type Variable } from '../domain/variable'
import { definedValue } from '../domain/refinement'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'



/**
 * Lowering of conditions (`Expr`) to SMT-LIB, one state at a time: "can this ever hold?". Pure (no solver here, see `smtSolve.ts`).
 * Sorts: boolean → Bool, range → Real (times in seconds), enumeration / symbolic → Int (state index / distinct constants, ordered ones ranked); a symbolic type with `time` → Real seconds (written times are numbers, so `b − a` is a duration).
 * Instances of many-entities are a fixed universe of `instances` names per entity; every many end of a variable is named (there is no lane for all instances).
 * Domain rules (`computed`, refinement `rules`) of the world variables used are added as axioms, one per lane (`this` = the lane's instance).
 * Two states (before and after an operation): a part marked `after` reads the new state, `x'` in a postcondition always does; with `frame`, every variable that the operation's rows do not assign stays unchanged (TLA+ style).
 * A period is two Ints or, over a time type, two Reals (start ≤ end, `#end` suffix) ranked like symbols; only its functions, = and ≠ lower (no computed / rule / parameter periods).
 * A set of n states is an n-bit vector (bit i = state i); contains / including / excluding / size are bit operations.
 * An instance of a created entity exists in a state or not (a Bool per instance and state, `ex`): quantifiers range over the existing ones, `o in E` reads it, a relationship never holds for an instance that does not exist; it changes only through an operation's `new` parameters (absent before, present after) and `delete` rows, and every other instance parameter of a created entity exists.
 * `prev(e)` reads the state before (not in the first state). Not lowered (→ `Unsupported`): since, heldFor, events, successor / predecessor, holes.
 */

export class Unsupported extends Error {}

type Bind = Record<string, string>
export interface SmtPart { expr: Expr; ctx: TypeCtx; /** read the state after the operation (= step 1) */ after?: boolean; /** the state read: 0 = start; `x'` reads the next one */ step?: number; /** instance names bound from outside (an operation's instance parameters) */ bind?: Bind }
/** The formal domain laws: assumptions of role `law` with a condition. They hold in every state. */
const roleOf = (p: Project, role: 'law' | 'property', step: boolean): { id: Id<'assumption'>; expr: Expr }[] => itemsOfKind(p, 'assumption').flatMap((a) => (a.role === role && a.when && hasPrev(a.when) === step ? [{ id: a.id, expr: a.when }] : []))
/** Domain laws about one state (assumed in every state). */
export const lawsOf = (p: Project) => roleOf(p, 'law', false)
/** Domain laws about a step (with `prev`: assumed for every two consecutive states). */
export const stepLawsOf = (p: Project) => roleOf(p, 'law', true)
/** Expected properties (checked, never assumed), about one state or (with `prev`) a step. */
export const propertiesOf = (p: Project) => [...roleOf(p, 'property', false), ...roleOf(p, 'property', true)]
/** Name of the i-th (0-based) solver instance of an entity. */
export const instanceName = (p: Project, entity: Id, i: number): string => `${(p.items[entity]?.title || 'x').replace(/[^\w]+/g, '') || 'x'}${i + 1}`
interface SmtLane { /** a period's end (its `smt` is the start) */ end?: string; smt: string; label: string; id: Id | null; names: string[]; decode: (raw: string) => string }
export interface Lowered { smt: string; lanes: SmtLane[] }

const isConst = (e: Expr) => e.k === 'const' || e.k === 'hole'
const real = (n: number): string => {
  if (!Number.isFinite(n)) throw new Unsupported('number out of range')
  const s = Number.isInteger(n) ? n.toFixed(1) : String(n)
  if (/e/i.test(s)) throw new Unsupported('number too large or small')
  return n < 0 ? `(- ${s.slice(1)})` : s
}
const q = (s: string) => `|${s.replace(/[|\\]/g, '_')}|`
/** The SMT constant of a period's end, next to its start. */
const endSmt = (start: string) => start.slice(0, -1) + '#end|'

type LowerOpts = { instances?: number; frame?: ItemOf<'operation'>; /** a sequence of operations, one per step (step i → i+1), each framed */ frames?: { op: ItemOf<'operation'>; step: number }[]; /** add the domain laws (default true) */ laws?: boolean }
type Frame = { op: ItemOf<'operation'>; step: number }
const sum = (xs: string[]) => (xs.length === 0 ? '0' : xs.length === 1 ? xs[0] : `(+ ${xs.join(' ')})`)
/** Sets of n states are bit-vectors of n bits, bit i = state i. */
const bvLit = (n: number, members: number[]) => '#b' + Array.from({ length: n }, (_, k) => (members.includes(n - 1 - k) ? '1' : '0')).join('')
const bvSet = (states: string[]) => (r: string) => {
  const bits = r.startsWith('#b') ? r.slice(2) : r.startsWith('#x') ? BigInt('0x' + r.slice(2)).toString(2).padStart(states.length, '0') : null
  return bits === null ? r : setText(states.filter((_, i) => bits[bits.length - 1 - i] === '1'), states)
}
const enumBound = (smt: string, n: number) => `(and (>= ${smt} 0) (< ${smt} ${Math.max(1, n)}))`
const namesOf = (key: string) => (key.includes('@') ? key.slice(key.indexOf('@') + 1).split('|') : [])

/** One lowering: the declarations, bounds and assertions collected so far, and the state (`cur`) the expression being lowered reads. Each `assert…` method adds one kind of fact. */
class Lowering {
  private readonly N: number
  private readonly frames: Frame[]
  private readonly decls = new Map<string, string>()
  private readonly lanes = new Map<string, SmtLane>()
  private readonly bounds: string[] = []
  private readonly asserts: string[] = []
  private readonly syms = new Map<string, Map<string, { ordered: boolean }>>()
  private readonly universes = new Map<Id, string[]>()
  private readonly lanesOfVar: Map<Id, string[]>[] = []
  private readonly framed = new Set<string>()
  /** the entity of each universe instance */
  private readonly owner = new Map<string, Id>()
  /** the existence constants declared per state: instance names */
  private readonly exAt: Set<string>[] = []
  private cur = 0

  constructor(private readonly p: Project, private readonly opts: LowerOpts) {
    this.N = Math.max(1, opts.instances ?? 2)
    this.frames = opts.frames ?? (opts.frame ? [{ op: opts.frame, step: 0 }] : [])
  }

  private declare(smt: string, sort: string, lane: SmtLane) {
    if (!this.decls.has(smt)) { this.decls.set(smt, `(declare-const ${smt} ${sort})`); this.lanes.set(smt, lane) }
    return smt
  }
  private stepLanes(n: number) { return (this.lanesOfVar[n] ??= new Map<Id, string[]>()) }
  private varLane(v: Variable, key: string, step = this.cur): string {
    const smt = q((step === 0 ? 'v:' : step === 1 ? 'w:' : `s${step}:`) + key)
    if (this.decls.has(smt)) return smt
    const names = namesOf(key)
    const label = `${variableName(this.p, v) || 'variable'}${step === 0 ? '' : step === 1 ? '′' : '′' + step}${names.length ? '@' + names.join('|') : ''}`
    const base = { id: v.id, names, label, smt }
    if (v.type === 'period') {
      const end = endSmt(smt)
      const [sort, decode] = this.symSort(v.symbolicType)
      this.declare(smt, sort, { ...base, end, decode })
      this.declare(end, sort, { smt: end, label: base.label + ' (end)', id: null, names: [], decode })
      this.bounds.push(`(<= ${smt} ${end})`)
    } else if (v.type === 'boolean') this.declare(smt, 'Bool', { ...base, decode: (r) => r })
    else if (v.type === 'range') {
      this.declare(smt, 'Real', { ...base, decode: (r) => r })
      if (v.min !== null) this.bounds.push(`(>= ${smt} ${real(v.min)})`)
      if (v.max !== null) this.bounds.push(`(<= ${smt} ${real(v.max)})`)
    } else if (v.type === 'symbolic') { const [sort, decode] = this.symSort(v.symbolicType); this.declare(smt, sort, { ...base, decode }) }
    else if (v.type === 'set') {
      if (!v.states.length) throw new Unsupported('a set of an enumeration without states')
      this.declare(smt, `(_ BitVec ${v.states.length})`, { ...base, decode: bvSet(v.states) })
    } else {
      this.declare(smt, 'Int', { ...base, decode: (r) => v.states[Number(r)] ?? r })
      this.bounds.push(enumBound(smt, v.states.length))
    }
    const lv = this.stepLanes(step)
    lv.set(v.id, [...(lv.get(v.id) ?? []), key])
    return smt
  }
  /** Symbols of a time type are seconds (Real), other symbols distinct Ints. */
  private symSort(type: string): [string, (r: string) => string] { return isTimeType(this.p, type) ? ['Real', (r) => r] : ['Int', (r) => `#${r}`] }
  private symConst(type: string, name: string, ordered: boolean): string {
    const at = isTimeType(this.p, type) ? parseInstant(name) : null
    if (at !== null) return real(at)
    const smt = q(`sym:${type}:${name}`)
    this.declare(smt, this.symSort(type)[0], { smt, label: name, id: null, names: [], decode: (r) => r })
    const m = this.syms.get(type) ?? new Map<string, { ordered: boolean }>()
    m.set(name, { ordered }); this.syms.set(type, m)
    return smt
  }
  private universe(entity: Id): string[] {
    let u = this.universes.get(entity)
    if (!u) { u = Array.from({ length: this.N }, (_, i) => instanceName(this.p, entity, i)); this.universes.set(entity, u); for (const n of u) if (!this.owner.has(n)) this.owner.set(n, entity) }
    return u
  }
  /** Whether instance `inst` (of `entity`, unless the universe says otherwise) exists in state `step`: a Bool constant for a created entity, else true. */
  private exists(inst: string, entity: Id, step = this.cur): string {
    const e = this.owner.get(inst) ?? entity
    if (!inst || !createdEntity(this.p, e)) return 'true'
    if (!this.owner.has(inst)) this.owner.set(inst, e)
    const smt = q(`ex${step}:${inst}`)
    this.declare(smt, 'Bool', { smt, label: `${inst} exists${step ? '′'.repeat(Math.min(step, 1)) + (step > 1 ? step : '') : ''}`, id: null, names: [inst], decode: (r) => r })
    ;(this.exAt[step] ??= new Set()).add(inst)
    return smt
  }
  private scaled(v: Variable, t: string) { return v.type === 'range' && secs(v.unit.trim()) !== 1 ? `(* ${t} ${real(secs(v.unit.trim()))})` : t }
  /** The universe instances an operation's instance parameters stand for (one per parameter of the same entity). */
  private paramInst(op: ItemOf<'operation'>): Record<string, string> {
    const used = new Map<Id, number>(), out: Record<string, string> = {}
    for (const x of allParams(op)) if (x.entity && !x.data && x.name) { const k = used.get(x.entity) ?? 0; used.set(x.entity, k + 1); out[x.name] = this.universe(x.entity)[k % this.N] }
    return out
  }
  private atStep<T>(step: number, f: () => T): T { const was = this.cur; this.cur = step; try { return f() } finally { this.cur = was } }

  // ---- expressions

  private low(ctx: TypeCtx, bind: Bind, e: Expr, want: Ty = { t: 'any' }): string {
    const lo = (x: Expr, w?: Ty) => this.low(ctx, bind, x, w)
    switch (e.k) {
      case 'const': return this.lowConst(e, want)
      case 'var': {
        const v = this.p.items[e.id]
        if (v?.kind !== 'variable') throw new Unsupported('a variable no longer exists')
        if (v.type === 'period') throw new Unsupported('a period is only used in comparisons and period functions')
        const lane = laneFor(e.id, e.at, bind), step = e.next ? this.cur + 1 : this.cur
        const own = this.scaled(v, this.varLane(v, lane.key, step))
        if (!isPredicate(this.p, v)) return own
        // a relationship holds only between instances that exist
        const ends = ownerEnds(this.p, v), ex = lane.at.flatMap((n, k) => (n && ends[k] ? [this.exists(n, ends[k].entity, step)] : [])).filter((x) => x !== 'true')
        return ex.length ? `(and ${ex.join(' ')} ${own})` : own
      }
      case 'member': {
        const inst = bind[e.name], ent = (inst && this.owner.get(inst)) || ctx.bindings?.[e.name]
        if (inst === undefined || !ent) throw new Unsupported('instance outside its quantifier')
        if (!isA(this.p, ent, e.entity)) { if (isA(this.p, e.entity, ent)) throw new Unsupported('whether an instance is of a specialisation'); return 'false' }
        return this.exists(inst, ent, e.next ? this.cur + 1 : this.cur)
      }
      case 'param': {
        const t = ctx.params?.[e.name]
        if (!t) throw new Unsupported(`no parameter ${e.name}`)
        if (t.t === 'period') throw new Unsupported('period parameters are not supported')
        const smt = q('param:' + e.name)
        this.declare(smt, t.t === 'bool' ? 'Bool' : t.t === 'num' || (t.t === 'sym' && isTimeType(this.p, t.name)) ? 'Real' : 'Int', { smt, label: '$' + e.name, id: null, names: [], decode: (r) => (t.t === 'enum' ? t.states[Number(r)] ?? r : r) })
        if (t.t === 'enum') this.bounds.push(enumBound(smt, t.states.length))
        if (t.t === 'num' && t.min != null) this.bounds.push(`(>= ${smt} ${real(t.min)})`)
        if (t.t === 'num' && t.max != null) this.bounds.push(`(<= ${smt} ${real(t.max)})`)
        return smt
      }
      case 'text': {
        const smt = q('text:' + e.text.trim())
        this.declare(smt, 'Bool', { smt, label: `“${e.text.trim()}”`, id: null, names: [], decode: (r) => r })
        return smt
      }
      case 'app': return this.lowApp(ctx, bind, e, want)
      case 'cmp': return this.lowCmp(ctx, bind, e)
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
      case 'case': return this.lowCase(ctx, bind, e, want)
      case 'not': return `(not ${lo(e.e)})`
      case 'imp': return `(=> ${lo(e.a)} ${lo(e.b)})`
      case 'iff': return `(= ${lo(e.a)} ${lo(e.b)})`
      case 'and': return e.of.length === 0 ? 'true' : `(and ${e.of.map((x) => lo(x)).join(' ')})`
      case 'or': return e.of.length === 0 ? 'false' : `(or ${e.of.map((x) => lo(x)).join(' ')})`
      case 'quant': case 'count': return this.lowQuant(ctx, bind, e)
      case 'call': { const u = unfold(this.p, e, Object.keys(ctx.bindings ?? {})); if (u.k === 'call') throw new Unsupported('a named condition that cannot be unfolded'); return lo(u, want) }
      case 'name': throw new Unsupported('instance name outside a comparison')
      case 'event': throw new Unsupported('events are not supported')
      case 'hole': throw new Unsupported('incomplete condition')
    }
  }

  private lowConst(e: Extract<Expr, { k: 'const' }>, want: Ty): string {
    if (e.unit) return real(Number(e.v) * secs(e.unit))
    switch (want.t) {
      case 'bool': return e.v === 'true' ? 'true' : 'false'
      case 'num': { const n = Number(e.v); if (e.v.trim() === '' || !Number.isFinite(n)) throw new Unsupported('incomplete number'); return real(n * secs(want.unit)) }
      case 'enum': { const i = want.states.indexOf(e.v); if (i < 0) throw new Unsupported(`"${e.v}" is not a state`); return String(i) }
      case 'sym': return this.symConst(want.name, e.v, want.ordered)
      default: if (e.v === 'true' || e.v === 'false') return e.v; if (e.v.trim() !== '' && Number.isFinite(Number(e.v))) return real(Number(e.v)); throw new Unsupported('constant of unknown type')
    }
  }

  private lowApp(ctx: TypeCtx, bind: Bind, e: Extract<Expr, { k: 'app' }>, want: Ty): string {
    if (e.fn === 'prev') { if (this.cur === 0) throw new Unsupported('prev in the first state'); return this.atStep(this.cur - 1, () => this.low(ctx, bind, e.args[0], want)) }
    if (e.fn === 'size' || e.fn === 'including' || e.fn === 'excluding' || (e.fn === 'contains' && typeOf(ctx, e.args[0]).t === 'set')) return this.lowSet(ctx, bind, e)
    if (e.fn === 'start' || e.fn === 'end') return this.lowPeriod(ctx, bind, e.args[0])[e.fn === 'start' ? 0 : 1]
    if (e.fn === 'contains' || e.fn === 'overlaps' || e.fn === 'before' || e.fn === 'after') {
      const name = [e.args[0], e.args[1]].map((x) => typeOf(ctx, x)).map((t) => (t.t === 'period' || t.t === 'sym' ? t.name : '')).find(Boolean) ?? ''
      const [x, y] = e.args.map((a) => this.lowSpan(ctx, bind, a, name))
      switch (e.fn) {
        case 'contains': return `(and (<= ${x[0]} ${y[0]}) (<= ${y[1]} ${x[1]}))`
        case 'overlaps': return `(and (<= ${x[0]} ${y[1]}) (<= ${y[0]} ${x[1]}))`
        case 'before': return `(< ${x[1]} ${y[0]})`
        default: return `(< ${y[1]} ${x[0]})`
      }
    }
    if (e.fn === 'period') throw new Unsupported('a period is only used in comparisons and period functions')
    const st = e.args.map((x) => typeOf(ctx, x)).find((t) => t.t === 'sym')
    if (e.fn === '−' && st) { const [a, b] = e.args.map((x) => this.low(ctx, bind, x, st)); return `(- ${a} ${b})` }
    if (!['+', '−', '×', '÷', 'min', 'max', 'abs'].includes(e.fn)) throw new Unsupported(`${e.fn} is not supported`)
    const numUnit = (t: Ty) => (t.t === 'num' ? t.unit : null)
    const u = e.args.filter((x) => !isConst(x)).map((x) => numUnit(typeOf(ctx, x))).find((x) => x !== null) ?? numUnit(want)
    const w: Ty = { t: 'num', unit: u }
    const a = e.args.map((x) => this.low(ctx, bind, x, w))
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

  /** Membership, size, and a set with a member added or removed (bit operations). */
  private lowSet(ctx: TypeCtx, bind: Bind, e: Extract<Expr, { k: 'app' }>): string {
    const t = typeOf(ctx, e.args[0])
    if (t.t !== 'set' || !t.states.length) throw new Unsupported('not a set of known states')
    const n = t.states.length, S = this.low(ctx, bind, e.args[0], t)
    const bit = (i: number) => `(= ((_ extract ${i} ${i}) ${S}) #b1)`
    if (e.fn === 'size') return `(+ 0.0 ${t.states.map((_, i) => `(ite ${bit(i)} 1.0 0.0)`).join(' ')})`
    const x = this.low(ctx, bind, e.args[1], { t: 'enum', states: t.states })
    const mask = /^\d+$/.test(x) ? bvLit(n, [Number(x)]) : t.states.slice(0, -1).reduceRight((acc, _, i) => `(ite (= ${x} ${i}) ${bvLit(n, [i])} ${acc})`, bvLit(n, [n - 1]))
    switch (e.fn) {
      case 'contains': return `(not (= (bvand ${S} ${mask}) ${bvLit(n, [])}))`
      case 'including': return `(bvor ${S} ${mask})`
      default: return `(bvand ${S} (bvnot ${mask}))`
    }
  }

  /** The start and end of a period-valued expression: a variable or `period(a, b)`; `name` is the timestamp type constants take when the expression names none. */
  private lowPeriod(ctx: TypeCtx, bind: Bind, e: Expr, name = ''): [string, string] {
    if (e.k === 'var') {
      const v = this.p.items[e.id]
      if (v?.kind !== 'variable' || v.type !== 'period') throw new Unsupported('not a period')
      const s = this.varLane(v, laneFor(e.id, e.at, bind).key, e.next ? this.cur + 1 : this.cur)
      return [s, endSmt(s)]
    }
    if (e.k === 'app' && e.fn === 'period') {
      const t = typeOf(ctx, e), sym: Ty = { t: 'sym', name: (t.t === 'period' && t.name) || name, ordered: true, sequential: false }
      return [this.low(ctx, bind, e.args[0], sym), this.low(ctx, bind, e.args[1], sym)]
    }
    throw new Unsupported('this period expression is not supported')
  }
  /** A period, or a timestamp as the period from itself to itself. */
  private lowSpan(ctx: TypeCtx, bind: Bind, e: Expr, name: string): [string, string] {
    const t = typeOf(ctx, e)
    if (t.t === 'period' && !(isConst(e))) return this.lowPeriod(ctx, bind, e, name)
    const x = this.low(ctx, bind, e, { t: 'sym', name: (t.t === 'sym' && t.name) || name, ordered: true, sequential: false })
    return [x, x]
  }

  private lowCmp(ctx: TypeCtx, bind: Bind, e: Extract<Expr, { k: 'cmp' }>): string {
    const tl = typeOf(ctx, e.l), tr = typeOf(ctx, e.r)
    if (tl.t === 'period' || tr.t === 'period') {
      const name = (tl.t === 'period' && tl.name) || (tr.t === 'period' && tr.name) || ''
      const [a, b] = [this.lowPeriod(ctx, bind, e.l, name), this.lowPeriod(ctx, bind, e.r, name)]
      const same = `(and (= ${a[0]} ${b[0]}) (= ${a[1]} ${b[1]}))`
      if (e.op !== '=' && e.op !== '≠') throw new Unsupported('periods have no order')
      return e.op === '=' ? same : `(not ${same})`
    }
    if (tl.t === 'inst' || tr.t === 'inst') {
      // trace instances are distinct constants; bound names are compared by the instances they stand for
      const x = e.l.k === 'name' ? bind[e.l.name] : undefined, y = e.r.k === 'name' ? bind[e.r.name] : undefined
      if (x === undefined || y === undefined) throw new Unsupported('instance comparison')
      return (e.op === '=') === (x === y) ? 'true' : 'false'
    }
    const t = isConst(e.l) ? tr : tl
    const a = this.low(ctx, bind, e.l, t), b = this.low(ctx, bind, e.r, t)
    switch (e.op) {
      case '=': return `(= ${a} ${b})`
      case '≠': return `(not (= ${a} ${b}))`
      case '<': return `(< ${a} ${b})`
      case '≤': return `(<= ${a} ${b})`
      case '>': return `(> ${a} ${b})`
      default: return `(>= ${a} ${b})`
    }
  }

  private lowCase(ctx: TypeCtx, bind: Bind, e: Extract<Expr, { k: 'case' }>, want: Ty): string {
    const lo = (x: Expr, w?: Ty) => this.low(ctx, bind, x, w)
    const t = typeOf(ctx, e.on)
    if (t.t !== 'enum' && t.t !== 'bool') throw new Unsupported('match needs an enumerated or yes/no value')
    const x = lo(e.on)
    if (!e.arms.length) throw new Unsupported('a case needs arms')
    const last = e.arms.length - 1
    const hit = (vs: string[]) => { const m = vs.map((v) => `(= ${x} ${lo({ k: 'const', v }, t)})`); return m.length === 1 ? m[0] : `(or ${m.join(' ')})` }
    return e.arms.reduceRight((rest, a, i) => (i === last ? lo(a.e, want) : `(ite ${hit(a.vs)} ${lo(a.e, want)} ${rest})`), '')
  }

  private lowQuant(ctx: TypeCtx, bind: Bind, e: Extract<Expr, { k: 'quant' | 'count' }>): string {
    const inner: TypeCtx = { ...ctx, bindings: { ...ctx.bindings, [e.name]: e.entity } }
    // over the instances that exist
    const bs = this.universe(e.entity).map((i) => { const b = this.low(inner, { ...bind, [e.name]: i }, e.body), ex = this.exists(i, e.entity); return ex === 'true' ? b : e.k === 'count' || e.q !== 'all' ? `(and ${ex} ${b})` : `(=> ${ex} ${b})` })
    if (e.k === 'count') return `(to_real ${sum(bs.map((b) => `(ite ${b} 1 0)`))})`
    if (e.q === 'all') return bs.length === 0 ? 'true' : `(and ${bs.join(' ')})`
    const any = bs.length === 0 ? 'false' : `(or ${bs.join(' ')})`
    return e.q === 'some' ? any : `(not ${any})`
  }

  // ---- facts

  /** The conditions to hold, each read at its state. */
  assertParts(parts: SmtPart[]) {
    for (const part of parts) {
      // bound outside: instance names stand for themselves
      const bind: Bind = { ...Object.fromEntries(Object.keys(part.ctx.bindings ?? {}).map((n) => [n, n])), ...part.bind }
      // an operation's instance parameters are members of the universe (so hazards quantifying over the entity can speak about them)
      const fr = this.frames.find((f) => f.step === (part.step ?? 0))
      if (fr && !part.after) for (const [n, i] of Object.entries(this.paramInst(fr.op))) if (n in (part.ctx.bindings ?? {}) && !part.bind?.[n]) bind[n] = i
      this.asserts.push(this.atStep(part.step ?? (part.after ? 1 : 0), () => this.low(part.ctx, bind, part.expr, { t: 'bool' })))
    }
  }

  /** A parameter found through a relationship is the instance related to the one it is found from. */
  assertParamLinks() {
    const p = this.p
    for (const { op, step } of this.frames) {
      const inst = this.paramInst(op)
      for (const x of allParams(op)) {
        const via = x.via, rel = via && p.items[via.rel], from = via && allParams(op).find((q) => q.name === via.from), pred = rel?.kind === 'relationship' ? predicateOf(p, rel.id) : null
        if (!via || rel?.kind !== 'relationship' || !from || !pred || !x.entity || !from.entity || !(x.name in inst) || !(via.from in inst)) continue
        const fi = rel.ends.findIndex((e) => isA(p, from.entity, e.entity))
        const ti = rel.ends.findIndex((e, i) => i !== fi && isA(p, x.entity, e.entity))
        if (fi < 0 || ti < 0) continue
        const at = rel.ends.map((_, i) => (i === fi ? 'f' : i === ti ? 't' : ''))
        this.asserts.push(this.atStep(step, () => this.low({ p }, { f: inst[via.from], t: inst[x.name] }, is(pred.id, 'true', ...at), { t: 'bool' })))
      }
    }
  }

  /** Domain laws hold in every state used (a step law in every step); a law that cannot be lowered is skipped. */
  assertLaws() {
    if (this.opts.laws === false) return
    const last = Math.max(this.lanesOfVar.length - 1, 0, ...this.frames.map((f) => f.step + 1))
    for (const law of [...lawsOf(this.p), ...stepLawsOf(this.p)]) for (let st = hasPrev(law.expr) ? 1 : 0; st <= last; st++) {
      try { this.asserts.push(this.atStep(st, () => this.low({ p: this.p }, {}, law.expr, { t: 'bool' }))) } catch (e) { if (!(e instanceof Unsupported)) throw e }
    }
  }

  /** The lanes each operation's rows assign (by lane key, or by variable id for quantified rows). */
  private assignedBy(): Set<string>[] {
    return this.frames.map(({ op }) => {
      const assigned = new Set<string>()
      const inst = this.paramInst(op)
      for (const x of op.params) if (x.new && inst[x.name]) assigned.add('ex:' + inst[x.name])
      if (op.post.length) {
        const identity = { ...Object.fromEntries(allParams(op).filter((x) => x.name).map((x) => [x.name, x.name])), ...this.paramInst(op) }
        for (const row of op.post) {
          const qa = quantAssign(row), a = qa ? null : assignment(row) ?? choice(row)
          const ex = existence(row)
          if (qa) assigned.add((assignment(qa.inner) ?? choice(qa.inner))!.l.id)
          else if (a) assigned.add(laneFor(a.l.id, a.l.at, identity).key)
          else if (ex && identity[ex.name]) assigned.add('ex:' + identity[ex.name])
        }
      }
      return assigned
    })
  }

  /** Frame of an operation: variables its rows do not assign stay unchanged (for the lanes seen so far). */
  private assertFrames(assignedBy: Set<string>[]) {
    this.frames.forEach(({ op, step }, i) => {
      const inst = this.paramInst(op), born = op.params.flatMap((x) => (x.new && inst[x.name] ? [inst[x.name]] : []))
      for (const st of [step, step + 1]) for (const keys of [...this.stepLanes(st).values()]) for (const key of [...keys]) {
        if (this.framed.has(step + ':' + key)) continue
        this.framed.add(step + ':' + key)
        const id = idOf(Lane.parse(key)), v = this.p.items[id]
        if (v?.kind !== 'variable' || assignedBy[i].has(key) || assignedBy[i].has(id)) continue
        const b = this.varLane(v, key, step), a = this.varLane(v, key, step + 1)
        // a new instance starts without links and with unknown values
        if (born.some((n) => namesOf(key).includes(n))) { if (isPredicate(this.p, v)) this.asserts.push(`(not ${a})`); continue }
        if (op.post.length) this.asserts.push(v.type === 'period' ? `(and (= ${b} ${a}) (= ${endSmt(b)} ${endSmt(a)}))` : `(= ${b} ${a})`)
      }
      // existence changes only through `new` parameters and `delete` rows (also for an operation without rows: creating is part of its signature)
      for (const st of [step, step + 1]) for (const n of [...(this.exAt[st] ?? [])]) {
        if (this.framed.has(step + ':ex:' + n)) continue
        this.framed.add(step + ':ex:' + n)
        const ent = this.owner.get(n)
        if (!ent || assignedBy[i].has('ex:' + n) || (!op.post.length && !born.length)) continue
        this.asserts.push(`(= ${this.exists(n, ent, step)} ${this.exists(n, ent, step + 1)})`)
      }
    })
  }

  /** What an operation's signature says about existence: a `new` parameter's instance does not exist before and does after; every other instance parameter of a created entity exists before. */
  assertExistence() {
    for (const { op, step } of this.frames) {
      const inst = this.paramInst(op)
      for (const x of op.params) {
        const i = inst[x.name]
        if (!i || x.data || x.via || this.p.items[x.entity]?.kind !== 'entity' || !createdEntity(this.p, x.entity)) continue
        if (x.new) this.asserts.push(`(not ${this.exists(i, x.entity, step)})`, this.exists(i, x.entity, step + 1))
        else this.asserts.push(this.exists(i, x.entity, step))
      }
    }
  }

  /** Domain rules (`computed`, refinement `rules`) of the variables used, and the operation frames, until nothing new is pulled in. */
  assertRulesAndFrames() {
    const assignedBy = this.assignedBy(), done = new Set<string>()
    for (let again = true; again;) {
      again = false
      this.assertFrames(assignedBy)
      for (let st = 0; st < this.lanesOfVar.length; st++) for (const [id, keys] of [...this.stepLanes(st)]) {
        const v = this.p.items[id]
        if (v?.kind !== 'variable') continue
        for (const key of new Set(keys)) {
          if (done.has(key + '#' + st)) continue
          done.add(key + '#' + st); again = true
          this.atStep(st, () => this.assertRules(v, key, st))
        }
      }
    }
  }

  private assertRules(v: Variable, key: string, st: number) {
    const rules = rulesOf(v), comp = computedOf(v)
    if (!rules.length && !comp) return
    if (v.type === 'period') throw new Unsupported('computed or refined periods are not supported')
    const own = this.scaled(v, this.varLane(v, key, st)), ctx: TypeCtx = { p: this.p, bindings: selfBindings(this.p, v) }, ty = tyOfSpec(v)
    const bind = selfBind(this.p, v, namesOf(key))
    this.asserts.push(`(= ${own} ${this.low(ctx, bind, withSelf(this.p, v, definedValue(this.p, v)!), ty)})`)
  }

  /** Symbolic constants of one type are distinct, and the ordered ones ranked. */
  assertSymbols() {
    for (const [type, m] of this.syms) {
      const names = [...m.keys()]
      if (names.length > 1) this.asserts.push(`(distinct ${names.map((n) => q(`sym:${type}:${n}`)).join(' ')})`)
      const ord = names.filter((n) => m.get(n)!.ordered).sort(compareSymbols)
      for (let i = 1; i < ord.length; i++) this.asserts.push(`(< ${q(`sym:${type}:${ord[i - 1]}`)} ${q(`sym:${type}:${ord[i]}`)})`)
    }
  }

  /** Implicit "has part" relationships: each part instance has exactly one whole (trivially true for a single whole). */
  assertWholes() {
    const p = this.p
    for (let st = 0; st < this.lanesOfVar.length; st++) for (const [id, keys] of [...this.stepLanes(st)]) {
      const v = p.items[id], r = v?.kind === 'variable' && v.parent ? p.items[v.parent] : null
      if (v?.kind !== 'variable' || r?.kind !== 'relationship' || !r.part || r.ends.length !== 2) continue
      const [whole, part] = r.ends.map((e) => e.entity)
      const wholeMany = manyEntity(p, whole), partMany = manyEntity(p, part)
      this.atStep(st, () => {
        for (const key of [...new Set(keys)]) {
          const names = namesOf(key)
          if (names.filter(Boolean).length < +wholeMany + +partMany) continue // a many end without a name: not a lane
          if (!wholeMany) { this.asserts.push(this.varLane(v, key, st)); continue }
          const pn = partMany ? names[1] ?? '' : ''
          const ls = Array.from({ length: this.N }, (_, j) => this.varLane(v, `${id}@${instanceName(p, whole, j)}${pn ? '|' + pn : ''}`, st))
          this.asserts.push(`(= 1 (+ ${ls.map((l) => `(ite ${l} 1 0)`).join(' ')}))`)
        }
      })
    }
  }

  result(): Lowered {
    return { smt: [...this.decls.values(), ...this.bounds.map((b) => `(assert ${b})`), ...this.asserts.map((a) => `(assert ${a})`)].join('\n'), lanes: [...this.lanes.values()] }
  }
}

/** Lower the conjunction of `parts` (all must hold) with the domain axioms of what they use. */
export function lower(p: Project, parts: SmtPart[], opts: LowerOpts = {}): Lowered {
  const l = new Lowering(p, opts)
  l.assertParts(parts)
  l.assertParamLinks()
  l.assertExistence()
  l.assertLaws()
  l.assertRulesAndFrames()
  l.assertSymbols()
  l.assertWholes()
  return l.result()
}
