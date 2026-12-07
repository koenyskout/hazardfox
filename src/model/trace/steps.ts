import type { Trace } from './types'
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
