import { isA } from '../domain/relations'
import { operationOfCa } from '../operation/operations'
import { ownerEnds } from '../lang/typing'
import { type Env, holds } from '../lang/eval'
import type { Expr } from '../expr/ast'
import type { State } from '../trace/lane'
import { UNKNOWN, type Trace } from '../trace/types'
import type { Project } from '../project/item'
import type { Id, ItemOf } from '../base/ids'

/** The instances of each entity that quantifiers range over. */
export type Instances = (entity: Id) => string[]
type Traced = Pick<Trace, 'lanes' | 'steps' | 'sorts'>

/** Every instance name a trace uses, with the entities of the places it is used: the ends of its lanes, the parameters its events give it as an argument, and its sort in `t.sorts`. */
export function instanceUses(p: Project, t: Traced): Map<string, Set<Id>> {
  const out = new Map<string, Set<Id>>()
  const use = (n: string, e: Id) => { if (n) (out.get(n) ?? out.set(n, new Set()).get(n)!).add(e) }
  for (const lane of new Set([...t.lanes, ...t.steps.flatMap((s) => [...s.values.keys()])])) {
    const v = lane.kind === 'var' ? p.items[lane.id] : undefined
    if (lane.kind === 'var' && v?.kind === 'variable') ownerEnds(p, v).forEach((e, k) => { if (e.many) use(lane.at[k] ?? '', e.entity) })
  }
  // the values of a reference (a variable of type instance) are instances of its entity
  for (const s of t.steps) for (const [lane, x] of s.values) {
    const v = lane.kind === 'var' ? p.items[lane.id] : undefined
    if (v?.kind === 'variable' && v.type === 'instance' && v.instanceOf && x !== UNKNOWN) use(x, v.instanceOf as Id)
  }
  for (const ev of t.steps.flatMap((s) => s.events)) {
    const op = p.items[ev.on]?.kind === 'operation' ? (p.items[ev.on] as ItemOf<'operation'>) : operationOfCa(p, ev.on)
    for (const x of op?.params ?? []) {
      const a = ev.args?.[x.name], o = p.items[x.entity]
      if (!a) continue
      if (x.data) { if (x.data.type === 'instance' && x.data.instanceOf) use(a, x.data.instanceOf as Id); continue }
      if (o?.kind === 'entity') use(a, o.id)
      else if (o?.kind === 'relationship') a.split('|').forEach((n, k) => o.ends[k] && use(n, o.ends[k].entity))
    }
  }
  for (const [n, e] of Object.entries(t.sorts ?? {})) use(n, e)
  return out
}

/** The sort of each instance name of a trace: the most specific entity among its uses; null when the uses are not on one is-a line (a train used as a section, or as both an express and a freight train). */
export function instanceSorts(p: Project, t: Traced): Map<string, Id | null> {
  return new Map([...instanceUses(p, t)].map(([n, es]) => [n, [...es].find((m) => [...es].every((x) => isA(p, m, x))) ?? null]))
}

/** The instances of a trace: every name it uses, as an instance of its sort and of every entity above it. One set for the whole trace (a constant domain: values never add or remove instances). */
export function traceInstances(p: Project, t: Traced): Instances {
  const uses = instanceUses(p, t), memo = new Map<Id, string[]>()
  return (e) => memo.get(e) ?? (memo.set(e, [...uses].filter(([, es]) => [...es].some((x) => isA(p, x, e))).map(([n]) => n)), memo.get(e)!)
}

/** The instances a bare state is about: the names its lanes use. */
export const stateInstances = (p: Project, state: State): Instances => traceInstances(p, { lanes: [...state.keys()], steps: [{ t: '', values: state, events: [], note: '' }] })

/** A state as an expression environment. Without `before`, `time` and `since` (a bare state, or a replay's own working state) there is no history; without `instances`, quantifiers range over the instances the state's lanes name. */
export function stateEnv(p: Project, state: State, o: { instances?: Instances; before?: () => Env | null; time?: number | null; since?: (id: Id) => number | null } = {}): Env {
  const lanes = () => [...state].filter(([, v]) => v !== '').map(([l]) => l)
  return { get: (l) => state.get(l), before: o.before ?? (() => null), time: o.time ?? null, since: o.since ?? (() => null), instances: o.instances ?? stateInstances(p, state), lanes }
}

/** Whether a condition holds (three-valued: null while it depends on an unknown value; undefined for no condition). Quantified names range over the environment's instances. */
export const whenHolds = (p: Project, e: Expr | null, env: Env): boolean | null | undefined => (e ? holds({ p }, e, env) : undefined)
