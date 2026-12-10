import type { Project } from '../project/item'
import type { Scenario } from '../stpa/scenario'
import type { Trace, TraceStep } from '../trace/types'
import { ucaItem } from '../stpa/hazards'
import { beliefsAbout, feedbackInto, signalsOf } from '../stpa/processModel'
import { Lane, type State, type VarLane } from '../trace/lane'
import type { Id, ItemOf } from '../base/ids'
import type { Uca } from '../stpa/uca'
import { laneOfVar, requiredAtoms, underNone } from '../lang/literals'
import { aboutOf, type Variable } from '../domain/variable'
import { stepOf, valuesOf } from '../types/typeSpec'
import { type LitCmp, type LitOp } from '../lang/litCmp'
import { symbolAfter, symbolBefore } from '../types/symbolic'
import { boundSeconds } from '../expr/time'
import { mention } from '../base/mention'
import { syncInstances } from './lanes'
import { operationOfCa } from '../operation/operations'



/** Draft a trace that exhibits the scenario: from the UCA's context and the chosen causal factor (type 'uca'), or from the control action and what goes wrong with it (type 'ca'). */
export const draftTrace = (p: Project, s: Scenario): Trace => (s.scenarioType === 'uca' ? draftUcaTrace(p, s) : draftCaTrace(p, s))

const EMPTY: Trace = { lanes: [], steps: [] }

/** The three steps of a UCA trace in the making: initially the context does not hold, then it does, then the action is (not) sent. */
class UcaDraft {
  readonly lanes: Lane[] = []
  readonly init = step('t0', 'Initially the context does not hold.')
  readonly ctx = step('t1', '')
  readonly act = step('t2', '')
  /** feedback that fails to report / reports as the context starts */
  readonly lost = new Set<Id>()
  readonly sent = new Set<Id>()
  /** A lane with its value before the context starts and once it holds (none: stays as it was). */
  put(lane: Lane, before: string, after: string | undefined = before): void {
    this.lanes.push(lane)
    this.init.values.set(lane, before)
    if (after !== undefined) this.ctx.values.set(lane, after)
  }
}

type Atom = ReturnType<typeof requiredAtoms>[number]

/** The lanes for one condition of the context: `k` = 0 is the one that is false initially, becoming true makes the context hold. */
function draftAtom(p: Project, s: Scenario, ca: ItemOf<'ca'>, d: UcaDraft, k: number, a: Atom): void {
  const c = a.lit
  if (!c || c.kind === 'event') return
  if (c.kind === 'text') {
    const after = String(!c.neg)
    d.put(Lane.text(c.text), k ? after : String(c.neg), after)
    return
  }
  const w = p.items[c.id]
  if (w?.kind !== 'variable') return
  const o = c.kind === 'var' ? p.items[c.other] : null
  let cc: LitCmp = c.kind === 'value' ? c.c : { op: c.op, state: '' }
  if (c.kind === 'var' && o?.kind === 'variable') {
    const ol = laneOfVar({ id: c.other, at: c.otherAt }), ref = d.init.values.get(ol) ?? initialValue(o)
    d.put(ol, ref)
    cc = { op: c.op, state: ref }
  }
  // "no instance" holds when the value fails the condition; a named instance gets a lane of its own
  const none = underNone(a)
  const after = pickValue(w, cc, none), before = k ? after : pickValue(w, cc, !none)
  const lane = laneOfVar(c)
  d.put(lane, before, after)
  if (w.layer === 'domain') draftReporting(p, s, ca, d, w, lane, before, after)
}

