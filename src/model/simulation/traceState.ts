import { beliefsAbout } from '../stpa/processModel'
import { manyEndsOf, sameInstance, worldOf } from '../domain/relations'
import { type Env, evalExpr, holds as holdsExpr } from '../lang/eval'
import type { Expr } from '../expr/ast'
import { textLanes } from '../lang/literals'
import { applyPost, rawOf } from '../operation/postcondition'
import { isOccurrence, operationOf } from '../operation/operations'
import { itemsOfKind } from '../project/tree'
import { parseTime } from '../expr/time'
import { Lane, setAll, type State, type VarLane } from '../trace/lane'
import { computedOf, otherwiseOf, rulesOf, type Variable } from '../domain/variable'
import type { Project } from '../project/item'
import type { Trace, TraceEvent } from '../trace/types'
import type { Id } from '../base/ids'



/** Value of a variable at step i (set there or carried forward), and whether it was set at that step. */
export function valueAt(t: Trace, i: number, id: Lane): { value: string | undefined; set: boolean } {
  for (let k = Math.min(i, t.steps.length - 1); k >= 0; k--) if (t.steps[k].values.has(id)) return { value: t.steps[k].values.get(id), set: k === i }
  return { value: undefined, set: false }
}

/** All variable values at step i. */
export function stateAt(t: Trace, i: number): State {
  const out: State = new Map()
  for (const s of t.steps.slice(0, i + 1)) setAll(out, s.values)
  return out
}

/** Reads trace values; `lanes` lists the lanes with a value (variable lanes "<variable>@t1" per instance). */
/** Timing at one trace step: seconds since an event last occurred (null when step times are not numeric or it never did), the step before and the step time. */
export interface Clock { since(on: Id): number | null; /** value at the previous step */ prev(id: Id): string | undefined; back(): Getter | null; now: number | null; /** instances the trace declares per entity */ declared?: Record<string, string[]> }
type Getter = ((lane: Lane) => string | undefined) & { lanes?: () => Lane[]; clock?: Clock; declared?: Record<string, string[]> }

/** The clock at step i: needs numeric step times ("5", "200 ms"; `parseTime`) from step 0 to i. */
export const clockAt = (p: Project, t: Trace, i: number): Clock => replay(p, t).clock(i)
function makeClock(p: Project, t: Trace, i: number, state: (k: number) => State): Clock {
  const times = t.steps.slice(0, i + 1).map((s) => parseTime(s.t))
  const ok = times.length > 0 && times.every((x) => x !== null)
  const st = state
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
export function universe(p: Project, get: Getter, entity: Id): string[] {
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
export function schedule(p: Project, t: Trace): { e: TraceEvent; phase: 'post' | 'interrupt' }[][] {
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
/** A trace played through once: the state after every step and the clock at it, computed on first use. Replays of frozen (edited through the store, so never changed afterwards) traces and projects are kept; a plain object might still be changed, so it gets a fresh one. */
export interface Replay {
  /** All variable values after step i, computed values filled in (what the trace says plus what the occurring operations do). */
  state(i: number): State
  clock(i: number): Clock
  /** The values of step i as a condition sees them, with the clock. */
  view(i: number): Getter
}

const REPLAYS = new WeakMap<Trace, WeakMap<Project, Replay>>()
export function replay(p: Project, t: Trace): Replay {
  if (!Object.isFrozen(t) || !Object.isFrozen(p)) return makeReplay(p, t)
  let byProject = REPLAYS.get(t)
  if (!byProject) REPLAYS.set(t, (byProject = new WeakMap()))
  let r = byProject.get(p)
  if (!r) byProject.set(p, (r = makeReplay(p, t)))
  return r
}

function makeReplay(p: Project, t: Trace): Replay {
  const sch = schedule(p, t)
  const raw: State = new Map()
  const done: State[] = []
  const clocks: Clock[] = []
  const state = (i: number): State => {
    const last = Math.min(i, t.steps.length - 1)
    for (let k = done.length; k <= last; k++) {
      for (const { e, phase } of sch[k]) { const st = settle(p, raw); setAll(raw, applyPost(p, e, envOf(p, getter(st, undefined, t.instances)), (l) => st.get(l), phase).assigned) }
      setAll(raw, t.steps[k].values)
      done.push(settle(p, raw))
    }
    return last < 0 ? settle(p, new Map()) : done[last]
  }
  const clock = (i: number) => (clocks[i] ??= makeClock(p, t, i, state))
  return { state, clock, view: (i) => getter(state(i), clock(i)) }
}

/** The state after step i. */
export const traceState = (p: Project, t: Trace, i: number): State => replay(p, t).state(i)


