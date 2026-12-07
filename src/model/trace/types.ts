import { Id } from '../base/ids'
import type { Lane, State } from './lane'

/** What happens to a control action or feedback in a trace step. */
export const TRACE_EVENTS = ['occurs', 'absent', 'lost', 'interrupted'] as const

export type TraceEventKind = (typeof TRACE_EVENTS)[number]

export const TRACE_EVENT_LABELS: Record<TraceEventKind, string> = { occurs: 'sent', absent: 'not sent', lost: 'sent but lost / not executed', interrupted: 'interrupted (an operation under way)' }

/** `args`: the instance (or, for a value parameter, the value) of each parameter of the operation (by parameter name), e.g. `{ train: 't1' }`; a relationship's two ends are "t1|c1". On a control action the same record also holds the values of the action's own parameters (`{ dose: '8' }`); a name both declare is one value. */
export interface TraceEvent { on: Id<'ca' | 'feedback' | 'information' | 'operation'>; what: TraceEventKind; args?: Record<string, string> }

/** `values` sets lanes at this step (unset ones keep their previous value). */
export interface TraceStep { t: string; note: string; values: State; events: TraceEvent[] }

/** A finite run σ of the system (world, signals, beliefs, internal state) that exhibits the scenario. */
/** `instances`: entity id → instance names the trace declares up front (closed world for `all`/`none`); names in the lanes count too. */
/** `lanes`: the columns (see `Lane`); `steps[i].values` maps lanes to values (a list of `{lane, value}` in the file). */
export interface Trace { lanes: Lane[]; steps: TraceStep[]; instances?: Record<string, string[]> }
