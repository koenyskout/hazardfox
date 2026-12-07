import { beliefsAbout, feedbackInto, manyEndsOf, sameInstance, signalsOf, worldOf } from '../query/relations'
import { partsOf } from './formal'
import { variableName } from '../query/names'
import { type Env, evalExpr, holds as holdsExpr } from '../lang/eval'
import type { Expr } from '../expr/ast'
import { unfold } from '../lang/unfold'
import { walk } from '../expr/walk'
import { laneOfVar, requiredAtoms, textLanes, underNone } from '../lang/atoms'
import { applyPost, inFootprint, isOccurrence, operationOf, operationOfCa, preHolds, rawOf, resolveArgs } from './operations'
import { mention } from '../base/mention'
import { ucaItem } from '../query/derived'
import { itemsOfKind } from '../items/tree'
import { compareSymbols, stepOf, symbolAfter, symbolBefore, valuesOf } from '../domain/typeSpec'
import { boundSeconds, parseTime } from '../expr/time'
import { idOf, Lane, setAll, type State, type VarLane } from '../trace/lane'
import { aboutOf, type Comparison, computedOf, type ConditionOp, otherwiseOf, rulesOf, type Variable } from '../domain/types'
import type { Cause, Scenario, Uca } from '../stpa/types'
import type { Project } from '../items/item'
import type { Trace, TraceEvent, TraceStep } from '../trace/types'
import type { Id } from '../base/ids'

/** Value of a variable at step i (set there or carried forward), and whether it was set at that step. */
export function valueAt(t: Trace, i: number, id: Lane): { value: string | undefined; set: boolean } {
  for (let k = Math.min(i, t.steps.length - 1); k >= 0; k--) if (t.steps[k].values.has(id)) return { value: t.steps[k].values.get(id), set: k === i }
  return { value: undefined, set: false }
}

/** All variable values at step i. */
function stateAt(t: Trace, i: number): State {
  const out: State = new Map()
  for (const s of t.steps.slice(0, i + 1)) setAll(out, s.values)
  return out
}

/** Reads trace values; `lanes` lists the lanes with a value (variable lanes "<variable>@t1" per instance). */
/** Timing at one trace step: seconds since an event last occurred (null when step times are not numeric or it never did), the step before and the step time. */
export interface Clock { since(on: Id): number | null; /** value at the previous step */ prev(id: Id): string | undefined; back(): Getter | null; now: number | null; /** instances the trace declares per entity */ declared?: Record<string, string[]> }
export type Getter = ((lane: Lane) => string | undefined) & { lanes?: () => Lane[]; clock?: Clock; declared?: Record<string, string[]> }

/** The clock at step i: needs numeric step times ("5", "200 ms"; `parseTime`) from step 0 to i. */
export function clockAt(p: Project, t: Trace, i: number): Clock {
  const times = t.steps.slice(0, i + 1).map((s) => parseTime(s.t))
  const ok = times.length > 0 && times.every((x) => x !== null)
  const states: Record<number, State> = {}
  const st = (k: number) => (states[k] ??= traceState(p, t, k))
  return {
    declared: t.instances,
    prev: (id) => (i > 0 ? st(i - 1).get(Lane.variable(id)) : undefined),
    back: () => (i > 0 ? getter(st(i - 1), clockAt(p, t, i - 1)) : null),
    now: ok ? times[i]! : null,
    since(on) {
      if (!ok) return null
      for (let k = i; k >= 0; k--) if (t.steps[k].events.some((e) => isOccurrence(p, e, on))) return times[i]! - times[k]!
      return null
    },
  }
}
export const getter = (state: State, clock?: Clock, declared?: Record<string, string[]>): Getter => Object.assign((l: Lane) => state.get(l), { clock, declared: declared ?? clock?.declared, lanes: () => [...state].filter(([, v]) => v !== '').map(([l]) => l) })

