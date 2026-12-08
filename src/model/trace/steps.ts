import type { Trace, TraceEvent, TraceStep } from './types'
import type { Lane } from './lane'
import type { Id } from '../base/ids'

/** `t` with the lanes `keys` added (those already present are skipped). */
export const withLanes = (t: Trace, ...keys: readonly Lane[]): Trace => ({ ...t, lanes: [...new Set([...t.lanes, ...keys])] })

/** `t` with step `i` changed by the partial update `f` returns. */
export const setStep = (t: Trace, i: number, f: (st: Trace['steps'][number]) => Partial<Trace['steps'][number]>): Trace =>
  ({ ...t, steps: t.steps.map((st, j) => (j === i ? { ...st, ...f(st) } : st)) })

/** `t` with one more empty step. */
export const addStep = (t: Trace): Trace => ({ ...t, steps: [...t.steps, { t: 't' + t.steps.length, note: '', values: new Map(), events: [] }] })

export const delStep = (t: Trace, i: number): Trace => ({ ...t, steps: t.steps.filter((_, j) => j !== i) })

/** `t` without lane `id` and its values. */
export const delLane = (t: Trace, id: Lane): Trace =>
  ({ ...t, lanes: t.lanes.filter((x) => x !== id), steps: t.steps.map((st) => { const values = new Map(st.values); values.delete(id); return { ...st, values } }) })

/** `t` with lane `id` set to `v` at step `i` (empty `v` clears it, so the previous value carries forward). */
export const setValue = (t: Trace, i: number, id: Lane, v: string): Trace =>
  setStep(t, i, (st) => { const values = new Map(st.values); if (v === '') values.delete(id); else values.set(id, v); return { values } })

/** `t` declaring `names` as the instances of entity `entity` (none removes the declaration). */
export const withInstances = (t: Trace, entity: Id, names: string[]): Trace => {
  const { [entity]: _, ...rest } = t.instances ?? {}
  const instances = names.length ? { ...rest, [entity]: names } : rest
  if (Object.keys(instances).length) return { ...t, instances }
  const { instances: _i, ...r } = t
  return r
}

/** `t` with `step` appended and the lanes it sets added. */
export const appendStep = (t: Trace, step: TraceStep): Trace => withLanes({ ...t, steps: [...t.steps, step] }, ...step.values.keys())

/** `t` with event `e` added to step `i`. */
export const addEvent = (t: Trace, i: number, e: TraceEvent): Trace => setStep(t, i, (st) => ({ events: [...st.events, e] }))
/** `t` with event `k` of step `i` changed by the partial update `patch`. */
export const setEvent = (t: Trace, i: number, k: number, patch: Partial<TraceEvent>): Trace => setStep(t, i, (st) => ({ events: st.events.map((e, j) => (j === k ? { ...e, ...patch } : e)) }))
/** `t` with the argument `name` of event `k` of step `i` set to `value`. */
export const setEventArg = (t: Trace, i: number, k: number, name: string, value: string): Trace => setStep(t, i, (st) => ({ events: st.events.map((e, j) => (j === k ? { ...e, args: { ...e.args, [name]: value } } : e)) }))
export const delEvent = (t: Trace, i: number, k: number): Trace => setStep(t, i, (st) => ({ events: st.events.filter((_, j) => j !== k) }))
