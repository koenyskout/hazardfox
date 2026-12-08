import { beliefsAbout } from '../stpa/processModel'
import { type Env, evalExpr } from '../lang/eval'
import { rawOf } from '../operation/postcondition'
import { itemsOfKind } from '../project/tree'
import { Lane, type State } from '../trace/lane'
import { computedOf, otherwiseOf, rulesOf, type Variable } from '../domain/variable'
import { whenHolds } from './env'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'

/** Value of a refined variable from its rules (first rule whose condition holds, else `otherwise`); undefined while a needed part is unknown. */
export function ruleValue(p: Project, v: Variable, get: (l: Lane) => string | undefined): string | undefined {
  for (const r of rulesOf(v)) {
    const h = whenHolds(p, r.when, { get })
    if (h === null) return undefined
    if (h !== false) return r.state
  }
  return otherwiseOf(v) || undefined
}

/** The value a variable's defined expression gives (undefined while a needed value is unknown). */
function computedValue(p: Project, v: Variable, get: (l: Lane) => string | undefined): string | undefined {
  const e = computedOf(v)
  if (!e) return undefined
  const env: Env = { get }
  const x = evalExpr({ p }, e, env, {}, v.type === 'range' ? v.unit.trim() : null)
  return x === null ? undefined : rawOf(v, x)
}

/** Raw values with the computed ones filled in: world variables with a defined value (`computed`) or refinement rules, and a controller's beliefs about refined variables (from its beliefs about the parts). */
export function settle(p: Project, raw: State): State {
  const out: State = new Map(raw)
  const vars = itemsOfKind(p, 'variable')
  if (!vars.some((v) => rulesOf(v).length || computedOf(v))) return out
  const busy = new Set<Id>()
  const derive = (id: Id, get: (l: Lane) => string | undefined, own: string | undefined): string | undefined => {
    const v = p.items[id]
    if (v?.kind !== 'variable' || !(rulesOf(v).length || computedOf(v)) || busy.has(id)) return own
    busy.add(id)
    const x = computedOf(v) ? computedValue(p, v, get) : ruleValue(p, v, get)
    busy.delete(id)
    return x ?? own
  }
  const world = (l: Lane): string | undefined => (l.kind === 'var' && !l.at.length ? derive(l.id as Id, world, raw.get(l)) : raw.get(l))
  for (const v of vars) if (rulesOf(v).length || computedOf(v)) { const x = world(Lane.variable(v.id)); if (x !== undefined) out.set(Lane.variable(v.id), x) }
  for (const b of vars) {
    if (b.layer !== 'belief' || !b.parent || !b.about) continue
    const ctrl = b.parent
    const belief = (l: Lane): string | undefined => {
      if (l.kind !== 'var' || l.at.length) return undefined
      const x = beliefsAbout(p, ctrl as Id<'node'>, l.id as Id)[0]
      return derive(l.id as Id, belief, x ? raw.get(Lane.variable(x.id)) : undefined)
    }
    const x = derive(b.about, belief, undefined)
    if (x !== undefined) out.set(Lane.variable(b.id), x)
  }
  return out
}
