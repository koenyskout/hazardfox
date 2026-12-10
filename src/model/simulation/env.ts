import { isA } from '../domain/relations'
import { ownerEnds } from '../lang/typing'
import { type Env, holds } from '../lang/eval'
import type { Expr } from '../expr/ast'
import type { Lane, State } from '../trace/lane'
import type { Trace } from '../trace/types'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'

/** Instances declared per entity (`Trace.instances`). */
type Declared = Record<string, string[]> | undefined
/** The instances of each entity that quantifiers range over. */
export type Instances = (entity: Id) => string[]

/** The instances a trace (or a bare state) is about: those declared for the entity or a specialisation of it, and those its lanes name at an end of the entity or of a specialisation. One set for the whole trace: a value, known or not, never adds or removes an instance. */
export function universe(p: Project, declared: Declared, lanes: Iterable<Lane>, entity: Id): string[] {
  const out = new Set<string>()
  for (const [en, names] of Object.entries(declared ?? {})) if (isA(p, en, entity)) names.forEach((n) => n && out.add(n))
  for (const lane of lanes) {
    const v = lane.kind === 'var' && p.items[lane.id]
    if (lane.kind === 'var' && v && v.kind === 'variable') ownerEnds(p, v).forEach((e, k) => { if (e.many && lane.at[k] && isA(p, e.entity, entity)) out.add(lane.at[k]) })
  }
  return [...out]
}

/** The instances of a trace: declared, or named by a lane of it or by a value in one of its steps. */
export function traceInstances(p: Project, t: Pick<Trace, 'instances' | 'lanes' | 'steps'>): Instances {
  const lanes = new Set([...t.lanes, ...t.steps.flatMap((s) => [...s.values.keys()])])
  const memo = new Map<Id, string[]>()
  return (e) => memo.get(e) ?? (memo.set(e, universe(p, t.instances, lanes, e)), memo.get(e)!)
}

/** The instances a bare state is about: those its lanes name. */
export const stateInstances = (p: Project, state: State): Instances => (e) => universe(p, undefined, state.keys(), e)

/** A state as an expression environment. Without `before`, `time` and `since` (a bare state, or a replay's own working state) there is no history; without `instances`, quantifiers range over the instances the state's lanes name. */
export function stateEnv(p: Project, state: State, o: { instances?: Instances; before?: () => Env | null; time?: number | null; since?: (id: Id) => number | null } = {}): Env {
  const lanes = () => [...state].filter(([, v]) => v !== '').map(([l]) => l)
  return { get: (l) => state.get(l), before: o.before ?? (() => null), time: o.time ?? null, since: o.since ?? (() => null), instances: o.instances ?? stateInstances(p, state), lanes }
}

/** Whether a condition holds (three-valued: null while it depends on an unknown value; undefined for no condition). Quantified names range over the environment's instances. */
export const whenHolds = (p: Project, e: Expr | null, env: Env): boolean | null | undefined => (e ? holds({ p }, e, env) : undefined)
