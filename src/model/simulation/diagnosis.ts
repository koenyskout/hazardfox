import type { Project } from '../project/item'
import type { Cause, Scenario } from '../stpa/scenario'
import type { Uca } from '../stpa/uca'
import { Lane, type State } from '../trace/lane'
import { Clock, clockAt, envOf, getter, traceState, universe, whenHolds } from './traceState'
import type { Trace } from '../trace/types'
import { beliefsAbout, feedbackInto, signalsOf } from '../stpa/processModel'
import { worldOf } from '../domain/relations'
import type { Id } from '../base/ids'
import type { Expr } from '../expr/ast'
import { unfold } from '../lang/unfold'
import { walk } from '../expr/walk'
import { holds as holdsExpr } from '../lang/eval'
import { ucaItem } from '../stpa/hazards'
import { argsHold } from '../stpa/actionParams'
import { laneOfVar, requiredAtoms } from '../lang/literals'
import { partsOf } from '../domain/refinement'
import { aboutOf, type Variable } from '../domain/variable'
import { variableName } from '../domain/names'



/** Whether the UCA's context holds in a state: false if a condition fails, null if one is unknown. */
export function contextHolds(p: Project, u: Uca, state: State, clock?: Clock): boolean | null {
  const h = whenHolds(p, u.when, getter(state, clock))
  return h === undefined ? true : h
}

/** Does the trace witness the UCA: its context holds where the action is (not) sent, with the right kind of event? */
export function witness(p: Project, s: Scenario): { step: number; ok: boolean | null; why: string } | null {
  const u = s.scenarioType === 'uca' && s.uca ? p.items[s.uca] : null
  if (u?.kind !== 'uca' || !s.trace.steps.length) return null
  const step = actionStep(s.trace, u.ca)
  if (step < 0) return { step, ok: false, why: 'no step shows the control action (sent or not sent)' }
  const ev = s.trace.steps[step].events.find((e) => e.on === u.ca)!
  if ((u.guide === 'not-provided') !== (ev.what === 'absent')) return { step, ok: false, why: u.guide === 'not-provided' ? 'the UCA is about not providing the action, but the trace sends it' : 'the UCA is about providing the action, but the trace does not send it' }
  const world = contextHolds(p, u, traceState(p, s.trace, step), clockAt(p, s.trace, step))
  const args = ev.what === 'absent' ? true : argsHold(p, u, ev.args)
  const ctx = world === false || args === false ? false : world === null || args === null ? null : true
  const failed = world === false ? 'the UCA context does not hold at that step' : 'the values given for the control action\'s parameters do not satisfy the UCA\'s condition on them'
  const missing = world === null ? 'some context conditions have no value at that step' : 'a parameter the UCA\'s condition mentions has no value in the event'
  return { step, ok: ctx, why: ctx === false ? failed : ctx === null ? missing : 'the UCA context holds when the action is ' + (ev.what === 'absent' ? 'withheld' : 'sent') }
}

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

interface Mismatch { lane: Lane; world: Id; value: string; actual: string }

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

/** Index of the step where the trace's control action is sent / withheld (first event on it). */
function actionStep(t: Trace, ca: Id | null): number {
  return ca ? t.steps.findIndex((s) => s.events.some((e) => e.on === ca)) : -1
}