/** The instances of an entity a trace talks about: those it declares (`Trace.instances`) and those named in its domain lanes, or the one undistinguished instance ('') when there are none. */
function universe(p: Project, get: Getter, entity: Id): string[] {
  const out = new Set<string>()
  for (const [en, names] of Object.entries(get.declared ?? {})) if (sameInstance(p, en as Id<'entity'>, entity as Id<'entity'>)) names.forEach((n) => n && out.add(n))
  for (const lane of get.lanes?.() ?? []) {
    const v = lane.kind === 'var' && p.items[lane.id]
    if (lane.kind === 'var' && v && v.kind === 'variable' && v.layer === 'domain') for (const e of manyEndsOf(p, v)) if (lane.at[e.end] && sameInstance(p, e.entity, entity)) out.add(lane.at[e.end])
  }
  return [...out]
}
/** The lane keys a trace uses: its lanes and the lanes its steps set. */
const usedLanes = (t: Trace): Lane[] => [...new Set([...t.lanes, ...t.steps.flatMap((st) => [...st.values.keys()])])]
/** The instance names a lane key carries with the entity of the end each one names (the world variable's ends; a signal or belief has those of its world variable); `bad` when it names more instances than there are ends or one of a single-instance end. */
function laneNames(p: Project, lane: Lane): { name: string; entity: Id<'entity'>; end: number }[] | 'bad' {
  if (lane.kind !== 'var') return []
  const v = p.items[lane.id]
  const w = v?.kind === 'variable' ? (v.layer === 'domain' ? v : worldOf(p, v)) : null
  if (!w) return []
  const ends = manyEndsOf(p, w)
  const out: { name: string; entity: Id<'entity'>; end: number }[] = []
  for (const [i, name] of lane.at.entries()) {
    if (!name) continue
    const e = ends.find((x) => x.end === i)
    if (!e) return 'bad'
    out.push({ name, entity: e.entity as Id<'entity'>, end: i })
  }
  return out
}
/** Where a lane names an instance the trace does not declare for the entity at that end of the variable (`bad`: more names than the variable has instance ends, or an instance of a single-instance end; `other`: the name is declared for an unrelated entity). */
export function laneInstanceIssues(p: Project, t: Trace): { lane: Lane; name: string; entity: Id<'entity'>; why: 'undeclared' | 'other' | 'bad' }[] {
  const out: ReturnType<typeof laneInstanceIssues> = []
  for (const lane of usedLanes(t)) {
    const ns = laneNames(p, lane)
    if (ns === 'bad') { out.push({ lane, name: (lane as VarLane).at.join('|'), entity: '' as Id<'entity'>, why: 'bad' }); continue }
    for (const { name, entity } of ns) {
      const decl = Object.entries(t.instances ?? {}).filter(([, l]) => l.includes(name)).map(([en]) => en as Id<'entity'>)
      if (decl.some((en) => sameInstance(p, en, entity))) continue
      out.push({ lane, name, entity, why: decl.length ? 'other' : 'undeclared' })
    }
  }
  return out
}
/** `t` declaring every instance its lanes name (under the entity at that end of the variable), so the trace's universe is stated rather than inferred from lane keys. A name already declared for another entity is left to `laneInstanceIssues`. */
export function syncInstances(p: Project, t: Trace): Trace {
  const instances: Record<string, string[]> = { ...(t.instances ?? {}) }
  let changed = false
  for (const issue of laneInstanceIssues(p, t)) {
    if (issue.why !== 'undeclared') continue
    instances[issue.entity] = [...(instances[issue.entity] ?? []), issue.name]
    changed = true
  }
  return changed ? { ...t, instances } : t
}
type Tri = boolean | null | undefined
/** Texts of all conditions in words in the project (candidate trace lanes). */
export const textConditions = (p: Project): Lane[] => [...new Set(Object.values(p.items).flatMap((it) =>
  (it.kind === 'uca' || it.kind === 'hazard' ? textLanes(it.when) : it.kind === 'definition' ? textLanes(it.body) : it.kind === 'variable' ? [...rulesOf(it).flatMap((r) => textLanes(r.when)), ...textLanes(computedOf(it))] : []).map(Lane.text)))]

/** Whether a condition holds (three-valued: null while it depends on an unknown value; undefined for no condition). Quantified names range over the trace's instances. */
export function whenHolds(p: Project, e: Expr | null, get: Getter): Tri {
  return e ? holdsExpr({ p }, e, envOf(p, get)) : undefined
}
/** A getter as an expression environment (previous steps and the clock come from `get.clock`). */
export function envOf(p: Project, get: Getter): Env {
  const c = get.clock
  return {
    get: (l) => get(l),
    before: () => { const b = c?.back?.(); return b ? envOf(p, b) : null },
    time: c?.now ?? null,
    since: (id) => c?.since(id) ?? null,
    instances: (ent) => universe(p, get, ent),
    lanes: () => get.lanes?.() ?? [],
  }
}

/** Value of a refined variable from its rules (first rule whose condition holds, else `otherwise`); undefined while a needed part is unknown. */
export function ruleValue(p: Project, v: Variable, get: Getter): string | undefined {
  for (const r of rulesOf(v)) {
    const h = whenHolds(p, r.when, get)
    if (h === null) return undefined
    if (h !== false) return r.state
  }
  return otherwiseOf(v) || undefined
}

