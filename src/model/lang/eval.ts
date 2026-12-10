import { secs, UNIT_S } from '../expr/time'
import { unfold } from './unfold'
import { Lane, type VarLane } from '../trace/lane'
import { type CmpOp, type EventId, type Expr } from '../expr/ast'
import type { Id } from '../base/ids'
import { parseSet, setText } from '../types/sets'
import { compareSymbols, parseInstant, parsePeriod, periodRelation, periodText, symbolAfter, symbolBefore } from '../types/symbolic'
import { type TypeCtx, infer, isConst } from './typing'
import { world } from './scope'

// ---- evaluation

/** Whether `a` has held for at least `d` seconds (Lean `heldGe`): true when it is certainly true on a stretch of steps
 * back to one at least `d` before now, false when no such stretch is even possible, otherwise unknown. Unlike the
 * exact `heldFor`, it decides as soon as enough is known (e.g. 5 s known true, even if what came before is not). */
function heldAtLeast(ctx: TypeCtx, a: Expr, env: Env, bind: Bind, d: number): boolean | null {
  if (d <= 0) return true
  if (evalExpr(ctx, a, env, bind) === false) return false
  const now = env.time
  if (now == null) return null
  let allTrue = true, may = false
  for (let s: Env | null = env; s; s = s.before()) {
    const x = evalExpr(ctx, a, s, bind)
    if (x === false) break
    if (x !== true) allTrue = false
    if (allTrue && s.time != null && now - s.time >= d) return true
    if (s.time == null || now - s.time >= d) may = true
  }
  return may ? null : false
}

type Val = number | string | boolean | null
/** One trace step as seen by an expression. `get` reads a lane. */
export interface Env {
  get(lane: Lane): string | undefined
  /** The step before (for `prev`, `heldFor`); null at the first. */
  before(): Env | null
  /** Step time in seconds (null: unknown). */
  time: number | null
  /** Seconds since the event last occurred (null: unknown). */
  since(id: EventId): number | null
  /** The instances of an entity known at this step. */
  instances(entity: Id<'entity'>): string[]
  /** Lane keys (with instance names) that carry a value at this step: an unnamed variable stands for any of its instances. */
  lanes(): Lane[]
  /** Value after an operation (x'): the lane's new value (postconditions only). */
  next?(lane: Lane): string | undefined
  param?(name: string): string | undefined
}
/** An environment that knows only values (and what `o` adds): no history, no instances. */
export const bareEnv = (get: Env['get'], o: Partial<Env> = {}): Env => ({ get, before: () => null, time: null, since: () => null, instances: () => [], lanes: () => [], ...o })
type Bind = Record<string, string>

/** The lane a variable reads once its instance names are bound. */
export const laneFor = (id: Id, at: string[] | undefined, bind: Bind): VarLane => Lane.variable(id, (at ?? []).map((n) => (n ? bind[n] ?? '' : '')))
const tyUnit = (ctx: TypeCtx, e: Expr): string | null => { const t = infer(ctx, e, [], []); return t.t === 'num' ? t.unit : null }
const numeric = (x: Val): number | null => (typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)) ? Number(x) : null)
export const kleeneAnd = (xs: (boolean | null)[]): boolean | null => (xs.includes(false) ? false : xs.includes(null) ? null : true)
const kleeneOr = (xs: (boolean | null)[]): boolean | null => (xs.includes(true) ? true : xs.includes(null) ? null : false)
/** A symbolic or period value as text (a constant like 12 evaluates to a number). */
const word = (v: Val): string | null => (v === null || typeof v === 'boolean' ? null : String(v))
const asBool = (v: Val): boolean | null => (typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : null)

