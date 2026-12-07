import { produce } from 'immer'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'
import { variablesIn } from '../domain/relations'
import type { Feedback, Information } from './controlStructure'
import { itemsOfKind } from '../project/tree'
import { aboutOf, type Rule, type Variable, type VariableLayer, type WorldVariable } from '../domain/variable'
import { variableName } from '../domain/names'
import { createItem } from '../project/edit'
import type { Expr } from '../expr/ast'
import { partsOf, wholesOf } from '../domain/refinement'



/** Process model of a controller. */
export const beliefsOf = (p: Project, node: Id<'node'>) => variablesIn(p, 'belief', node)

/** Observations carried by a feedback or by other information. */
export const signalsOf = (p: Project, fb: Id<'feedback' | 'information'>) => variablesIn(p, 'signal', fb)

/** Feedback and other information arriving at a node: both carry signals that update its beliefs. */
export const feedbackInto = (p: Project, node: Id<'node'>): (Feedback | Information)[] => [...itemsOfKind(p, 'feedback'), ...itemsOfKind(p, 'information')].filter((f) => f.to === node)

/** Signals a node receives. */
export const signalsInto = (p: Project, node: Id<'node'>) => feedbackInto(p, node).flatMap((f) => signalsOf(p, f.id))

/** Beliefs of a controller about a world variable. */
export const beliefsAbout = (p: Project, node: Id<'node'>, world: Id<'variable'>) => beliefsOf(p, node).filter((b) => aboutOf(b) === world)

/** Non-world variables a control action to `node` can change: its internal state and beliefs. */
export const affectable = (p: Project, node: Id) => (p.items[node]?.kind === 'node' ? [...variablesIn(p, 'internal', node), ...beliefsOf(p, node)] : [])

/** Control actions that affect (control) a world variable. */
export const controlledBy = (p: Project, world: Id<'variable'>) => itemsOfKind(p, 'ca').filter((c) => c.affects.includes(world))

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