/** Raw values with the computed ones filled in: world variables with a defined value (`computed`) or refinement rules, and a controller's beliefs about refined variables (from its beliefs about the parts). */
export function settle(p: Project, raw: State): State {
  const out: State = new Map(raw)
  const vars = itemsOfKind(p, 'variable')
  if (!vars.some((v) => rulesOf(v).length || computedOf(v))) return out
  const busy = new Set<Id>()
  const derive = (id: Id, get: (l: Lane) => string | undefined, own: string | undefined): string | undefined => {
    const v = p.items[id]
    if (v?.kind !== 'variable' || !(rulesOf(v).length || computedOf(v)) || busy.has(id)) return own
    busy.add(id)
    const x = computedOf(v) ? computedValue(p, v, get) : ruleValue(p, v, get)
    busy.delete(id)
    return x ?? own
  }
  const world = (l: Lane): string | undefined => (l.kind === 'var' && !l.at.length ? derive(l.id as Id, world, raw.get(l)) : raw.get(l))
  for (const v of vars) if (rulesOf(v).length || computedOf(v)) { const x = world(Lane.variable(v.id)); if (x !== undefined) out.set(Lane.variable(v.id), x) }
  for (const b of vars) {
    if (b.layer !== 'belief' || !b.parent || !b.about) continue
    const ctrl = b.parent
    const belief = (l: Lane): string | undefined => {
      if (l.kind !== 'var' || l.at.length) return undefined
      const x = beliefsAbout(p, ctrl as Id<'node'>, l.id as Id)[0]
      return derive(l.id as Id, belief, x ? raw.get(Lane.variable(x.id)) : undefined)
    }
    const x = derive(b.about, belief, undefined)
    if (x !== undefined) out.set(Lane.variable(b.id), x)
  }
  return out
}

/** The value a variable's defined expression gives (undefined while a needed value is unknown). */
function computedValue(p: Project, v: Variable, get: (l: Lane) => string | undefined): string | undefined {
  const e = computedOf(v)
  if (!e) return undefined
  const x = evalExpr({ p }, e, envOf(p, get), {}, v.type === 'range' ? v.unit.trim() : null)
  return x === null ? undefined : rawOf(v, x)
}

const sameArgs = (a?: Record<string, string>, b?: Record<string, string>) => !a || !b || Object.keys(a).every((k) => !(k in b) || a[k] === b[k])
/** When the effects of operation occurrences apply, per step: an instantaneous one (or any, when step times are not all numeric) at its own step; one with a `duration` at the first step at or after start + duration, or as `interrupt` at the step of a matching `interrupted` event. */
function schedule(p: Project, t: Trace): { e: TraceEvent; phase: 'post' | 'interrupt' }[][] {
  const times = t.steps.map((s) => parseTime(s.t))
  const timed = times.length > 0 && times.every((x) => x !== null)
  const pend: { e: TraceEvent; due: number }[] = []
  return t.steps.map((s, i) => {
    const out: { e: TraceEvent; phase: 'post' | 'interrupt' }[] = []
    for (const e of s.events) {
      if (e.what !== 'interrupted') continue
      const k = pend.findIndex((x) => operationOf(p, e.on) === operationOf(p, x.e.on) && sameArgs(x.e.args, e.args))
      if (k >= 0) { out.push({ e: pend[k].e, phase: 'interrupt' }); pend.splice(k, 1) }
    }
    if (timed) for (let k = 0; k < pend.length;) { if (pend[k].due <= times[i]!) { out.push({ e: pend[k].e, phase: 'post' }); pend.splice(k, 1) } else k++ }
    for (const e of s.events) {
      if (e.what !== 'occurs') continue
      const d = timed ? parseTime(operationOf(p, e.on)?.duration ?? '') : null
      if (d) pend.push({ e, due: times[i]! + d }); else out.push({ e, phase: 'post' })
    }
    return out
  })
}

/** State at step i: operations that occurred apply their effects before the values set at the same step; computed variables follow from the rest. */
export function traceState(p: Project, t: Trace, i: number): State {
  const raw: State = new Map()
  const sch = schedule(p, t)
  for (const [k, s] of t.steps.slice(0, i + 1).entries()) {
    for (const { e, phase } of sch[k]) { const st = settle(p, raw); setAll(raw, applyPost(p, e, envOf(p, getter(st, undefined, t.instances)), (l) => st.get(l), phase).assigned) }
    setAll(raw, s.values)
  }
  return settle(p, raw)
}

/** Where a trace disagrees with an operation that occurred: its precondition is false in the old state, or the postcondition: a constraint row that is false, or a value set at the same step for a variable of the operation's instances that no row assigns (it should stay unchanged). */
export function postIssues(p: Project, t: Trace): { step: number; op: Id; msg: string; pre?: boolean }[] {
  const out: ReturnType<typeof postIssues> = []
  const raw: State = new Map()
  const sch = schedule(p, t)
  t.steps.forEach((s, i) => {
    const assigned: State = new Map()
    const choices = new Map<Lane, string[]>()
    const ops: { o: NonNullable<ReturnType<typeof operationOf>>; args?: Record<string, string> }[] = []
    for (const e of s.events) {
      const o = e.what === 'occurs' ? operationOf(p, e.on) : null
      if (o && preHolds(p, e, envOf(p, getter(settle(p, raw), undefined, t.instances))) === false) out.push({ step: i, op: o.id, msg: `${o.title || 'operation'}: precondition does not hold, it cannot happen in this state`, pre: true })
    }
    for (const { e, phase } of sch[i]) {
      const o = operationOf(p, e.on)
      if (!o || !(phase === 'post' ? o.post : o.interrupt).length) continue
      const st = settle(p, raw)
      const r = applyPost(p, e, envOf(p, getter(st, undefined, t.instances)), (l) => st.get(l), phase)
      setAll(assigned, r.assigned); setAll(raw, r.assigned)
      ops.push({ o, args: resolveArgs(p, o, e.args, envOf(p, getter(st, undefined, t.instances))) })
      for (const k of r.failed) out.push({ step: i, op: o.id, msg: `${o.title || 'operation'}: ${phase === 'post' ? 'postcondition' : 'interrupt'} row ${k + 1} does not hold` })
      for (const [l, c] of r.choices) choices.set(l, c)
    }
    for (const [lane, v] of s.values) {
      const ch = choices.get(lane)
      if (ch && ch.every((x) => x !== '') && !ch.includes(v)) out.push({ step: i, op: ops[0]?.o.id ?? ('' as Id), msg: `${p.items[idOf(lane)]?.title || 'a variable'} is ${v}, but ${ops.find((x) => inFootprint(p, x.o, x.args, lane))?.o.title || 'the operation'} allows only ${ch.join(', ')}` })
      const o = ops.find((x) => !assigned.has(lane) && inFootprint(p, x.o, x.args, lane))
      if (o && raw.get(lane) !== undefined && raw.get(lane) !== v) out.push({ step: i, op: o.o.id, msg: `${p.items[idOf(lane)]?.title || 'a variable'} changes although ${o.o.title || 'the operation'} does not assign it` })
    }
    setAll(raw, s.values)
  })
  return out
}

