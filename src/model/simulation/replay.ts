import { stateEnv } from './env'
import type { Env } from '../lang/eval'
import { settle } from './derived'
import { type Phase, allTimed, schedule, sinceEvent, stepTimes } from './schedule'
import { applyPost } from '../operation/postcondition'
import { type Op, operationOf } from '../operation/operations'
import { preHolds, resolveArgs } from '../operation/precondition'
import { Lane, setAll, type State } from '../trace/lane'
import type { Project } from '../project/item'
import type { Trace, TraceEvent } from '../trace/types'

/** An operation occurrence that took effect at a step. */
export interface Applied { e: TraceEvent; op: Op; phase: Phase; /** the arguments with `via` parameters resolved */ args: Record<string, string>; assigned: State; failed: number[]; choices: Map<Lane, string[]> }
/** What the operations did at one step. */
export interface StepLog {
  applied: Applied[]
  /** `occurs` events of operations whose precondition is false in the state before the step */
  preFailed: { e: TraceEvent; op: Op }[]
  /** raw values after the operations took effect, before the values the step sets */
  mid: State
}

/** A trace played through once: the state after every step, what the operations did, and the environment a condition sees at it, computed on first use. Replays of frozen (edited through the store, so never changed afterwards) traces and projects are kept; a plain object might still be changed, so it gets a fresh one. */
export interface Replay {
  /** All variable values after step i, computed values filled in (what the trace says plus what the occurring operations do). */
  state(i: number): State
  /** Only the values the steps set, carried forward (no operation effects, nothing computed). */
  carried(i: number): State
  /** A lane's carried value at step i and whether step i sets it. */
  valueAt(i: number, lane: Lane): { value: string | undefined; set: boolean }
  /** What the operations did at step i. */
  log(i: number): StepLog
  /** Step i as a condition sees it: its state, previous step, time and the events so far. */
  env(i: number): Env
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
  const times = stepTimes(t)
  const raw: State = new Map(), values: State = new Map()
  const done: State[] = [], carriedAt: State[] = [], logs: StepLog[] = [], envs: Env[] = []
  const last = (i: number) => Math.min(i, t.steps.length - 1)
  const advance = (i: number) => {
    for (let k = done.length; k <= last(i); k++) {
      const start = k > 0 ? done[k - 1] : settle(p, new Map())
      const startEnv = stateEnv(p, start, { declared: t.instances })
      const preFailed = t.steps[k].events.flatMap((e) => { const op = e.what === 'occurs' ? operationOf(p, e.on) : null; return op && preHolds(p, e, startEnv) === false ? [{ e, op }] : [] })
      const applied: Applied[] = []
      for (const { e, phase } of sch[k]) {
        const st = settle(p, raw), env = stateEnv(p, st, { declared: t.instances })
        const r = applyPost(p, e, env, (l) => st.get(l), phase)
        setAll(raw, r.assigned)
        const op = operationOf(p, e.on)
        if (op) applied.push({ e, op, phase, args: resolveArgs(p, op, e.args, env), ...r })
      }
      const mid = new Map(raw)
      setAll(raw, t.steps[k].values)
      setAll(values, t.steps[k].values)
      done.push(settle(p, raw)); carriedAt.push(new Map(values)); logs.push({ applied, preFailed, mid })
    }
  }
  const state = (i: number): State => (t.steps.length ? (advance(i), done[last(i)]) : settle(p, new Map()))
  const carried = (i: number): State => (t.steps.length ? (advance(i), carriedAt[last(i)]) : new Map())
  const log = (i: number): StepLog => (advance(i), logs[last(i)])
  const env = (i: number): Env => (envs[i] ??= stateEnv(p, state(i), {
    declared: t.instances,
    before: () => (i > 0 ? env(i - 1) : null),
    time: allTimed(times.slice(0, i + 1)) ? times[i] : null,
    since: (on) => sinceEvent(p, t, times, i, on),
  }))
  return { state, carried, log, env, valueAt: (i, lane) => ({ value: carried(i).get(lane), set: !!t.steps[i]?.values.has(lane) }) }
}

/** The state after step i. */
export const traceState = (p: Project, t: Trace, i: number): State => replay(p, t).state(i)
