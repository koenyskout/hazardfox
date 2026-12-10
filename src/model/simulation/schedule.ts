import { parseTime } from '../expr/time'
import { isOccurrence, operationOf } from '../operation/operations'
import type { Project } from '../project/item'
import type { Trace, TraceEvent } from '../trace/types'

/** The step times in seconds (null where a time is not numeric: "5", "200 ms"). */
export const stepTimes = (t: Trace): (number | null)[] => t.steps.map((s) => parseTime(s.t))
/** Whether there are steps and all their times are numeric (timing can then be checked). */
export const allTimed = (ts: (number | null)[]): ts is number[] => ts.length > 0 && ts.every((x) => x !== null)

/** Seconds from the last step (up to `i`) where `on` occurred to step `i`; null when times are not numeric up to `i` or it never occurred. */
export function sinceEvent(p: Project, t: Trace, times: (number | null)[], i: number, on: Parameters<typeof isOccurrence>[2]): number | null {
  if (!allTimed(times.slice(0, i + 1))) return null
  for (let k = i; k >= 0; k--) if (t.steps[k].events.some((e) => isOccurrence(p, e, on))) return times[i]! - times[k]!
  return null
}

const sameArgs = (a?: Record<string, string>, b?: Record<string, string>) => !a || !b || Object.keys(a).every((k) => !(k in b) || a[k] === b[k])

export type Phase = 'post' | 'interrupt'
/** `apply`: the occurrences whose effects take place at a step; `running`: those with a `duration` that have started and not yet finished after it. */
export interface Scheduled { apply: { e: TraceEvent; phase: Phase }[]; running: TraceEvent[] }
/** When the effects of operation occurrences apply, per step: an instantaneous one (or any, when step times are not all numeric) at its own step; one with a `duration` at the first step at or after start + duration, or as `interrupt` at the step of a matching `interrupted` event. */
export function schedule(p: Project, t: Trace): Scheduled[] {
  const times = stepTimes(t)
  const timed = allTimed(times)
  const pend: { e: TraceEvent; due: number }[] = []
  return t.steps.map((s, i) => {
    const out: { e: TraceEvent; phase: Phase }[] = []
    for (const e of s.events) {
      // a command that stops ends the effect it causes (ideal actuation), like an `interrupted` event on the operation
      if (e.what !== 'interrupted' && !(e.what === 'stopped' && p.items[e.on]?.kind === 'ca')) continue
      const k = pend.findIndex((x) => operationOf(p, e.on) === operationOf(p, x.e.on) && sameArgs(x.e.args, e.args))
      if (k >= 0) { out.push({ e: pend[k].e, phase: 'interrupt' }); pend.splice(k, 1) }
    }
    if (timed) for (let k = 0; k < pend.length;) { if (pend[k].due <= times[i]!) { out.push({ e: pend[k].e, phase: 'post' }); pend.splice(k, 1) } else k++ }
    for (const e of s.events) {
      if (e.what !== 'occurs') continue
      const d = timed ? parseTime(operationOf(p, e.on)?.duration ?? '') : null
      if (d) pend.push({ e, due: times[i]! + d }); else out.push({ e, phase: 'post' })
    }
    return { apply: out, running: pend.map((x) => x.e) }
  })
}