/** Values set at step i that contradict the rules of a refined variable: [id, set value, computed value]. */
export function ruleConflicts(p: Project, t: Trace, i: number): [Lane, string, string][] {
  const st = traceState(p, t, i)
  return [...(t.steps[i]?.values ?? new Map<Lane, string>())].flatMap(([l, x]) => (st.get(l) !== undefined && st.get(l) !== x ? [[l, x, st.get(l)!] as [Lane, string, string]] : []))
}

/** Steps where a symbolic lane breaks its type's properties: a repeated value (unique), a decrease (monotonic) or a jump (sequential). */
export function symbolViolations(p: Project, t: Trace): { step: number; id: Id; property: 'unique' | 'monotonic' | 'sequential'; value: string; previous: string }[] {
  const out: ReturnType<typeof symbolViolations> = []
  for (const lane of t.lanes) {
    if (lane.kind !== 'var' || lane.at.length) continue
    const id = lane.id as Id, v = p.items[id]
    if (v?.kind !== 'variable' || v.type !== 'symbolic' || !(v.unique || v.monotonic || v.sequential)) continue
    const seen: string[] = []
    t.steps.forEach((_, i) => {
      const x = stateAt(t, i).get(lane)
      const prev = seen[seen.length - 1]
      if (x === undefined || x === prev) return
      if (prev !== undefined) {
        if (v.unique && seen.includes(x)) out.push({ step: i, id, property: 'unique', value: x, previous: prev })
        if (v.monotonic && compareSymbols(x, prev) < 0) out.push({ step: i, id, property: 'monotonic', value: x, previous: prev })
        if (v.sequential && x !== symbolAfter(prev)) out.push({ step: i, id, property: 'sequential', value: x, previous: prev })
      }
      seen.push(x)
    })
  }
  return out
}

/** Whether the UCA's context holds in a state: false if a condition fails, null if one is unknown. */
export function contextHolds(p: Project, u: Uca, state: State, clock?: Clock): boolean | null {
  const h = whenHolds(p, u.when, getter(state, clock))
  return h === undefined ? true : h
}

/** Domain laws (invariant assumptions) that a trace state breaks: the first step and law that fail. A law that is unknown in a state is not reported. */
export function lawIssues(p: Project, t: Trace): { step: number; law: Id<'assumption'> }[] {
  const laws = itemsOfKind(p, 'assumption').filter((a) => a.role === 'invariant' && a.when)
  const out: { step: number; law: Id<'assumption'> }[] = []
  if (!laws.length) return out
  for (let i = 0; i < t.steps.length; i++) {
    const g = getter(traceState(p, t, i), clockAt(p, t, i))
    for (const a of laws) if (whenHolds(p, a.when, g) === false) out.push({ step: i, law: a.id })
  }
  return out
}

const NEGATE: Record<ConditionOp, ConditionOp> = { '=': '≠', '≠': '=', in: 'not in', 'not in': 'in', '<': '≥', '≥': '<', '≤': '>', '>': '≤', between: 'not between', 'not between': 'between' }

