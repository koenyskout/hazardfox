import { emptyProject } from '../../project/create'
import { relEnds } from '../../domain/relationship'
import { createItem, updateItem } from '../../project/edit'
import { itemsOfKind } from '../../project/tree'
import { addBelief, addSignal } from '../../stpa/processModel'
import { predicateOf } from '../../domain/relations'
import { syncParts } from '../../domain/parts'
import type { Id, ItemOf, Kind, Patch } from '../../base/ids'
import type { Project } from '../../project/item'
import type { NodeRole } from '../../stpa/controlStructure'



export type Init<K extends Kind> = Patch<K> & { operations?: string[] }

type Without<T, F extends PropertyKey> = T extends unknown ? Omit<T, F> : never
/** The init of kind K without the fields a typed builder method takes as positional arguments. */
export type Rest<K extends Kind, F extends PropertyKey = 'title'> = Without<Init<K>, F>
const many = <T,>(x: T | T[]): T[] => (Array.isArray(x) ? x : [x])

export type Add = <K extends Kind>(kind: K, init?: Init<K>) => Id<K>

/** Build a project item by item (examples, tests): `add` creates an item and returns its id. */
export type Builder = ReturnType<typeof projectBuilder>

/**
 * `from` continues an existing project (formalizers); `reuse` makes `add` return the existing item of the same kind, title and
 * parent (and layer, for variables) instead of creating a duplicate (filling the fields it leaves unset), so a formalizer may run over a partly formalized project.
 */
export function projectBuilder(meta: Partial<Project['meta']> = {}, opts: { from?: Project; reuse?: boolean } = {}) {
  let project: Project = opts.from ?? emptyProject()
  if (Object.keys(meta).length) project = { ...project, meta: { ...project.meta, ...meta } }
  const add: Add = (kind, init) => {
    if (opts.reuse) {
      const i = (init ?? {}) as { title?: string; parent?: Id | null; layer?: string }
      const have = itemsOfKind(project, kind).find((x) => (x as { title: string }).title === i.title && ((x as { parent?: Id | null }).parent ?? null) === (i.parent ?? null) && (kind !== 'variable' || (x as { layer: string }).layer === (i.layer ?? 'domain')))
      if (have) {
        // fill what the existing item leaves unset (empty text, list, no link, false), never overwrite
        const cur = have as unknown as Record<string, unknown>
        const unset = (v: unknown) => v == null || v === '' || v === false || (Array.isArray(v) && !v.length)
        const fill = Object.fromEntries(Object.entries(init ?? {}).filter(([k, v]) => k !== 'operations' && unset(cur[k]) && !unset(v)))
        if (Object.keys(fill).length) project = syncParts(updateItem(project, have.id, fill as Patch))
        return have.id as Id<typeof kind>
      }
    }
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
  /** An existing item by title (a string: exact) or by predicate; throws when there is none. */
  const find = <K extends Kind>(kind: K, test: string | ((it: ItemOf<K>) => boolean)): Id<K> => {
    const it = itemsOfKind(project, kind).find((x) => (typeof test === 'string' ? (x as { title: string }).title === test : test(x as ItemOf<K>)))
    if (!it) throw new Error(`${kind} ${typeof test === 'string' ? `"${test}" ` : ''}not found`)
    return it.id as Id<K>
  }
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
  const boolean = (parent: Id, title: string, init: Rest<'variable', 'parent' | 'title' | 'type'> = {}) => variable(parent, title, { type: 'boolean', ...init })
  const enumeration = (parent: Id, title: string, states: string[], init: Rest<'variable', 'parent' | 'title' | 'type' | 'states'> = {}) => variable(parent, title, { states, ...init })
  /** A non-negative range variable (min 0, no max unless given). */
  const range = (parent: Id, title: string, unit: string, init: Rest<'variable', 'parent' | 'title' | 'type' | 'unit'> = {}) => variable(parent, title, { type: 'range', unit, min: 0, max: null, ...init })
  /** A signal on feedback/information about a world variable (the receiving controller gets a belief too); `init` edits the new variable. */
  const signal = (carrier: Id<'feedback' | 'information'>, world: Id<'variable'>, init: Rest<'variable', 'parent' | 'about'> = {}) => {
    let id = '' as Id<'variable'>
    update((p) => { const r = addSignal(p, carrier, world); id = r.id; return r.project })
    if (id && Object.keys(init).length) set(id, init as Patch<'variable'>)
    return id
  }
  /** A controller's belief about a world variable (once); `init` edits it. */
  const belief = (node: Id<'node'>, world: Id<'variable'>, init: Rest<'variable', 'parent' | 'about'> = {}) => {
    let id = '' as Id<'variable'>
    update((p) => { const r = addBelief(p, node, world); id = r.id; return r.project })
    if (id && Object.keys(init).length) set(id, init as Patch<'variable'>)
    return id
  }
  /** The boolean world variable that says whether a relationship holds. */
  const predicate = (rel: Id<'relationship'>) => predicateOf(project, rel)!.id
  const scenario = (uca: Id<'uca'>, title: string, init: Rest<'scenario', 'uca' | 'title' | 'scenarioType'> = {}) => add('scenario', { uca, title, ...init } as Init<'scenario'>)
  return { add, find, boolean, enumeration, range, signal, belief, predicate, loss, hazard, constraint, requirement, mitigation, relationship, node, ca, uca, scenario, caScenario, entity, variable, operation, feedback, assumption, definition, information, set, update, get project() { return project } }
}


