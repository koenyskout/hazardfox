import { stateEnv, traceInstances, whenHolds, type Instances } from './env'
import { settle } from './derived'
import { type Phase, allTimed, schedule, sinceEvent, stepTimes } from './schedule'
import { applyPost } from '../operation/postcondition'
import { type Op, operationOf } from '../operation/operations'
import { preHolds, resolveArgs } from '../operation/precondition'
import { worldOf } from '../domain/relations'
import { Lane, setAll, type State } from '../trace/lane'
import type { Env } from '../lang/eval'
import type { Expr } from '../expr/ast'
import type { Id } from '../base/ids'
import type { Project } from '../project/item'
import { UNKNOWN, type Trace, type TraceEvent, type TraceStep } from '../trace/types'

/** An operation occurrence that took effect at a step. */
export interface Applied { e: TraceEvent; op: Op; phase: Phase; /** the arguments with `via` parameters resolved */ args: Record<string, string>; assigned: State; failed: number[]; choices: Map<Lane, string[]> }
/** An operation with a duration that has started and is not finished after a step. */
export interface Running { e: TraceEvent; op: Op; args: Record<string, string> }
/** What the operations did at one step. */
export interface StepLog {
  applied: Applied[]
  running: Running[]
  /** `occurs` events of operations whose precondition is false in the state before the step */
  preFailed: { e: TraceEvent; op: Op }[]
  /** raw values after the operations took effect, before the values the step sets */
  mid: State
}
/** A signal or belief whose value differs from the world variable it is about. */
export interface Mismatch { lane: Lane; world: Id; value: string; actual: string }

/** One step of a replay: what the trace says (`data`), the state after it, and what the operations did. */
export class Step {
  private env_?: Env
  private mismatches_?: Mismatch[]
  constructor(
    readonly replay: Replay,
    readonly i: number,
    readonly data: TraceStep,
    /** All variable values after the step, computed values filled in (what the trace says plus what the occurring operations do). */
    readonly state: State,
    /** Only the values the steps up to here set, carried forward (no operation effects, nothing computed). */
    readonly carried: State,
    readonly log: StepLog,
  ) {}
  /** The step as a condition sees it: its state, previous step, time and the events so far. */
  get env(): Env { return (this.env_ ??= this.replay.envOf(this)) }
  /** A lane's carried value and whether this step sets it. */
  valueAt(lane: Lane): { value: string | undefined; set: boolean } { return { value: this.carried.get(lane), set: this.data.values.has(lane) } }
  /** Whether a condition holds here (three-valued; undefined for no condition). */
  holds(e: Expr | null): boolean | null | undefined { return whenHolds(this.replay.p, e, this.env) }
  /** Values this step sets that contradict the rules or definition of a computed variable: the lane, the value set and the computed one. */
  ruleConflicts(): { lane: Lane; value: string; expected: string }[] {
    return [...this.data.values].flatMap(([lane, value]) => { const expected = this.state.get(lane); return expected !== undefined && value !== UNKNOWN && expected !== value ? [{ lane, value, expected }] : [] })
  }
  /** Signals and beliefs whose value differs from the world variable they are about. */
  mismatches(): Mismatch[] {
    if (this.mismatches_) return this.mismatches_
    const { p } = this.replay, out: Mismatch[] = []
    for (const [lane, value] of this.state) {
      if (lane.kind !== 'var') continue
      const v = p.items[lane.id]
      if (v?.kind !== 'variable' || v.layer === 'domain' || v.layer === 'internal') continue
      const w = worldOf(p, v)
      // a per-instance signal or belief is compared with the same instance of the world variable
      const actual = w ? this.state.get(lane.like(w.id)) : undefined
      if (!w || w.type !== v.type || actual === undefined) continue
      if (value !== actual) out.push({ lane, world: w.id, value, actual })
    }
    return (this.mismatches_ = out)
  }
}

