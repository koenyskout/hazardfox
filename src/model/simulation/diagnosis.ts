import type { Project } from '../project/item'
import type { Cause, Scenario } from '../stpa/scenario'
import type { Uca } from '../stpa/uca'
import { Lane, type State } from '../trace/lane'
import { whenHolds } from './env'
import type { Env } from '../lang/eval'
import { replay, type Replay } from './replay'
import { applying } from '../trace/applying'
import type { Trace } from '../trace/types'
import { beliefsAbout, feedbackInto, signalsOf } from '../stpa/processModel'
import type { Id, ItemOf } from '../base/ids'
import type { EventId } from '../expr/ast'
import type { Expr } from '../expr/ast'
import { unfold } from '../lang/unfold'
import { walk } from '../expr/walk'
import { holds as holdsExpr, kleeneAnd } from '../lang/eval'
import { ucaItem } from '../stpa/hazards'
import { argsHold } from '../stpa/actionParams'
import { laneOfVar, requiredAtoms } from '../lang/literals'
import { partsOf } from '../domain/refinement'
import { aboutOf, type Variable } from '../domain/variable'
import { variableName } from '../domain/names'



/** Whether the UCA's context holds in an environment (one step of a replay, or `stateEnv` of a bare state): false if a condition fails, null if one is unknown. */
export function contextHolds(p: Project, u: Uca, env: Env): boolean | null {
  const h = whenHolds(p, u.when, env)
  return h === undefined ? true : h
}

/** Does the trace witness the UCA: its context holds where the action is (not) sent, with the right kind of event? For "stopped too soon / applied too long" (a continuous action): where it is stopped or being applied. */
export function witness(p: Project, s: Scenario): { step: number; ok: boolean | null; why: string } | null {
  const u = s.scenarioType === 'uca' && s.uca ? p.items[s.uca] : null
  if (u?.kind !== 'uca' || !s.trace.steps.length) return null
  const r = replay(p, s.trace)
  const long = u.guide === 'stopped-too-soon'
  const step = ucaStep(p, u, s.trace, r)
  if (step < 0) return { step, ok: false, why: long ? 'no step shows the control action being applied or stopped' : 'no step shows the control action (sent or not sent)' }
  const ev = s.trace.steps[step].events.find((e) => e.on === u.ca)
  if (!long && (u.guide === 'not-provided') !== (ev!.what === 'absent')) return { step, ok: false, why: u.guide === 'not-provided' ? 'the UCA is about not providing the action, but the trace sends it' : 'the UCA is about providing the action, but the trace does not send it' }
  const world = contextHolds(p, u, r.step(step).env)
  const args = !ev || ev.what === 'absent' || ev.what === 'stopped' ? true : argsHold(p, u, ev.args)
  const ctx = kleeneAnd([world, args])
  const failed = world === false ? 'the UCA context does not hold at that step' : 'the values given for the control action\'s parameters do not satisfy the UCA\'s condition on them'
  const missing = world === null ? 'some context conditions have no value at that step' : 'a parameter the UCA\'s condition mentions has no value in the event'
  const what = ev?.what === 'absent' ? 'withheld' : ev?.what === 'stopped' ? 'stopped' : long && ev?.what !== 'occurs' ? 'being applied' : 'sent'
  return { step, ok: ctx, why: ctx === false ? failed : ctx === null ? missing : 'the UCA context holds when the action is ' + what }
}

/** The step a UCA's witness and diagnosis look at: where the action is (not) sent; for "stopped too soon / applied too long", where it is stopped or being applied (the first such step at which the context holds, else the first where it is undecided, else the first). */
function ucaStep(p: Project, u: Uca, t: Trace, r: Replay): number {
  if (u.guide !== 'stopped-too-soon') return actionStep(t, u.ca)
  if (!u.ca) return -1
  const on = applying(t, u.ca as EventId)
  const cand = t.steps.flatMap((s, i) => (on[i] || s.events.some((e) => e.on === u.ca && e.what === 'stopped') ? [i] : []))
  const h = cand.map((i) => contextHolds(p, u, r.step(i).env))
  return cand.length ? cand[Math.max(0, h.indexOf(true) >= 0 ? h.indexOf(true) : h.indexOf(null))] : -1
}

