import type { EventId } from '../expr/ast'
import type { Trace } from './types'

/** Per step: is the (continuous) control action being applied? From the step where it `occurs` until a step where it is `stopped`, `absent` or `lost`; at that step it is already not applied. An instantaneous action is only sent, never applied (a trace may still show the event). */
export function applying(t: Trace, ca: EventId): boolean[] {
  let on = false
  return t.steps.map((s) => {
    for (const e of s.events) if (e.on === ca && (e.what === 'occurs' || e.what === 'stopped' || e.what === 'absent' || e.what === 'lost')) on = e.what === 'occurs'
    return on
  })
}