/** A value that satisfies the condition (or, with `negate`, one that does not). */
export function pickValue(v: Variable, c: Comparison, negate = false): string {
  const op = negate ? NEGATE[c.op] : c.op
  const vals = valuesOf(v)
  if (vals) {
    if (op === '=') return c.state
    if (op === 'in') return c.set?.[0] ?? vals[0] ?? ''
    const not = op === '≠' ? [c.state] : c.set ?? []
    return vals.find((x) => !not.includes(x)) ?? ''
  }
  if (v.type === 'symbolic') {
    const s = c.state
    switch (op) {
      case '=': case '≤': case '≥': return s
      case '≠': case '>': return symbolAfter(s)
      case '<': return symbolBefore(s)
    }
    return ''
  }
  const d = stepOf(v)
  const clamp = (x: number) => String(+Math.min(v.max ?? Infinity, Math.max(v.min ?? -Infinity, x)).toFixed(6))
  const a = Number(c.state), b = Number(c.to)
  switch (op) {
    case '=': case '≤': case '≥': return clamp(a)
    case '≠': case '>': return clamp(a + d)
    case '<': return clamp(a - d)
    case 'between': return clamp((a + b) / 2)
    case 'not between': return v.min !== null && v.min < a ? clamp(v.min) : clamp(b + d)
  }
  return ''
}

/** A neutral starting value. */
const initialValue = (v: Variable): string => (valuesOf(v)?.[0] ?? (v.type === 'symbolic' ? 'x1' : String(v.min ?? 0)))

/** Index of the step where the trace's control action is sent / withheld (first event on it). */
function actionStep(t: Trace, ca: Id | null): number {
  return ca ? t.steps.findIndex((s) => s.events.some((e) => e.on === ca)) : -1
}

/** Does the trace witness the UCA: its context holds where the action is (not) sent, with the right kind of event? */
export function witness(p: Project, s: Scenario): { step: number; ok: boolean | null; why: string } | null {
  const u = s.scenarioType === 'uca' && s.uca ? p.items[s.uca] : null
  if (u?.kind !== 'uca' || !s.trace.steps.length) return null
  const step = actionStep(s.trace, u.ca)
  if (step < 0) return { step, ok: false, why: 'no step shows the control action (sent or not sent)' }
  const ev = s.trace.steps[step].events.find((e) => e.on === u.ca)!
  if ((u.guide === 'not-provided') !== (ev.what === 'absent')) return { step, ok: false, why: u.guide === 'not-provided' ? 'the UCA is about not providing the action, but the trace sends it' : 'the UCA is about providing the action, but the trace does not send it' }
  const ctx = contextHolds(p, u, traceState(p, s.trace, step), clockAt(p, s.trace, step))
  return { step, ok: ctx, why: ctx === false ? 'the UCA context does not hold at that step' : ctx === null ? 'some context conditions have no value at that step' : 'the UCA context holds when the action is ' + (ev.what === 'absent' ? 'withheld' : 'sent') }
}

export interface Mismatch { lane: Lane; world: Id; value: string; actual: string }

/** Signals and beliefs whose value differs from the world variable they are about, at step i. */
export function mismatches(p: Project, t: Trace, i: number): Mismatch[] {
  const st = traceState(p, t, i)
  const out: Mismatch[] = []
  for (const [lane, value] of st) {
    if (lane.kind !== 'var') continue
    const v = p.items[lane.id]
    if (v?.kind !== 'variable' || v.layer === 'domain' || v.layer === 'internal') continue
    const w = worldOf(p, v)
    // a per-instance signal or belief is compared with the same instance of the world variable (or the lane for all instances)
    const actual = w ? st.get(lane.like(w.id)) ?? (lane.at.length ? st.get(Lane.variable(w.id)) : undefined) : undefined
    if (!w || w.type !== v.type || actual === undefined) continue
    if (value !== actual) out.push({ lane, world: w.id, value, actual })
  }
  return out
}

/** The instance each quantifier name of the UCA's context ranges over in a state where the context holds (first witness), so lanes are found by binding, not by the trace reusing the context's names. Null when no combination makes it hold. */
export function bindings(p: Project, e: Expr | null, state: State, clock?: Clock): Record<string, string> | null {
  if (!e) return {}
  e = unfold(p, e)
  const names: { name: string; entity: Id<'entity'> }[] = []
  walk(e, (x) => { if (x.k === 'quant' && !names.some((n) => n.name === x.name)) names.push({ name: x.name, entity: x.entity }) })
  const get = getter(state, clock)
  const env = envOf(p, get)
  const go = (i: number, pins: Record<string, string>, ok: (h: boolean | null) => boolean, left: { n: number }): Record<string, string> | null => {
    if (i === names.length) return --left.n >= 0 && ok(holdsExpr({ p, pins }, e, env)) ? pins : null
    for (const x of universe(p, get, names[i].entity).concat('').slice(0, 20)) { const r = go(i + 1, { ...pins, [names[i].name]: x }, ok, left); if (r) return r }
    return null
  }
  // a combination that makes the context hold, else one that does not contradict it (unknown values)
  return go(0, {}, (h) => h === true, { n: 500 }) ?? go(0, {}, (h) => h !== false, { n: 500 })
}

