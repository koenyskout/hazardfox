import { manyEndsOf, sameInstance } from '../domain/relations'
import { type Env, holds } from '../lang/eval'
import type { Expr } from '../expr/ast'
import type { Lane, State } from '../trace/lane'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'

/** An `Env` that also knows the instances and the lanes of its state. */
export type Moment = Env & Required<Pick<Env, 'instances' | 'lanes' | 'since' | 'before'>>

/** Instances declared per entity (`Trace.instances`). */
type Declared = Record<string, string[]> | undefined

/** The instances of an entity a state talks about: those declared and those named in its domain lanes, or none (the aggregate lane stands for them). */
export function universe(p: Project, declared: Declared, lanes: Lane[], entity: Id): string[] {
  const out = new Set<string>()
  for (const [en, names] of Object.entries(declared ?? {})) if (sameInstance(p, en as Id<'entity'>, entity as Id<'entity'>)) names.forEach((n) => n && out.add(n))
  for (const lane of lanes) {
    const v = lane.kind === 'var' && p.items[lane.id]
    if (lane.kind === 'var' && v && v.kind === 'variable' && v.layer === 'domain') for (const e of manyEndsOf(p, v)) if (lane.at[e.end] && sameInstance(p, e.entity, entity)) out.add(lane.at[e.end])
  }
  return [...out]
}

/** A state as an expression environment. Without `before`, `time` and `since` (a bare state, or a replay's own working state) there is no history. */
export function stateEnv(p: Project, state: State, o: { declared?: Declared; before?: () => Env | null; time?: number | null; since?: (id: Id) => number | null } = {}): Moment {
  const lanes = () => [...state].filter(([, v]) => v !== '').map(([l]) => l)
  return { get: (l) => state.get(l), before: o.before ?? (() => null), time: o.time ?? null, since: o.since ?? (() => null), instances: (ent) => universe(p, o.declared, lanes(), ent), lanes }
}

/** Whether a condition holds (three-valued: null while it depends on an unknown value; undefined for no condition). Quantified names range over the environment's instances. */
export const whenHolds = (p: Project, e: Expr | null, env: Env): boolean | null | undefined => (e ? holds({ p }, e, env) : undefined)