/** The instance each quantifier name of the UCA's context ranges over in a state where the context holds (first witness), so lanes are found by binding, not by the trace reusing the context's names. Null when no combination makes it hold. */
export function bindings(p: Project, e: Expr | null, env: Env): Record<string, string> | null {
  if (!e) return {}
  e = unfold(p, e)
  const names: { name: string; entity: Id<'entity'> }[] = []
  walk(e, (x) => { if (x.k === 'quant' && !names.some((n) => n.name === x.name)) names.push({ name: x.name, entity: x.entity }) })
  const go = (i: number, pins: Record<string, string>, ok: (h: boolean | null) => boolean, left: { n: number }): Record<string, string> | null => {
    if (i === names.length) return --left.n >= 0 && ok(holdsExpr({ p, pins }, e, env)) ? pins : null
    for (const x of env.instances(names[i].entity).concat('').slice(0, 20)) { const r = go(i + 1, { ...pins, [names[i].name]: x }, ok, left); if (r) return r }
    return null
  }
  // a combination that makes the context hold, else one that does not contradict it (unknown values)
  return go(0, {}, (h) => h === true, { n: 500 }) ?? go(0, {}, (h) => h !== false, { n: 500 })
}

type Atom = ReturnType<typeof requiredAtoms>[number]
type Found = { cause: Cause; why: string }

/** What the state at the action step shows about one condition of the UCA: a cause (a signal differs from the world, or the belief differs from it) or, when the controller's beliefs agree with the world, that it holds one (`believed`). */
function explainAtom(p: Project, ca: ItemOf<'ca'>, st: State, bind: Record<string, string>, a: Atom): { found?: Found; believed?: boolean } {
  const c = a.lit
  if (c?.kind !== 'value' && c?.kind !== 'var') return {}
  const w = p.items[c.id]
  if (w?.kind !== 'variable' || w.layer !== 'domain') return {}
  // per-instance lanes of a named instance ("<variable>@t1"), else the lanes for all instances
  const il = laneOfVar({ id: c.id, at: (c.at ?? []).map((n) => (n && bind[a.binders[n]?.of ?? n]) || n) })
  const rd = (id: Id) => st.get(il.like(id)) ?? st.get(Lane.variable(id))
  if (rd(w.id) === undefined) return {}
  // Signals about the variable or one of its parts, each compared with the world variable it is about.
  const about = [w.id, ...partsOf(p, w.id)]
  const sigs = feedbackInto(p, ca.from).flatMap((f) => signalsOf(p, f.id)).filter((x) => about.includes(aboutOf(x) ?? '') && rd(x.id) !== undefined)
  const bad = sigs.find((x) => rd(aboutOf(x)!) !== undefined && rd(x.id) !== rd(aboutOf(x)!))
  if (bad) return { found: { cause: 'feedback', why: `the signal about ${variableName(p, p.items[aboutOf(bad)!] as Variable)} differs from the world` } }
  const beliefs = beliefsAbout(p, ca.from, w.id).filter((b) => rd(b.id) !== undefined)
  const wrong = beliefs.find((b) => rd(b.id) !== rd(w.id))
  if (wrong) return { believed: true, found: sigs.length ? { cause: 'process-model', why: `${wrong.title} is not updated from a correct signal` } : { cause: 'feedback', why: `no signal tells the controller about ${variableName(p, w)}` } }
  return { believed: beliefs.length > 0 }
}

/** Causal factor the trace points at, from comparing world, signals and beliefs of the controller at the action step. */
export function diagnose(p: Project, s: Scenario): Found | null {
  const u = ucaItem(p, s)
  const ca = u ? p.items[u.ca] : null
  if (!u || ca?.kind !== 'ca') return null
  const r = replay(p, s.trace)
  const step = ucaStep(p, u, s.trace, r)
  if (step < 0) return null
  const bind = bindings(p, u.when, r.step(step).env) ?? {}
  let anyBelief = false
  for (const a of requiredAtoms(u.when, {}, p)) {
    const { found, believed } = explainAtom(p, ca, r.state(step), bind, a)
    if (found) return found
    anyBelief ||= !!believed
  }
  return anyBelief ? { cause: 'control-algorithm', why: 'the controller believes the actual state and still acts unsafely' } : null
}

/** Index of the step where the trace's control action is sent / withheld (first event on it). */
function actionStep(t: Trace, ca: Id | null): number {
  return ca ? t.steps.findIndex((s) => s.events.some((e) => e.on === ca)) : -1
}


