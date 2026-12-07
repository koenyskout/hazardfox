import { produce } from 'immer'
import { varsOf } from '../lang/literals'
import { createItem } from '../project/edit'
import { variableName } from '../domain/names'
import { mentions } from '../base/mention'
import { beliefsAbout, beliefsOf, signalsInto, signalsOf } from '../stpa/processModel'
import { itemsOfKind } from '../project/tree'
import { aboutOf, computedOf, type Rule, rulesOf, type Variable, type VariableLayer, type WorldVariable } from '../domain/variable'
import type { Project } from '../project/item'
import type { Expr } from '../expr/ast'
import type { Id } from '../base/ids'



/** Refinement and the update relations between variable layers, and the operations that add or convert them. */

/** Variables a refined world variable is defined from (refinement ρ: its rules, and @-mentions in its definition). */
export const refines = (p: Project, v: Variable): Id<'variable'>[] =>
  [...new Set([...rulesOf(v).flatMap((r) => varsOf(r.when, p)), ...(computedOf(v) ? varsOf(computedOf(v)!, p) : []), ...mentions(v.definition)])].filter((id) => id !== v.id && p.items[id]?.kind === 'variable')

/** All lower-level variables v is refined into, transitively (includes v itself only on a cycle). */
export function partsOf(p: Project, v: Id<'variable'>): Id<'variable'>[] {
  const out = new Set<Id<'variable'>>()
  const go = (id: Id<'variable'>) => { const x = p.items[id]; if (x?.kind === 'variable') for (const w of refines(p, x)) if (!out.has(w)) { out.add(w); go(w) } }
  go(v)
  return [...out]
}
/** Higher-level variables refined (transitively) into v. */
const wholesOf = (p: Project, v: Id<'variable'>): Id<'variable'>[] => itemsOfKind(p, 'variable').filter((w) => w.id !== v && partsOf(p, w.id).includes(v)).map((w) => w.id)
/** Variables refined directly into v. */
export const refinedBy = (p: Project, v: Id<'variable'>) => itemsOfKind(p, 'variable').filter((w) => refines(p, w).includes(v))

/** Signals that update a belief: those about the same world variable, or one of its parts, on feedback into its controller. */
export function updatedBy(p: Project, belief: Variable) {
  if (!belief.parent || !aboutOf(belief)) return []
  const about = [aboutOf(belief), ...partsOf(p, aboutOf(belief)!)]
  return signalsInto(p, belief.parent as Id<'node'>).filter((s) => aboutOf(s) && about.includes(aboutOf(s)))
}

/** Beliefs a signal updates (in the receiving controller). */
export const updates = (p: Project, signal: Variable) => {
  const fb = signal.parent ? p.items[signal.parent] : null
  if ((fb?.kind !== 'feedback' && fb?.kind !== 'information') || !aboutOf(signal)) return []
  const about = [aboutOf(signal), ...wholesOf(p, aboutOf(signal)!)]
  return beliefsOf(p, fb.to).filter((b) => aboutOf(b) && about.includes(aboutOf(b)))
}

/** A variable of another layer about `world`, with the same type and value set. */
const copyOf = (p: Project, world: Variable) => ({ title: variableName(p, world), type: world.type, states: [...world.states], unit: world.unit, min: world.min, max: world.max, rangeType: world.rangeType, enumType: world.enumType, ordered: world.ordered, unique: world.unique, monotonic: world.monotonic, sequential: world.sequential, symbolicType: world.symbolicType, about: world.id })

/** Add a belief about a world variable to a controller (no-op if it has one). */
export function addBelief(p: Project, node: Id<'node'>, world: Id<'variable'>): { project: Project; id: Id<'variable'> } {
  const have = beliefsAbout(p, node, world)[0]
  const w = p.items[world]
  if (have || w?.kind !== 'variable') return { project: p, id: have?.id ?? '' }
  return createItem(p, 'variable', { ...copyOf(p, w), layer: 'belief', parent: node })
}

/** Let a feedback (or other information) report a world variable: a signal on it, plus the receiving controller's belief when missing. */
export function addSignal(p: Project, fb: Id<'feedback' | 'information'>, world: Id<'variable'>): { project: Project; id: Id<'variable'> } {
  const f = p.items[fb]
  const w = p.items[world]
  if ((f?.kind !== 'feedback' && f?.kind !== 'information') || w?.kind !== 'variable') return { project: p, id: '' }
  const have = signalsOf(p, fb).find((s) => aboutOf(s) === world)
  if (have) return { project: p, id: have.id }
  const r = createItem(p, 'variable', { ...copyOf(p, w), layer: 'signal', parent: fb })
  const to = r.project.items[f.to]
  return { project: to?.kind === 'node' && to.role === 'controller' ? addBelief(r.project, f.to, world).project : r.project, id: r.id }
}

/** Change a variable's layer; it keeps its id and links, and gets an owner of the right kind. */
export const setLayer = (p: Project, id: Id, layer: VariableLayer, parent: Id | null): Project =>
  produce(p, (d) => {
    const v = d.items[id]
    if (v?.kind !== 'variable') return
    const { about: _a, rules: _r, otherwise: _o, computed: _c, struct: _s, ...rest } = v as Variable & { about?: Id | null; rules?: Rule[]; otherwise?: string; computed?: Expr | null; struct?: WorldVariable['struct'] }
    const base = { ...rest, parent }
    d.items[id] = layer === 'domain' ? { ...base, layer, rules: [], otherwise: '', computed: null } : layer === 'internal' ? { ...base, layer } : { ...base, layer, about: aboutOf(v as Variable) }
  })


