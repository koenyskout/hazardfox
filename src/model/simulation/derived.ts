import { beliefsAbout } from '../stpa/processModel'
import { bareEnv, evalExpr, type Env } from '../lang/eval'
import { selfBind, selfBindings, selfNames, withSelf } from '../lang/instances'
import { rawOf } from '../operation/postcondition'
import { itemsOfKind } from '../project/tree'
import { Lane, type State, type VarLane } from '../trace/lane'
import { computedOf, rulesOf, type Variable } from '../domain/variable'
import { definedValue } from '../domain/refinement'
import { existing, stateInstances, type Instances } from './env'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'

type Get = (l: Lane) => string | undefined

/** The value a variable's defined expression or refinement rules (`definedValue`) give for the instance `at` (`this`); undefined while a needed value is unknown. */
export function ruleValue(p: Project, v: Variable, get: Get, at: readonly string[] = [], env: Env = bareEnv(get)): string | undefined {
  const e = definedValue(p, v)
  if (!e) return undefined
  const x = evalExpr({ p, bindings: selfBindings(p, v) }, withSelf(p, v, e), env, selfBind(p, v, at), v.type === 'range' ? v.unit.trim() : null)
  return x === null ? undefined : rawOf(v, x)
}

/** The lanes of `v` for every combination of known instances of its many ends (one lane if it has none). */
function lanesOf(p: Project, v: Variable, inst: (e: Id) => string[]): VarLane[] {
  let ats: string[][] = [[]]
  const ends = selfNames(p, v)
  for (const s of ends) ats = ats.flatMap((at) => inst(s.entity).map((i) => { const a = [...at]; a[s.end] = i; return a }))
  return ats.map((at) => Lane.variable(v.id, Array.from({ length: Math.max(0, ...ends.map((s) => s.end + 1)) }, (_, i) => at[i] ?? '')))
}

/** Raw values with the computed ones filled in, per instance (of `instances`, by default those the lanes name): world variables with a defined value (`computed`) or refinement rules, and a controller's beliefs about refined variables (from its beliefs about the parts). */
export function settle(p: Project, raw: State, instances?: Instances): State {
  const out: State = new Map(raw)
  const vars = itemsOfKind(p, 'variable')
  const defined = (v: Variable) => !!(rulesOf(v).length || computedOf(v))
  if (!vars.some(defined)) return out
  const lanes = [...raw.keys()]
  const inst = instances ?? stateInstances(p, raw)
  const busy = new Set<Lane>()
  const derive = (l: VarLane, get: Get, own: string | undefined): string | undefined => {
    const v = p.items[l.id]
    if (v?.kind !== 'variable' || !defined(v) || busy.has(l)) return own
    busy.add(l)
    const env = bareEnv(get, { instances: existing(inst, (x) => raw.get(x)), possible: inst, lanes: () => lanes })
    const x = ruleValue(p, v, get, l.at, env)
    busy.delete(l)
    return x ?? own
  }
  const world: Get = (l) => (l.kind === 'var' ? derive(l, world, raw.get(l)) : raw.get(l))
  for (const v of vars) if (defined(v)) for (const l of lanesOf(p, v, inst)) { const x = world(l); if (x !== undefined) out.set(l, x) }
  for (const b of vars) {
    if (b.layer !== 'belief' || !b.parent || !b.about) continue
    const w = p.items[b.about]
    if (w?.kind !== 'variable' || !defined(w)) continue
    const ctrl = b.parent
    const belief: Get = (l) => {
      if (l.kind !== 'var') return undefined
      const x = beliefsAbout(p, ctrl as Id<'node'>, l.id as Id)[0]
      return derive(l, belief, x ? raw.get(l.like(x.id)) : undefined)
    }
    for (const l of lanesOf(p, w, inst)) { const x = belief(l); if (x !== undefined) out.set(l.like(b.id), x) }
  }
  return out
}