/** Causal factor the trace points at, from comparing world, signals and beliefs of the controller at the action step. */
export function diagnose(p: Project, s: Scenario): { cause: Cause; why: string } | null {
  const u = ucaItem(p, s)
  const ca = u ? p.items[u.ca] : null
  if (!u || ca?.kind !== 'ca') return null
  const step = actionStep(s.trace, ca.id)
  if (step < 0) return null
  const st = traceState(p, s.trace, step)
  const fbs = feedbackInto(p, ca.from)
  const bind = bindings(p, u.when, st, clockAt(p, s.trace, step)) ?? {}
  let anyBelief = false
  for (const a of requiredAtoms(u.when, {}, p)) {
    const c = a.lit
    if (c?.kind !== 'value' && c?.kind !== 'var') continue
    const w = p.items[c.id]
    if (w?.kind !== 'variable' || w.layer !== 'domain') continue
    // per-instance lanes of a named instance ("<variable>@t1"), else the lanes for all instances
    const il = laneOfVar({ id: c.id as Id<'variable'>, at: (c.at ?? []).map((n) => (n && bind[a.binders[n]?.of ?? n]) || n) })
    const rd = (id: Id) => st.get(il.like(id)) ?? st.get(Lane.variable(id))
    if (rd(w.id) === undefined) continue
    // Signals about the variable or one of its parts, each compared with the world variable it is about.
    const about = [w.id, ...partsOf(p, w.id)]
    const sigs = fbs.flatMap((f) => signalsOf(p, f.id)).filter((x) => about.includes(aboutOf(x) ?? '') && rd(x.id) !== undefined)
    const bel = beliefsAbout(p, ca.from, w.id).filter((b) => rd(b.id) !== undefined)
    const bad = sigs.find((x) => rd(aboutOf(x)!) !== undefined && rd(x.id) !== rd(aboutOf(x)!))
    if (bad) return { cause: 'feedback', why: `the signal about ${variableName(p, p.items[aboutOf(bad)!] as Variable)} differs from the world` }
    for (const b of bel) {
      anyBelief = true
      if (rd(b.id) === rd(w.id)) continue
      if (sigs.length) return { cause: 'process-model', why: `${b.title} is not updated from a correct signal` }
      return { cause: 'feedback', why: `no signal tells the controller about ${variableName(p, w)}` }
    }
  }
  return anyBelief ? { cause: 'control-algorithm', why: 'the controller believes the actual state and still acts unsafely' } : null
}

const step = (t: string, note: string, values: State = new Map(), events: TraceStep['events'] = []): TraceStep => ({ t, note, values, events })

