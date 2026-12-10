import type { EventId } from '../expr/ast'
import type { Id } from '../base/ids'
import type { Lane, State } from './lane'

/** What happens to a control action or feedback in a trace step. `stopped` ends a continuous control action that an earlier `occurs` started (`applying`, `trace/applying.ts`). */
export const TRACE_EVENTS = ['occurs', 'absent', 'lost', 'interrupted', 'stopped'] as const

export type TraceEventKind = (typeof TRACE_EVENTS)[number]

export const TRACE_EVENT_LABELS: Record<TraceEventKind, string> = { occurs: 'sent', absent: 'not sent', lost: 'sent but lost / not executed', interrupted: 'interrupted (an operation under way)', stopped: 'stopped (a continuous action ends)' }

/** `args`: the instance (or, for a value parameter, the value) of each parameter of the operation (by parameter name), e.g. `{ train: 't1' }`; a relationship's two ends are "t1|c1". On a control action the same record also holds the values of the action's own parameters (`{ dose: '8' }`); a name both declare is one value. */
export interface TraceEvent { on: EventId; what: TraceEventKind; args?: Record<string, string> }

/** `values` sets lanes at this step (unset ones keep their previous value). */
export interface TraceStep { t: string; note: string; values: State; events: TraceEvent[] }

/** A finite run σ of the system (world, signals, beliefs, internal state) that exhibits the scenario. */
/** Its instances are the names it uses (in lanes and event arguments), the same in every step; quantifiers range over them. */
/** A step value that says the lane is unknown from this step on (the value no longer carries forward). */
export const UNKNOWN = '?'
/** `lanes`: the columns (see `Lane`); `steps[i].values` maps lanes to values (a list of `{lane, value}` in the file). */
/** `sorts`: an instance name's entity where it is more specific than the places the trace uses the name say (e.g. this train is an express train). */
export interface Trace { lanes: Lane[]; steps: TraceStep[]; sorts?: Record<string, Id<'entity'>> }