/** Value of an expression at a step: numbers (times in seconds), strings, booleans (three-valued: null = unknown). */
export function evalExpr(ctx: TypeCtx, e: Expr, env: Env, bind: Bind = {}, wantUnit: string | null = null): Val {
  const { p } = ctx
  const ev = (x: Expr, u: string | null = null) => evalExpr(ctx, x, env, bind, u)
  const evb = (x: Expr) => asBool(ev(x))
  switch (e.k) {
    case 'const': {
      if (e.unit) return Number(e.v) * UNIT_S[e.unit]
      if (e.v === 'true' || e.v === 'false') return e.v === 'true'
      const n = Number(e.v)
      return e.v.trim() !== '' && Number.isFinite(n) ? n * secs(wantUnit) : e.v
    }
    case 'var': {
      const v = p.items[e.id]
      if (v?.kind !== 'variable') return null
      const read = (l: Lane) => (e.next ? env.next?.(l) : env.get(l))
      let raw = read(laneFor(e.id, e.at, bind))
      if (raw === undefined || raw === '') return null
      if (v.type === 'range') { const n = numeric(raw); return n === null ? null : n * secs(v.unit.trim()) }
      if (v.type === 'set') { const m = parseSet(raw); return m ? setText(m, v.states) : null }
      return v.type === 'boolean' ? raw === 'true' : raw
    }
    case 'name': return bind[e.name] ?? null
    case 'param': return env.param?.(e.name) ?? null
    case 'event': return null
    case 'hole': return null
    case 'text': { const raw = env.get(Lane.text(e.text)); return raw === 'true' ? true : raw === 'false' ? false : null }
    case 'app': {
      const a = e.args[0]
      switch (e.fn) {
        case 'prev': { const pe = env.before(); return pe ? evalExpr(ctx, a, pe, bind, wantUnit) : null }
        case 'succ': case 'pred': { const x = ev(a); return typeof x === 'string' ? (e.fn === 'succ' ? symbolAfter(x) : symbolBefore(x) || null) : null }
        case 'period': { const x = word(ev(a)), y = word(ev(e.args[1])); return x && y ? periodText(x, y) : null }
        case 'start': case 'end': { const x = word(ev(a)); const r = x ? parsePeriod(x) : null; return r ? r[e.fn] : null }
        case 'contains': case 'overlaps': case 'before': case 'after': {
          const x = word(ev(a)), y = word(ev(e.args[1]))
          const m = e.fn === 'contains' && x ? parseSet(x) : null
          if (m) return y === null ? null : m.includes(y)
          return x && y ? periodRelation(e.fn, x, y) : null
        }
        case 'size': { const x = word(ev(a)); const m = x ? parseSet(x) : null; return m ? m.length : null }
        case 'including': case 'excluding': {
          const x = word(ev(a)), y = word(ev(e.args[1])), m = x ? parseSet(x) : null
          if (!m || y === null) return null
          const t = tyOfSide(ctx, a)
          return setText(e.fn === 'including' ? [...m, y] : m.filter((z) => z !== y), t.t === 'set' ? t.states : [])
        }
        case 'since': return a.k === 'event' ? env.since(a.id) : null
        case 'heldFor': {
          // exact or unknown: an earlier step of unknown truth or time could lengthen the stretch
          if (evb(a) !== true) return evb(a) === null ? null : 0
          if (env.time == null) return null
          let start = env.time
          for (let s = env.before(); s; s = s.before()) {
            const x = evalExpr(ctx, a, s, bind)
            if (x === null) return null
            if (x !== true) break
            if (s.time == null) return null
            start = s.time
          }
          return env.time - start
        }
        default: {
          if (e.fn === '−' && e.args.some((x) => tyOfSide(ctx, x).t === 'sym')) {
            const [x, y] = e.args.map((x) => { const w = word(ev(x)); return w === null ? null : parseInstant(w) })
            return x === null || y === null ? null : x - y
          }
          const u = e.args.filter((x) => !isConst(x)).map((x) => tyUnit(ctx, x)).find((x) => x !== null) ?? wantUnit
          const n = e.args.map((x) => numeric(ev(x, u)))
          if (n.includes(null)) return null
          const [x, y] = n as number[]
          return e.fn === '+' ? x + y : e.fn === '−' ? x - y : e.fn === '×' ? x * y : e.fn === '÷' ? (y === 0 ? null : x / y) : e.fn === 'abs' ? Math.abs(x) : e.fn === 'min' ? Math.min(x, y) : Math.max(x, y)
        }
      }
    }
    case 'cmp': {
      const u = isConst(e.l) ? tyUnit(ctx, e.r) : tyUnit(ctx, e.l)
      if (e.l.k === 'app' && e.l.fn === 'heldFor' && (e.op === '≥' || e.op === '<')) {
        const d = ev(e.r, u), h = typeof d === 'number' ? heldAtLeast(ctx, e.l.args[0], env, bind, d) : null
        return h === null ? null : e.op === '≥' ? h : !h
      }
      const l = ev(e.l, u), r = ev(e.r, u)
      return l === null || r === null ? null : compare(ctx, e.op, l, r, e.l, e.r)
    }
    case 'between': {
      const u = tyUnit(ctx, e.e)
      const lo = ev(e.lo, u), hi = ev(e.hi, u)
      const x = ev(e.e, u)
      return x === null ? null : kleeneAnd([lo === null ? null : compare(ctx, '≥', x, lo, e.e, e.lo), hi === null ? null : compare(ctx, '≤', x, hi, e.e, e.hi)])
    }
    case 'in': {
      const u = tyUnit(ctx, e.e)
      const x = ev(e.e, u)
      return kleeneOr(e.set.map((s) => { const y = ev(s, u); return x === null || y === null ? null : compare(ctx, '=', x, y, e.e, s) }))
    }
    case 'call': { const u = unfold(p, e, Object.keys(ctx.bindings ?? {})); return u.k === 'call' ? null : ev(u, wantUnit) }
    case 'ite': { const c = evb(e.c); return c === null ? null : ev(c ? e.a : e.b, wantUnit) }
    case 'case': { const x = ev(e.on); if (x === null) return null; const a = e.arms.find((m) => m.vs.includes(String(x))); return a ? ev(a.e, wantUnit) : null }
    case 'not': { const b = evb(e.e); return b === null ? null : !b }
    case 'imp': return kleeneOr([evb(e.a) === null ? null : !evb(e.a), evb(e.b)])
    case 'iff': { const a = evb(e.a), b = evb(e.b); return a === null || b === null ? null : a === b }
    case 'and': return kleeneAnd(e.of.map(evb))
    case 'or': return kleeneOr(e.of.map(evb))
    case 'quant': {
      // different names of one entity stand for different instances
      const taken = Object.entries(ctx.bindings ?? {}).filter(([n, en]) => n in bind && world.isA(p, en, e.entity) || n in bind && world.isA(p, e.entity, en)).map(([n]) => bind[n])
      const all = env.instances(e.entity)
      const pin = ctx.pins?.[e.name]
      const inst = all.filter((x) => !taken.includes(x) && (pin === undefined || x === pin))
      const rs = inst.map((i) => asBool(evalExpr({ ...ctx, bindings: { ...ctx.bindings, [e.name]: e.entity } }, e.body, env, { ...bind, [e.name]: i })))
      if (e.q === 'all') return kleeneAnd(rs)
      const any = kleeneOr(rs)
      return e.q === 'some' ? any : any === null ? null : !any
    }
    case 'count': {
      const taken = Object.entries(ctx.bindings ?? {}).filter(([n, en]) => n in bind && world.isA(p, en, e.entity) || n in bind && world.isA(p, e.entity, en)).map(([n]) => bind[n])
      const inst = (env.instances(e.entity)).filter((x) => !taken.includes(x))
      const rs = inst.map((i) => asBool(evalExpr({ ...ctx, bindings: { ...ctx.bindings, [e.name]: e.entity } }, e.body, env, { ...bind, [e.name]: i })))
      return rs.includes(null) ? null : rs.filter(Boolean).length
    }
  }
}
function compare(ctx: TypeCtx, op: CmpOp, l: Val, r: Val, el: Expr, er: Expr): boolean | null {
  const t = tyOfSide(ctx, el), s = tyOfSide(ctx, er)
  // symbols are names, even when they look like numbers ("01" is not "1")
  const sym = t.t === 'sym' || s.t === 'sym'
  const a = sym || typeof l === 'boolean' || typeof r === 'boolean' ? null : numeric(l), b = numeric(r)
  if (a !== null && b !== null) return op === '=' ? a === b : op === '≠' ? a !== b : op === '<' ? a < b : op === '≤' ? a <= b : op === '>' ? a > b : a >= b
  const x = String(l), y = String(r)
  if (op === '=') return x === y
  if (op === '≠') return x !== y
  const en = t.t === 'enum' && t.ordered ? t : s.t === 'enum' && s.ordered ? s : null
  if (en) {
    const i = en.states.indexOf(x), j = en.states.indexOf(y)
    if (i < 0 || j < 0) return null
    return op === '<' ? i < j : op === '≤' ? i <= j : op === '>' ? i > j : i >= j
  }
  if (!(t.t === 'sym' && t.ordered) && !(s.t === 'sym' && s.ordered)) return null
  const k = compareSymbols(x, y)
  return op === '<' ? k < 0 : op === '≤' ? k <= 0 : op === '>' ? k > 0 : k >= 0
}
const tyOfSide = (ctx: TypeCtx, e: Expr) => infer(ctx, e, [], [])
/** Whether a condition holds at a step (null: unknown). */
export const holds = (ctx: TypeCtx, e: Expr, env: Env): boolean | null => asBool(evalExpr(ctx, e, env))

