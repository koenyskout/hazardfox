import { createdEntity, isA, manyEntity } from '../domain/relations'
import { applyPost } from '../operation/postcondition'
import { commands, operationOf, realizers } from '../operation/operations'
import { existenceProblems, preHolds } from '../operation/precondition'
import { itemsOfKind } from '../project/tree'
import type { Expr } from '../expr/ast'
import { stateEnv, stateInstances, traceInstances, whenHolds, type Instances } from './env'
import { holds, type Env } from '../lang/eval'
import { settle } from './derived'
import { traceState } from './replay'
import { Lane, setAll, type State } from '../trace/lane'
import { firstName } from './lanes'
import { withLanes } from '../trace/steps'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'
import type { Trace, TraceEvent } from '../trace/types'

interface ReachOptions { depth?: number; maxStates?: number; maxChoices?: number; /** the instances to range over (default: those the start state's lanes name) */ instances?: Instances }
/** `chosen`: per occurrence, the values taken for choice rows. */
interface ReachResult { found: boolean; path: TraceEvent[]; chosen: State[]; explored: number; truncated: boolean }

/** Arguments for a parameter of an entity (its existing instances, or for a `new` one those that do not exist yet; [''] for a single entity) or of a relationship (the tuples its lanes in the state name). */
function instancesOf(p: Project, state: State, inst: Instances, entity: Id, fresh = false): string[] {
  if (p.items[entity]?.kind !== 'relationship') return manyEntity(p, entity) ? inst(entity).filter((n) => (state.get(Lane.exists(n)) === 'false') === fresh) : ['']
  const out = new Set<string>()
  for (const lane of state.keys()) {
    const v = lane.kind === 'var' ? p.items[lane.id] : undefined
    if (lane.kind === 'var' && v?.kind === 'variable' && v.parent === entity && lane.at.length) out.add(lane.at.join('|'))
  }
  return [...out]
}

/** Value parameters take the states of an enum / boolean, or the ends of a range. */
function valueChoices(d: { type: string; states: string[]; min: number | null; max: number | null }): string[] {
  if (d.type === 'boolean') return ['true', 'false']
  if (d.type === 'enum') return d.states
  return [d.min, d.max].filter((v): v is number => v !== null).map(String)
}

const keyOf = (s: State) => JSON.stringify([...s].map(([l, v]) => [l.key, v]).sort(([a], [b]) => (a < b ? -1 : 1)))

/** Every way an operation can occur in the (settled) state `st`: one event per combination of instances / values for its parameters. */
function occurrences(p: Project, st: State, inst: Instances, op: ItemOf<'operation'>): TraceEvent[] {
  const lists = op.params.filter((x) => !x.via).map((x) => (x.data ? valueChoices(x.data) : instancesOf(p, st, inst, x.entity, !!x.new).slice(0, x.new ? 1 : undefined)).map((v) => [x.name, v] as const))
  if (lists.some((l) => !l.length)) return []
  let combos: (readonly [string, string])[][] = [[]]
  for (const l of lists) combos = combos.flatMap((c) => l.map((x) => [...c, x]))
  return combos.map((c) => ({ on: op.id, what: 'occurs', ...(c.length ? { args: Object.fromEntries(c.filter(([, v]) => v !== '')) } : {}) }))
}

/** The control loop: an operation that is not spontaneous and that only control actions with a formal control algorithm realize (ideal actuation) occurs only as one of those commands, sent where its algorithm holds; the event is then on that control action. One that feedback or information realizes (sensing) is an event on that arrow. Otherwise the occurrence as it is. */
function commanded(p: Project, op: ItemOf<'operation'>, e: TraceEvent, env: Env): TraceEvent[] {
  const by = realizers(p, op.id), cmds = commands(p, op)
  if (cmds) return cmds.flatMap((c) => (holds({ p }, c.algorithm!, env) === true ? [{ ...e, on: c.id }] : []))
  if (op.spontaneous) return [e]
  const arrow = by.find((c) => c.kind !== 'ca')
  return [arrow ? { ...e, on: arrow.id } : e]
}

/** The states reached when `e` occurs in `s` (settled: `st`): none when its precondition fails or its rows cannot be applied; one per allowed value of a choice row (at most `maxChoices`). */
function successors(p: Project, s: State, st: State, inst: Instances, op: ItemOf<'operation'>, e: TraceEvent, maxChoices: number): { ns: State; pick: State }[] {
  const env = stateEnv(p, st, { instances: inst })
  const pre = preHolds(p, e, env)
  if (pre === false || (op.pre && pre === null) || existenceProblems(p, op, e.args, env).length) return []
  const r = applyPost(p, e, env, (l) => st.get(l))
  if (r.failed.length) return []
  let outs: { a: State; pick: State }[] = [{ a: r.assigned, pick: new Map() }]
  for (const [lane, vals] of r.choices) outs = outs.flatMap((x) => vals.filter((v) => v !== '').map((v) => ({ a: new Map(x.a).set(lane, v), pick: new Map(x.pick).set(lane, v) }))).slice(0, maxChoices)
  // a row whose value is unknown leaves the lane unknown, as in a replay
  return outs.map(({ a, pick }) => { const ns = setAll(new Map(s), [...a].filter(([, v]) => v !== '')); for (const [l, v] of a) if (v === '') ns.delete(l); return { ns, pick } })
}

