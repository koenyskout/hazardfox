import { emptyProject, relEnds } from '../core/create'
import { createItem, updateItem } from '../core/ops'
import { syncParts } from '../core/parts'
import type { Id, ItemOf, Kind, NodeRole, Patch, Project } from '../core/types'

export type Init<K extends Kind> = Patch<K> & { operations?: string[] }

type Without<T, F extends PropertyKey> = T extends unknown ? Omit<T, F> : never
/** The init of kind K without the fields a typed builder method takes as positional arguments. */
export type Rest<K extends Kind, F extends PropertyKey = 'title'> = Without<Init<K>, F>
const many = <T,>(x: T | T[]): T[] => (Array.isArray(x) ? x : [x])

export type Add = <K extends Kind>(kind: K, init?: Init<K>) => Id<K>

/** Build a project item by item (examples, tests): `add` creates an item and returns its id. */
export type Builder = ReturnType<typeof projectBuilder>

export function projectBuilder(meta: Partial<Project['meta']> = {}) {
  let project: Project = emptyProject()
  project.meta = { ...project.meta, ...meta }
  const add: Add = (kind, init) => {
    const { operations, ...rest } = (init ?? {}) as { operations?: string[] }
    const r = createItem(project, kind, rest as Patch<typeof kind>)
    project = r.project
    // Shorthand: an entity's `operations` names become operations with one parameter of that entity.
    const own = project.items[r.id]
    for (const name of operations ?? []) project = createItem(project, 'operation', { title: name, params: [{ name: own.title.trim().split(/\s+/).pop()!.toLowerCase(), entity: r.id as Id<'entity'> }] }).project
    project = syncParts(project)
    return r.id as Id<typeof kind>
  }
  const set = (id: Id, patch: Patch | ((p: Project) => Patch)) => { project = syncParts(updateItem(project, id, typeof patch === 'function' ? patch(project) : patch)) }
  const update = (fn: (p: Project) => Project) => { project = syncParts(fn(project)) }
  // Typed shorthands for the common kinds: the identifying fields are positional, the rest is an optional init.
  const loss = (title: string, init: Rest<'loss'> = {}) => add('loss', { title, ...init })
  const hazard = (title: string, losses: Id<'loss'>[] = [], init: Rest<'hazard', 'title' | 'lossLinks'> = {}) => add('hazard', { title, lossLinks: losses, ...init })
  const constraint = (title: string, hazards: Id<'hazard'> | Id<'hazard'>[], init: Rest<'constraint', 'title' | 'hazards'> = {}) => add('constraint', { title, hazards: many(hazards), ...init })
  type Src = ItemOf<'requirement'>['sources'][number]
  const requirement = (title: string, sources: Src | Src[], init: Rest<'requirement', 'title' | 'sources'> = {}) => add('requirement', { title, sources: many(sources), type: 'requirement', ...init })
  const mitigation = (title: string, sources: Src | Src[], init: Rest<'requirement', 'title' | 'sources' | 'type'> = {}) => add('requirement', { title, sources: many(sources), ...init, type: 'mitigation' })
  const relationship = (title: string, from: Id<'entity'>, to: Id<'entity'>, fromCard = '1', toCard = '1', init: Rest<'relationship', 'title' | 'ends'> = {}) => add('relationship', { title, ends: relEnds(from, to, fromCard, toCard), ...init })
  const node = (title: string, role: NodeRole, init: Rest<'node', 'title' | 'role'> = {}) => add('node', { title, role, ...init })
  const ca = (title: string, from: Id<'node'>, to: Id<'node'>, init: Rest<'ca', 'title' | 'from' | 'to'> = {}) => add('ca', { title, from, to, ...init })
  const uca = (ca: Id<'ca'>, guide: ItemOf<'uca'>['guide'], init: Rest<'uca', 'ca' | 'guide'> = {}) => add('uca', { ca, guide, ...init })
  const entity = (title: string, init: Rest<'entity'> = {}) => add('entity', { title, ...init })
  const variable = (parent: Id, title: string, init: Rest<'variable', 'parent' | 'title'> = {}) => add('variable', { parent, title, ...init } as Init<'variable'>)
  const assumption = (title: string, init: Rest<'assumption'> = {}) => add('assumption', { title, ...init })
  const definition = (title: string, init: Rest<'definition'> = {}) => add('definition', { title, ...init })
  const information = (title: string, from: Id<'node'>, to: Id<'node'>, init: Rest<'information', 'title' | 'from' | 'to'> = {}) => add('information', { title, from, to, ...init })
  const operation = (title: string, init: Rest<'operation'> = {}) => add('operation', { title, ...init })
  const feedback = (title: string, from: Id<'node'>, to: Id<'node'>, init: Rest<'feedback', 'title' | 'from' | 'to'> = {}) => add('feedback', { title, from, to, ...init })
  const caScenario = (ca: Id<'ca'>, hazards: Id<'hazard'>[], title: string, init: Rest<'scenario', 'ca' | 'hazards' | 'title' | 'scenarioType'> = {}) => add('scenario', { scenarioType: 'ca', ca, hazards, title, ...init } as Init<'scenario'>)
  const scenario = (uca: Id<'uca'>, title: string, init: Rest<'scenario', 'uca' | 'title' | 'scenarioType'> = {}) => add('scenario', { uca, title, ...init } as Init<'scenario'>)
  return { add, loss, hazard, constraint, requirement, mitigation, relationship, node, ca, uca, scenario, caScenario, entity, variable, operation, feedback, assumption, definition, information, set, update, get project() { return project } }
}
