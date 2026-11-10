import { isA } from '../core/relations'
import { applyPost, operationOf, preHolds } from './operations'
import { itemsOfKind } from '../core/tree'
import type { Expr } from '../core/types'
import { envOf, getter, settle, syncInstances, traceState, whenHolds } from './traces'
import { Lane, varOf } from '../core/lane'
import { manyEntity } from '../core/variables'
import type { Id, Project, Trace, TraceEvent } from '../core/types'

export interface ReachOptions { depth?: number; maxStates?: number; maxChoices?: number }
/** `chosen`: per occurrence, the values taken for choice rows. */
export interface ReachResult { found: boolean; path: TraceEvent[]; chosen: Record<string, string>[]; explored: number; truncated: boolean }

/** Instance names of an entity (or relationship tuples) that the lanes of a state talk about; [''] for the undistinguished instance of a non-many entity. */
function instancesOf(p: Project, state: Record<string, string>, entity: Id): string[] {
  const out = new Set<string>()
  const rel = p.items[entity]?.kind === 'relationship'
  for (const l of Object.keys(state)) {
    const lane = varOf(l), names = lane?.at ?? []
    const v = p.items[lane?.id ?? '']
    if (v?.kind !== 'variable' || !names.length) continue
    if (rel ? v.parent === entity : v.parent && p.items[v.parent]?.kind === 'entity' && isA(p, entity as Id<'entity'>, v.parent as Id<'entity'>)) out.add(rel ? names.join('|') : names[0])
  }
  return out.size ? [...out] : rel || manyEntity(p, entity) ? [] : ['']
}

/** Value parameters take the states of an enum / boolean, or the ends of a range. */
function valueChoices(x: { data?: { type: string; states: string[]; min: number | null; max: number | null } }): string[] {
  const d = x.data
  if (!d) return []
  if (d.type === 'boolean') return ['true', 'false']
  if (d.type === 'enum') return d.states
  return [d.min, d.max].filter((v): v is number => v !== null).map(String)
}

const keyOf = (s: Record<string, string>) => JSON.stringify(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1)))

/** Bounded breadth-first search over operation occurrences from a start state (lane → value) for a state where `target` holds. Every operation with a postcondition whose precondition holds is tried for every instance of its parameters (those named in the state's lanes); a choice row branches over its values. Sound for what it finds (the path is a real run of the model); not complete beyond the depth and state limits. */
export function reach(p: Project, start: Record<string, string>, target: Expr, o: ReachOptions = {}): ReachResult {
  const depth = o.depth ?? 6, maxStates = o.maxStates ?? 5000, maxChoices = o.maxChoices ?? 16
  const ops = itemsOfKind(p, 'operation').filter((x) => x.post.length)
  const holds = (s: Record<string, string>) => whenHolds(p, target, getter(settle(p, s))) === true
  const seen = new Set([keyOf(start)])
  let layer: { s: Record<string, string>; path: TraceEvent[]; chosen: Record<string, string>[] }[] = [{ s: start, path: [], chosen: [] }]
  let explored = 1, truncated = false
  if (holds(start)) return { found: true, path: [], chosen: [], explored, truncated }
  for (let d = 0; d < depth && layer.length; d++) {
    const next: typeof layer = []
    for (const { s, path, chosen } of layer) {
      const st = settle(p, s)
      for (const op of ops) {
        const lists = op.params.filter((x) => !x.via).map((x) => (x.data ? valueChoices(x as never) : instancesOf(p, st, x.entity)).map((v) => [x.name, v] as const))
        if (lists.some((l) => !l.length)) continue
        let combos: (readonly [string, string])[][] = [[]]
        for (const l of lists) combos = combos.flatMap((c) => l.map((x) => [...c, x]))
        for (const c of combos) {
          const e: TraceEvent = { on: op.id, what: 'occurs', ...(c.length ? { args: Object.fromEntries(c.filter(([, v]) => v !== '')) } : {}) }
          const env = envOf(p, getter(st))
          if (preHolds(p, e, env) === false || (op.pre && preHolds(p, e, env) === null)) continue
          const r = applyPost(p, e, env, (l) => st[l])
          if (r.failed.length) continue
          let outs: { a: Record<string, string>; pick: Record<string, string> }[] = [{ a: r.assigned, pick: {} }]
          for (const [lane, vals] of Object.entries(r.choices)) outs = outs.flatMap((x) => vals.filter((v) => v !== '').map((v) => ({ a: { ...x.a, [lane]: v }, pick: { ...x.pick, [lane]: v } }))).slice(0, maxChoices)
          for (const { a, pick } of outs) {
            const ns = { ...s, ...Object.fromEntries(Object.entries(a).filter(([, v]) => v !== '')) }
            const k = keyOf(ns)
            if (seen.has(k)) continue
            seen.add(k); explored++
            const np = [...path, e]
            const nc = [...chosen, pick]
            if (holds(ns)) return { found: true, path: np, chosen: nc, explored, truncated }
            if (explored >= maxStates) return { found: false, path: [], chosen: [], explored, truncated: true }
            next.push({ s: ns, path: np, chosen: nc })
          }
        }
      }
    }
    layer = next
    if (d === depth - 1 && layer.length) truncated = true
  }
  return { found: false, path: [], chosen: [], explored, truncated }
}

/** A trace that starts in `start` and runs `path` (each occurrence at its own step; the state follows from the operations). */
export function pathTrace(p: Project, start: Record<string, string>, path: TraceEvent[], chosen: Record<string, string>[] = []): Trace {
  const step = (t: string, note: string, values: Record<string, string>, events: TraceEvent[]) => ({ t, note, values: values as Trace['steps'][number]['values'], events })
  const t: Trace = { lanes: [], steps: [step('t0', 'Start state.', start, []), ...path.map((e, i) => step('t' + (i + 1), operationOf(p, e.on)?.title ?? '', chosen[i] ?? {}, [e]))] }
  return syncInstances(p, { ...t, lanes: Object.keys(traceState(p, t, t.steps.length - 1)).map(Lane.parse) })
}