/** A trace played through once, step by step, computed on first use. Replays of frozen (edited through the store, so never changed afterwards) traces and projects are kept by `replay`; a plain object might still be changed, so it gets a fresh one. */
export class Replay {
  private readonly sch: ReturnType<typeof schedule>
  private readonly times: (number | null)[]
  /** Before the first step: the instances the trace creates (an argument of a `new` parameter) do not exist yet; every other one does. */
  private readonly initial: State
  private readonly raw: State
  private readonly values: State = new Map()
  private readonly done: Step[] = []
  private empty?: Step
  private readonly inst: Instances
  constructor(readonly p: Project, readonly t: Trace) {
    this.inst = traceInstances(p, t)
    this.initial = createdLater(p, t)
    this.raw = new Map(this.initial)
    this.sch = schedule(p, t)
    this.times = stepTimes(t)
  }
  get length(): number { return this.t.steps.length }
  /** Step i (the last one when i is past the end; an empty one for a trace without steps). */
  step(i: number): Step {
    const { p, t, done } = this
    if (!t.steps.length) return (this.empty ??= new Step(this, 0, { t: '', note: '', values: new Map(), events: [] }, settle(p, new Map(this.initial), this.inst), new Map(), { applied: [], running: [], preFailed: [], mid: new Map() }))
    const last = Math.min(i, t.steps.length - 1)
    while (done.length <= last) done.push(this.advance(done.length))
    return done[last]
  }
  /** Plays step `k` on the state the earlier steps left: first the effects that fall due (`applied`), then the values the step sets. */
  private advance(k: number): Step {
    const { p, t, raw, values } = this
    const before = k > 0 ? this.done[k - 1].state : this.start()
    const preFailed = this.failedPreconditions(k, before)
    const applied = this.sch[k].apply.flatMap(({ e, phase }) => this.applyOccurrence(e, phase))
    const mid = new Map(raw)
    const running = this.sch[k].running.flatMap((e) => { const op = operationOf(p, e.on); return op ? [{ e, op, args: resolveArgs(p, op, e.args, this.envOver(settle(p, mid, this.inst))) }] : [] })
    setAll(raw, [...t.steps[k].values].map(([l, v]): [Lane, string] => [l, v === UNKNOWN ? '' : v]))
    setAll(values, t.steps[k].values)
    return new Step(this, k, t.steps[k], settle(p, raw, this.inst), new Map(values), { applied, running, preFailed, mid })
  }
  /** The state before the first step. */
  start(): State { return settle(this.p, new Map(this.initial), this.inst) }
  private envOver(state: State): Env { return stateEnv(this.p, state, { instances: this.inst }) }
  /** The `occurs` events of step `k` whose operation's precondition is false in `before`. */
  private failedPreconditions(k: number, before: State): StepLog['preFailed'] {
    const env = this.envOver(before)
    return this.t.steps[k].events.flatMap((e) => { const op = e.what === 'occurs' ? operationOf(this.p, e.on) : null; return op && preHolds(this.p, e, env) === false ? [{ e, op }] : [] })
  }
  /** Applies one occurrence to the working state (the effects of the occurrences before it are already in). */
  private applyOccurrence(e: TraceEvent, phase: Phase): Applied[] {
    const { p, raw } = this
    const st = settle(p, raw, this.inst), env = this.envOver(st)
    const r = applyPost(p, e, env, (l) => st.get(l), phase)
    setAll(raw, r.assigned)
    const op = operationOf(p, e.on)
    return op ? [{ e, op, phase, args: resolveArgs(p, op, e.args, env), ...r }] : []
  }
  /** All steps. */
  steps(): Step[] { return this.length ? (this.step(this.length - 1), [...this.done]) : [] }
  /** The state after step i. */
  state(i: number): State { return this.step(i).state }
  /** The environment of a step: its state with the previous step, the time and the events so far. */
  envOf(s: Step): Env {
    const { p, t, times } = this
    return stateEnv(p, s.state, {
      instances: this.inst,
      before: () => (s.i > 0 ? this.step(s.i - 1).env : null),
      time: allTimed(times.slice(0, s.i + 1)) ? times[s.i] : null,
      since: (on) => sinceEvent(p, t, times, s.i, on),
    })
  }
}

/** The existence lanes of the instances a trace creates, 'false': they do not exist before the step that creates them. */
export function createdLater(p: Project, t: Pick<Trace, 'steps'>): State {
  const out: State = new Map()
  for (const e of t.steps.flatMap((s) => s.events)) {
    const op = e.what === 'occurs' ? operationOf(p, e.on) : null
    for (const x of op?.params ?? []) { const a = e.args?.[x.name]; if (x.new && a) out.set(Lane.exists(a), 'false') }
  }
  return out
}

const REPLAYS = new WeakMap<Trace, WeakMap<Project, Replay>>()
export function replay(p: Project, t: Trace): Replay {
  if (!Object.isFrozen(t) || !Object.isFrozen(p)) return new Replay(p, t)
  let byProject = REPLAYS.get(t)
  if (!byProject) REPLAYS.set(t, (byProject = new WeakMap()))
  let r = byProject.get(p)
  if (!r) byProject.set(p, (r = new Replay(p, t)))
  return r
}

/** The state after step i. */
export const traceState = (p: Project, t: Trace, i: number): State => replay(p, t).state(i)