/** The signals and beliefs about a (named instance of a) world variable get that instance's lane too: what the controller learns depends on the causal factor. */
function draftReporting(p: Project, s: Scenario, ca: ItemOf<'ca'>, d: UcaDraft, w: Variable, lane: VarLane, before: string, after: string): void {
  const fbs = feedbackInto(p, ca.from)
  const reports = (id: Id) => signalsOf(p, id).some((x) => aboutOf(x) === w.id)
  // the feedback named as the element is the one that fails; others still report
  const named = fbs.some((g) => g.id === s.element && reports(g.id))
  for (const f of fbs) for (const sig of signalsOf(p, f.id).filter((x) => aboutOf(x) === w.id)) {
    const fails = s.cause === 'feedback' && (!named || s.element === f.id)
    d.put(lane.like(sig.id), before, fails ? undefined : after)
    ;(fails ? d.lost : d.sent).add(f.id)
  }
  const learns = s.cause !== 'feedback' && s.cause !== 'process-model'
  for (const b of beliefsAbout(p, ca.from, w.id)) d.put(lane.like(b.id), before, learns ? after : undefined)
}

/** Timing conditions: numeric step times, the action sent late enough; an event condition's event occurs as the context starts. */
function draftTiming(p: Project, u: Uca, d: UcaDraft): void {
  const timed = requiredAtoms(u.when, {}, p).filter((a) => a.time)
  if (!timed.length) return
  const gap = Math.max(1, ...timed.filter((a) => a.time!.op === '≥').map((a) => Math.ceil(boundSeconds(a.time!))))
  d.init.t = '0'; d.ctx.t = '1'; d.act.t = String(1 + gap)
  for (const a of timed) if (a.lit?.kind === 'event' && p.items[a.lit.event]) d.sent.add(a.lit.event)
}

function draftUcaTrace(p: Project, s: Scenario): Trace {
  const u = ucaItem(p, s)
  const ca = u ? p.items[u.ca] : null
  if (!u || ca?.kind !== 'ca') return EMPTY
  const d = new UcaDraft()
  for (const [k, a] of requiredAtoms(u.when, {}, p).entries()) draftAtom(p, s, ca, d, k, a)
  draftTiming(p, u, d)
  const { ctx, act } = d
  ctx.events = [...[...d.sent].map((on) => ({ on, what: 'occurs' as const })), ...[...d.lost].map((on) => ({ on, what: 'lost' as const }))]
  ctx.note = s.cause === 'feedback' ? 'The world changes into the UCA context, but the feedback or information does not report it.'
    : s.cause === 'process-model' ? 'The world changes and the feedback reports it, but the process model is not updated.'
    : 'The world changes into the UCA context; the controller observes it.'
  // a continuous action that is applied from the context step and stopped at the action step
  const stop = u.guide === 'stopped-too-soon' && ca.duration === 'continuous'
  if (stop) ctx.events = [...ctx.events, { on: ca.id, what: 'occurs' }]
  act.events = [{ on: ca.id, what: stop ? 'stopped' : u.guide === 'not-provided' ? 'absent' : 'occurs' }]
  act.note = `${mention(ca.from)} ${stop ? 'stops' : u.guide === 'not-provided' ? 'does not send' : 'sends'} ${mention(ca.id)}: ${mention(u.id)}.`
  return syncInstances(p, { lanes: [...new Set(d.lanes)], steps: [d.init, ctx, act] })
}

function draftCaTrace(p: Project, s: Scenario): Trace {
  const ca = s.scenarioType === 'ca' && s.ca ? p.items[s.ca] : null
  if (ca?.kind !== 'ca') return EMPTY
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
    const intended = ranked ? ranked[0] ?? '' : w.type === 'symbolic' ? symbolAfter(initialValue(w)) : w.type === 'set' ? `{${w.states[0] ?? ''}}` : String(Number(initialValue(w)) + stepOf(w) * 10)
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

/** A value that satisfies the condition (or, with `negate`, one that does not). */
export function pickValue(v: Variable, c: LitCmp, negate = false): string {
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
const initialValue = (v: Variable): string => (valuesOf(v)?.[0] ?? (v.type === 'symbolic' ? 'x1' : v.type === 'set' ? '{}' : String(v.min ?? 0)))

const NEGATE: Record<LitOp, LitOp> = { '=': '≠', '≠': '=', in: 'not in', 'not in': 'in', '<': '≥', '≥': '<', '≤': '>', '>': '≤', between: 'not between', 'not between': 'between' }

const step = (t: string, note: string, values: State = new Map(), events: TraceStep['events'] = []): TraceStep => ({ t, note, values, events })


