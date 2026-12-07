import { itemsOfKind } from '../project/tree'
import { aboutOf, isWorld, structOf, type Variable, type VariableLayer } from '../domain/variable'
import type { RelEnd } from '../domain/relationship'
import type { Feedback, Information } from '../stpa/controlStructure'
import type { Id, Item } from '../base/ids'
import type { Project } from '../project/item'



/** Relations of the formalization (world variable v, signal o, belief v̂, internal q) between the variables of a project. */

export const variablesIn = (p: Project, layer: VariableLayer, owner?: Id | null) =>
  itemsOfKind(p, 'variable').filter((v) => v.layer === layer && (owner === undefined || v.parent === owner)).sort((a, b) => a.rank - b.rank)

/** All world variables (layer `domain`), unordered. */
export const worldVariables = (p: Project) => itemsOfKind(p, 'variable').filter(isWorld)

/** The entities `e` specialises, nearest first: the chain of parents while each link is a specialisation (is-a). */
export function generalisations(p: Project, e: Id): Id[] {
  const out: Id[] = []
  let c = p.items[e]
  while (c?.kind === 'entity' && c.relation === 'specialisation' && c.parent && !out.includes(c.parent) && c.parent !== e) { out.push(c.parent); c = p.items[c.parent] }
  return out
}
/** Whether an instance of `e` is also an instance of `g` (same entity, or `g` is a generalisation of `e`). */
export const isA = (p: Project, e: Id, g: Id) => e === g || generalisations(p, e).includes(g)
/** Whether two entities can stand for the same instance (one is a specialisation of the other). */
export const sameInstance = (p: Project, a: Id | null, b: Id | null) => a === b || (!!a && !!b && (isA(p, a, b) || isA(p, b, a)))
/** The world variables of an entity: own, then inherited ones (nearest generalisation first) with the entity that declares them. */
export const attributesOf = (p: Project, e: Id): { v: Variable; from: Id; inherited: boolean }[] =>
  [e, ...generalisations(p, e)].flatMap((g) => variablesIn(p, 'domain', g).map((v) => ({ v, from: g, inherited: g !== e })))

/** Process model of a controller. */
export const beliefsOf = (p: Project, node: Id<'node'>) => variablesIn(p, 'belief', node)
/** Observations carried by a feedback or by other information. */
export const signalsOf = (p: Project, fb: Id<'feedback' | 'information'>) => variablesIn(p, 'signal', fb)

/** Feedback and other information arriving at a node: both carry signals that update its beliefs. */
export const feedbackInto = (p: Project, node: Id<'node'>): (Feedback | Information)[] => [...itemsOfKind(p, 'feedback'), ...itemsOfKind(p, 'information')].filter((f) => f.to === node)
/** Signals a node receives. */
export const signalsInto = (p: Project, node: Id<'node'>) => feedbackInto(p, node).flatMap((f) => signalsOf(p, f.id))

/** The world variable a signal or belief is about (itself for world variables). */
export const worldOf = (p: Project, v: Variable): Variable | null => {
  if (v.layer === 'domain') return v
  const a = aboutOf(v) ? p.items[aboutOf(v)!] : null
  return a?.kind === 'variable' ? a : null
}

/** The predicate of a relationship: the untitled boolean world variable that says whether R(from, to) holds. */
export const predicateOf = (p: Project, rel: Id) => variablesIn(p, 'domain', rel).find((v) => v.type === 'boolean' && !v.title.trim()) ?? null
export const isPredicate = (p: Project, v: Variable) => p.items[v.parent ?? '']?.kind === 'relationship' && predicateOf(p, v.parent!)?.id === v.id

/** Beliefs of a controller about a world variable. */
export const beliefsAbout = (p: Project, node: Id<'node'>, world: Id<'variable'>) => beliefsOf(p, node).filter((b) => aboutOf(b) === world)

/** Non-world variables a control action to `node` can change: its internal state and beliefs. */
export const affectable = (p: Project, node: Id) => (p.items[node]?.kind === 'node' ? [...variablesIn(p, 'internal', node), ...beliefsOf(p, node)] : [])

/** Control actions that affect (control) a world variable. */
export const controlledBy = (p: Project, world: Id<'variable'>) => itemsOfKind(p, 'ca').filter((c) => c.affects.includes(world))

/** The groups a struct-generated variable sits under: the instance name, then the nested struct fields (`motion.position.x` → motion, position). */
export const structPath = (v: Variable): string[] => (isWorld(v) && v.struct ? [v.struct.name, ...v.struct.path.split('.').slice(0, -1)] : [])
/** Keeps order, but gathers (in field order) the variables of one struct instance (after the plain ones) so that they can be shown grouped. */
export function clusterStructs<T extends Variable>(vars: T[]): T[] {
  const ids = [...new Set(vars.filter((v) => structOf(v)).map((v) => structOf(v)!.id))]
  return [...vars.filter((v) => !structOf(v)), ...ids.flatMap((id) => vars.filter((v) => structOf(v)?.id === id).sort((a, b) => a.rank - b.rank))]
}

/** Whether an entity has several instances; a specialisation of a many-instance entity does too. */
export function manyEntity(p: Project, id: Id): boolean {
  const seen = new Set<Id>()
  let x: Item | undefined = p.items[id]
  while (x?.kind === 'entity' && !seen.has(x.id)) { if (x.many) return true; seen.add(x.id); x = x.relation === 'specialisation' && x.parent ? p.items[x.parent] : undefined }
  return false
}

export function endsOf(p: Project, v: Variable): VarEnd[] {
  const o = v.layer === 'domain' && v.parent ? p.items[v.parent] : null
  if (o?.kind === 'entity') return [{ entity: o.id, many: manyEntity(p, o.id) }]
  return o?.kind === 'relationship' ? o.ends.map((e) => ({ entity: e.entity, many: p.items[e.entity]?.kind === 'entity' && manyEnd(p, e) })) : []
}

/** The ends that can be named or quantified, with their index. */
export const manyEndsOf = (p: Project, v: Variable): (VarEnd & { end: number })[] => endsOf(p, v).flatMap((e, end) => (e.many ? [{ ...e, end }] : []))

/** Whether a world variable describes several instances: some of its ends is `many`. */
export const isMany = (p: Project, v: Variable): boolean => endsOf(p, v).some((e) => e.many)

/** One end of what a world variable is about: an entity variable has one, a relationship variable one per relationship end (same index). `many`: it ranges over several instances. */
interface VarEnd { entity: Id; many: boolean }

/** Whether an end of a relationship ranges over several instances: its entity is `many` or its cardinality says so. */
export const manyEnd = (p: Project, e: RelEnd): boolean => manyEntity(p, e.entity) || e.card === '*' || e.card === '1..*'