/** Bounded breadth-first search over operation occurrences from a start state (lane → value) for a state where `target` holds. Every operation with a postcondition whose precondition holds is tried for every instance of its parameters (`o.instances`, by default those the start state's lanes name; the same in every state of the search); a choice row branches over its values. Every state on the path keeps the domain laws (none of them is false). What it finds is a real run of the model; finding nothing proves nothing beyond the depth and state limits. */
export function reach(p: Project, start: State, target: Expr, o: ReachOptions = {}): ReachResult {
  const depth = o.depth ?? 6, maxStates = o.maxStates ?? 5000, maxChoices = o.maxChoices ?? 16
  const ops = itemsOfKind(p, 'operation').filter((x) => x.post.length)
  const given = o.instances ?? stateInstances(p, start)
  // instances an operation can create: names not used yet, one more per creating parameter than the search can use up
  const fresh = new Map<Id, string[]>()
  for (const op of ops) for (const x of op.params) if (x.new && createdEntity(p, x.entity) && !fresh.has(x.entity)) {
    const base = firstName(p, x.entity).replace(/1$/, ''), used = new Set([...start.keys()].flatMap((l) => (l.kind === 'var' ? l.at : l.kind === 'exists' ? [l.name] : [])))
    const names: string[] = []
    for (let k = 1; names.length < Math.min(depth, 3); k++) if (!used.has(base + k) && !given(x.entity).includes(base + k)) names.push(base + k)
    fresh.set(x.entity, names)
  }
  start = setAll(new Map(start), [...fresh.values()].flat().map((n): [Lane, string] => [Lane.exists(n), 'false']))
  const inst: Instances = (e) => [...given(e), ...[...fresh].flatMap(([f, ns]) => (isA(p, f, e) ? ns : []))]
  const env = (s: State, from?: State): Env => stateEnv(p, settle(p, s, inst), { instances: inst, before: from ? (): Env => env(from) : undefined })
  const holds = (s: State) => whenHolds(p, target, env(s)) === true
  // states (and steps, for a law with prev) that break a domain law are not possible
  const laws = itemsOfKind(p, 'assumption').filter((x) => x.role === 'law' && x.when)
  const lawful = (s: State, from: State) => { const en = env(s, from); return laws.every((l) => whenHolds(p, l.when, en) !== false) }
  const seen = new Set([keyOf(start)])
  let layer: { s: State; path: TraceEvent[]; chosen: State[] }[] = [{ s: start, path: [], chosen: [] }]
  let explored = 1, truncated = false
  if (holds(start)) return { found: true, path: [], chosen: [], explored, truncated }
  for (let d = 0; d < depth && layer.length; d++) {
    const next: typeof layer = []
    for (const { s, path, chosen } of layer) {
      const st = settle(p, s, inst)
      const here = env(s)
      for (const op of ops) for (const e of occurrences(p, st, inst, op).flatMap((x) => commanded(p, op, x, here))) for (const { ns, pick } of successors(p, s, st, inst, op, e, maxChoices)) {
        const k = keyOf(ns)
        if (seen.has(k)) continue
        seen.add(k); explored++
        if (!lawful(ns, s)) continue
        const np = [...path, e], nc = [...chosen, pick]
        if (holds(ns)) return { found: true, path: np, chosen: nc, explored, truncated }
        if (explored >= maxStates) return { found: false, path: [], chosen: [], explored, truncated: true }
        next.push({ s: ns, path: np, chosen: nc })
      }
    }
    layer = next
    if (d === depth - 1 && layer.length) truncated = true
  }
  return { found: false, path: [], chosen: [], explored, truncated }
}

/** A trace that starts in `start` and runs `path` (each occurrence at its own step; the state follows from the operations). */
export function pathTrace(p: Project, start: State, path: TraceEvent[], chosen: State[] = []): Trace {
  const step = (t: string, note: string, values: State, events: TraceEvent[]) => ({ t, note, values, events })
  // existence is not a lane of a trace: it follows from the events that create and delete
  const own = (s: State) => new Map([...s].filter(([l]) => l.kind !== 'exists'))
  const t: Trace = { lanes: [], steps: [step('t0', 'Start state.', own(start), []), ...path.map((e, i) => step('t' + (i + 1), operationOf(p, e.on)?.title ?? '', own(chosen[i] ?? new Map()), [e]))] }
  return { ...t, lanes: [...own(traceState(p, t, t.steps.length - 1)).keys()] }
}


/** `t` extended by the operations that lead from its last step to a state where `goal` holds (each at a step of its own), and a sentence about what was found. `t` itself when there is nothing to add. */
export function extendToGoal(p: Project, t: Trace, goal: Expr): { trace: Trace; note: string } {
  if (!t.steps.length) return { trace: t, note: 'Add a start state first: the search starts from the last step.' }
  const start = new Map([...traceState(p, t, t.steps.length - 1)].filter(([, v]) => v !== ''))
  const r = reach(p, start, goal, { instances: traceInstances(p, t) })
  if (!r.found) return { trace: t, note: `No way found within 6 operations (${r.explored} states tried${r.truncated ? ', search cut off' : ''}).` }
  if (!r.path.length) return { trace: t, note: 'The hazard condition already holds.' }
  const add = pathTrace(p, start, r.path, r.chosen)
  const steps = add.steps.slice(1).map((x, k) => ({ ...x, t: 't' + (t.steps.length + k) }))
  return { trace: withLanes({ ...t, steps: [...t.steps, ...steps] }, ...add.lanes), note: `Reached by ${r.path.length} operation${r.path.length > 1 ? 's' : ''}, added as steps.` }
}