/** Draft a trace that exhibits the scenario: from the UCA's context and the chosen causal factor (type 'uca'), or from the control action and what goes wrong with it (type 'ca'). */
export function draftTrace(p: Project, s: Scenario): Trace {
  if (s.scenarioType === 'uca') {
    const u = ucaItem(p, s)
    const ca = u ? p.items[u.ca] : null
    if (!u || ca?.kind !== 'ca') return { lanes: [], steps: [] }
    const ctrl = ca.from
    const fbs = feedbackInto(p, ctrl)
    const lanes: Lane[] = []
    const [init, ctx, act] = [step('t0', 'Initially the context does not hold.'), step('t1', ''), step('t2', '')]
    const lost = new Set<Id>(), sent = new Set<Id>()
    // Only the first condition is false initially; it becoming true makes the context hold.
    for (const [k, a] of requiredAtoms(u.when, {}, p).entries()) {
      const c = a.lit
      if (!c || c.kind === 'event') continue
      if (c.kind === 'text') {
        const key = Lane.text(c.text), after = String(!c.neg)
        lanes.push(key)
        init.values.set(key, k ? after : String(c.neg))
        ctx.values.set(key, after)
        continue
      }
      const w = p.items[c.id]
      if (w?.kind !== 'variable') continue
      const o = c.kind === 'var' ? p.items[c.other] : null
      let cc: Comparison = c.kind === 'value' ? c.c : { op: c.op, state: '' }
      if (c.kind === 'var' && o?.kind === 'variable') {
        const ol = laneOfVar({ id: c.other, at: c.otherAt }), ref = init.values.get(ol) ?? initialValue(o)
        lanes.push(ol)
        init.values.set(ol, ref); ctx.values.set(ol, ref)
        cc = { op: c.op, state: ref }
      }
      // "no instance" holds when the value fails the condition; a named instance gets a lane of its own
      const none = underNone(a)
      const after = pickValue(w, cc, none), before = k ? after : pickValue(w, cc, !none)
      const lane = laneOfVar(c)
      lanes.push(lane)
      init.values.set(lane, before)
      ctx.values.set(lane, after)
      if (w.layer !== 'domain') continue
      // signals and beliefs about a named instance get that instance's lane too
      for (const f of fbs) for (const sig of signalsOf(p, f.id).filter((x) => aboutOf(x) === w.id)) {
        lanes.push(lane.like(sig.id))
        init.values.set(lane.like(sig.id), before)
        // the feedback named as the element is the one that fails; others still report
        const named = fbs.some((g) => g.id === s.element && signalsOf(p, g.id).some((x) => aboutOf(x) === w.id))
        const fails = s.cause === 'feedback' && (!named || s.element === f.id)
        if (fails) lost.add(f.id)
        else { ctx.values.set(lane.like(sig.id), after); sent.add(f.id) }
      }
      for (const b of beliefsAbout(p, ctrl, w.id)) {
        lanes.push(lane.like(b.id))
        init.values.set(lane.like(b.id), before)
        if (s.cause !== 'feedback' && s.cause !== 'process-model') ctx.values.set(lane.like(b.id), after)
      }
    }
    // timing conditions: numeric times, the action sent late enough; an event condition's event occurs as the context starts
    const timed = requiredAtoms(u.when, {}, p).filter((a) => a.time)
    if (timed.length) {
      const gap = Math.max(1, ...timed.filter((a) => a.time!.op === '≥').map((a) => Math.ceil(boundSeconds(a.time!))))
      init.t = '0'; ctx.t = '1'; act.t = String(1 + gap)
      for (const a of timed) if (a.lit?.kind === 'event' && p.items[a.lit.event]) sent.add(a.lit.event)
    }
    ctx.events = [...[...sent].map((on) => ({ on, what: 'occurs' as const })), ...[...lost].map((on) => ({ on, what: 'lost' as const }))]
    ctx.note = s.cause === 'feedback' ? 'The world changes into the UCA context, but the feedback or information does not report it.'
      : s.cause === 'process-model' ? 'The world changes and the feedback reports it, but the process model is not updated.'
      : 'The world changes into the UCA context; the controller observes it.'
    act.events = [{ on: ca.id, what: u.guide === 'not-provided' ? 'absent' : 'occurs' }]
    act.note = `${mention(ca.from)} ${u.guide === 'not-provided' ? 'does not send' : 'sends'} ${mention(ca.id)}: ${mention(u.id)}.`
    return syncInstances(p, { lanes: [...new Set(lanes)], steps: [init, ctx, act] })
  }
  const ca = s.ca ? p.items[s.ca] : null
  if (ca?.kind !== 'ca') return { lanes: [], steps: [] }
  const lanes: Lane[] = []
  const [init, send, result] = [step('t0', 'Initial state.'), step('t1', `${mention(ca.from)} sends ${mention(ca.id)}.`), step('t2', '')]
  const delivered = s.cause !== 'delivery'
  send.events = [{ on: ca.id, what: delivered ? 'occurs' : 'lost' }]
  for (const id of ca.affects) {
    const w = p.items[id]
    if (w?.kind !== 'variable') continue
    const vals = valuesOf(w)
    // The intended value is the state named like the action ("Open door" → "fully open"); start from one that is not.
    const words = new Set(ca.title.toLowerCase().split(/\W+/).filter(Boolean))
    const score = (x: string) => x.toLowerCase().split(/\W+/).filter((y) => words.has(y)).length
    const ranked = vals && [...vals].sort((x, y) => score(y) - score(x))
    const intended = ranked ? ranked[0] ?? '' : w.type === 'symbolic' ? symbolAfter(initialValue(w)) : String(Number(initialValue(w)) + stepOf(w) * 10)
    const a = ranked ? (ranked.find((x) => !score(x) && x !== intended) ?? ranked.find((x) => x !== intended) ?? intended) : initialValue(w)
    lanes.push(Lane.variable(w.id))
    init.values.set(Lane.variable(w.id), a)
    const wrong = s.cause === 'controlled-process' || s.cause === 'environment'
    result.values.set(Lane.variable(w.id), wrong && vals ? vals.find((x) => x !== a && x !== intended) ?? a : a)
    // an ideal action that realizes an operation would change the world when sent; the scenario says it does not
    if (!wrong) send.values.set(Lane.variable(w.id), a)
    for (const b of beliefsAbout(p, ca.from, w.id)) {
      lanes.push(Lane.variable(b.id))
      init.values.set(Lane.variable(b.id), a)
      result.values.set(Lane.variable(b.id), intended)
    }
  }
  result.note = s.cause === 'delivery' ? 'The action is lost on the way; the process does not change, yet the controller assumes it did.'
    : s.cause === 'controlled-process' || s.cause === 'environment' ? 'A disturbance makes the process respond differently than intended.'
    : 'The action arrives but is not carried out; the process does not change, yet the controller assumes it did.'
  const op = ca.actuation === 'explicit' ? operationOfCa(p, ca.id) : null
  if (op && delivered) {
    // Explicit actuation: the command arrives; whether the actuator answers with the operation is what the scenario varies.
    if (s.cause === 'controlled-process' || s.cause === 'environment') result.events = [{ on: op.id, what: 'occurs' }]
    else { result.events = [{ on: op.id, what: 'absent' }]; result.note = `The command arrives but the actuator does not answer it with ${mention(op.id)}; the process does not change, yet the controller assumes it did.` }
  }
  return syncInstances(p, { lanes, steps: [init, send, result] })
}

