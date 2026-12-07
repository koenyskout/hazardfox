import type { Project } from '../project/item'
import type { Id } from '../base/ids'
import { variablesIn } from '../domain/relations'
import type { Feedback, Information } from './controlStructure'
import { itemsOfKind } from '../project/tree'
import { aboutOf } from '../domain/variable'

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