/** Changes in a trace that no operation explains: a world variable (not computed) takes a new value at a step where no occurring operation's postcondition covers its instance. Only for projects with operations that have postconditions and traces in which an operation occurs; otherwise nothing is checked. */
/** Entities that a `none`/`all` in the conditions a trace evaluates (the UCA's context, preconditions of operations that occur) ranges over, although the trace names no instance of them at any step: the quantifier is vacuous. */
export function emptyUniverses(p: Project, t: Trace, conds: (Expr | null)[]): Id<'entity'>[] {
  const ents = new Set<Id<'entity'>>()
  for (const c of conds) if (c) walk(c, (x) => { if (x.k === 'quant' && x.q !== 'some' && p.items[x.entity]?.kind === 'entity') ents.add(x.entity) })
  if (!ents.size || !t.steps.length) return []
  const gets = t.steps.map((_, i) => getter(traceState(p, t, i), undefined, t.instances))
  return [...ents].filter((en) => gets.every((g) => !universe(p, g, en).length))
}

/** Where a trace breaks the actuator's assumption "command, then effect": a command of a control action with explicit actuation that no occurrence of its operation answers (`none`: not by the end of the trace, or within the control action's `latency`), one that answers too late (`late`), or an occurrence nobody commanded (`uncommanded`, unless the operation is spontaneous). Effects are matched to commands in order; a command that is the last thing in the trace is not judged. */
export function actuationIssues(p: Project, t: Trace): { step: number; ca: Id | null; op: Id; kind: 'none' | 'late' | 'uncommanded' }[] {
  const out: ReturnType<typeof actuationIssues> = []
  const times = t.steps.map((s) => parseTime(s.t))
  const timed = times.length > 0 && times.every((x) => x !== null)
  const cas = itemsOfKind(p, 'ca').filter((c) => c.actuation === 'explicit' && operationOfCa(p, c.id))
  for (const o of new Set(cas.map((c) => operationOfCa(p, c.id)!))) {
    const mine = cas.filter((c) => c.operation === o.id)
    const pend: { step: number; ca: Id; due: number | null }[] = []
    t.steps.forEach((s, i) => {
      for (const e of s.events) {
        const c = e.what === 'occurs' && mine.find((x) => x.id === e.on)
        if (c) { const l = timed ? parseTime(c.latency) : null; pend.push({ step: i, ca: c.id, due: l ? times[i]! + l : null }) }
      }
      for (const e of s.events) {
        if (e.on === o.id && e.what === 'absent') { pend.shift(); continue }
        if (!isOccurrence(p, e, o.id)) continue
        const c = pend.shift()
        if (!c) { if (!o.spontaneous) out.push({ step: i, ca: null, op: o.id, kind: 'uncommanded' }) }
        else if (c.due !== null && times[i]! > c.due) out.push({ step: c.step, ca: c.ca, op: o.id, kind: 'late' })
      }
    })
    const end = t.steps.length - 1
    for (const c of pend) if (c.due !== null ? times[end]! > c.due : c.step < end) out.push({ step: c.step, ca: c.ca, op: o.id, kind: 'none' })
  }
  return out.sort((a, b) => a.step - b.step)
}

export function unexplained(p: Project, t: Trace): { step: number; lane: Lane }[] {
  const out: { step: number; lane: Lane }[] = []
  if (!itemsOfKind(p, 'operation').some((o) => o.post.length)) return out
  if (!t.steps.some((s) => s.events.some((e) => e.what === 'occurs' && operationOf(p, e.on)))) return out
  const raw: State = new Map()
  const sch = schedule(p, t)
  const active: { e: TraceEvent; o: NonNullable<ReturnType<typeof operationOf>>; args: Record<string, string> }[] = []
  t.steps.forEach((s, i) => {
    const ops: { o: NonNullable<ReturnType<typeof operationOf>>; args: Record<string, string> }[] = []
    const done = new Set<Lane>()
    for (const { e, phase } of sch[i]) {
      const o = operationOf(p, e.on)
      if (!o) continue
      const st = settle(p, raw), env = envOf(p, getter(st, undefined, t.instances))
      const asg = applyPost(p, e, env, (l) => st.get(l), phase).assigned
      setAll(raw, asg); asg.forEach((_, l) => done.add(l))
      ops.push({ o, args: resolveArgs(p, o, e.args, env) })
      const k = active.findIndex((x) => x.e === e)
      if (k >= 0) active.splice(k, 1)
    }
    for (const e of s.events) {
      const o = e.what === 'occurs' ? operationOf(p, e.on) : null
      if (o?.duration && !sch[i].some((y) => y.e === e)) active.push({ e, o, args: resolveArgs(p, o, e.args, envOf(p, getter(settle(p, raw), undefined, t.instances))) })
    }
    ops.push(...active.filter((x) => !ops.some((y) => y.o === x.o)))
    for (const [lane, v] of s.values) {
      const w = p.items[idOf(lane)]
      if (w?.kind !== 'variable' || w.layer !== 'domain' || computedOf(w) || rulesOf(w).length) continue
      if (raw.get(lane) !== undefined && raw.get(lane) !== v && !done.has(lane) && !ops.some((x) => x.o.post.length && inFootprint(p, x.o, x.args, lane))) out.push({ step: i, lane })
    }
    setAll(raw, s.values)
  })
  return out
}

