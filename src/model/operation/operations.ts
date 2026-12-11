import { itemsOfKind } from '../project/tree'
import { linking } from '../project/index'
import { readRel } from '../domain/relationship'
import { paramSummary } from '../stpa/actionParams'
import { generalisations, isA } from '../domain/relations'
import type { Derived, OpParam } from '../domain/operation'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'
import type { TraceEvent } from '../trace/types'



/** Operations with a parameter of this entity or relationship, in order. */
export const operationsOf = (p: Project, entity: Id): ItemOf<'operation'>[] => itemsOfKind(p, 'operation').filter((o) => o.params.some((x) => x.entity === entity)).sort((a, b) => a.rank - b.rank)
/** Operations an entity inherits from the entities it specialises, with the entity that declares them. */
export const inheritedOperations = (p: Project, entity: Id) => generalisations(p, entity).flatMap((g) => operationsOf(p, g).map((o) => ({ o, from: g })))

/** Parameters and derived instances, all as parameters (a derived one carries its `via`): what rows and conditions may name. */
export const allParams = (o: { params: OpParam[]; derived: Derived[] }): OpParam[] => [...o.params, ...o.derived.map((d): OpParam => ({ name: d.name, entity: d.entity, via: { from: d.from, rel: d.rel } }))]

/** "gate: Gate" or "level: 0–10 mm". */
export const paramText = (p: Project, x: OpParam) => (x.data ? paramSummary(p, { ...x.data, name: x.name || '?' }) : `${x.name || '?'}: ${p.items[x.entity]?.title || '?'}${x.via ? ` (from ${x.via.from} via ${p.items[x.via.rel]?.title || '?'})` : ''}`)

/** "Lower(gate: Gate)" with the parameter types as plain text. */
export const opSignature = (p: Project, o: ItemOf<'operation'>) => `${o.title || 'operation'}(${o.params.map((x) => `${paramText(p, x)}`).join(', ')})`

/** What realizes operation `o`: control actions (commands), feedback and information (sensing, reporting). */
export const realizers = (p: Project, o: Id): (ItemOf<'ca'> | ItemOf<'feedback'> | ItemOf<'information'>)[] => [...linking(p, 'ca', 'operation', o), ...linking(p, 'feedback', 'operation', o), ...linking(p, 'information', 'operation', o)]

/** The control loop's guard on an operation: when it is not spontaneous and only control actions with a formal control algorithm realize it (ideal actuation), those commands with their algorithms (it occurs only where one holds); null: unguarded. */
export function commands(p: Project, o: ItemOf<'operation'>): ItemOf<'ca'>[] | null {
  const by = realizers(p, o.id)
  return !o.spontaneous && by.length && by.every((c) => c.kind === 'ca' && c.algorithm && c.actuation === 'ideal') ? (by as ItemOf<'ca'>[]) : null
}

/** The operation a control action, feedback or information realizes, if it exists. */
export const operationOfCa = (p: Project, ca: Id): ItemOf<'operation'> | null => {
  const c = p.items[ca]
  const o = (c?.kind === 'ca' || c?.kind === 'feedback' || c?.kind === 'information') && c.operation ? p.items[c.operation] : undefined
  return o?.kind === 'operation' ? o : null
}

/** The operation a control action's occurrence is: the realized one for an ideal actuator; none for an explicit one, whose command only asks the actuator to carry it out. */
export const effectOf = (p: Project, ca: Id): ItemOf<'operation'> | null => ((p.items[ca] as ItemOf<'ca'> | undefined)?.actuation === 'explicit' ? null : operationOfCa(p, ca))

/** The operation an event target stands for: the operation itself, or the one a control action with an ideal actuator is. */
export const operationOf = (p: Project, on: Id): ItemOf<'operation'> | null => (p.items[on]?.kind === 'operation' ? (p.items[on] as ItemOf<'operation'>) : effectOf(p, on))

/** Whether a trace event on `e` counts as an occurrence of `target`: the same item, or a control action realizing the target operation. */
export const isOccurrence = (p: Project, e: TraceEvent, target: Id): boolean =>
  e.what === 'occurs' && (e.on === target || (p.items[target]?.kind === 'operation' && effectOf(p, e.on)?.id === target))
export type Op = ItemOf<'operation'>


export function viaError(p: Project, o: Op, x: OpParam): string | null {
  const via = x.via
  if (!via) return null
  const rel = p.items[via.rel], from = allParams(o).find((q) => q.name === via.from)
  if (rel?.kind !== 'relationship' && rel?.kind !== 'variable') return 'the relationship or reference no longer exists'
  if (!from || from === x || from.data || !from.entity || p.items[from.entity]?.kind !== 'entity') return 'it is found from a parameter that is not an instance of an entity'
  if (x.data || p.items[x.entity]?.kind !== 'entity') return 'only an instance of an entity can be found through a relationship or reference'
  if (rel.kind === 'variable') {
    if (rel.type !== 'instance' || !rel.instanceOf) return `${rel.title || 'the variable'} is not a reference`
    if (rel.layer !== 'domain' || !rel.parent || !isA(p, from.entity, rel.parent)) return `${rel.title || 'the reference'} is not a variable of ${p.items[from.entity]?.title || 'the other parameter'}`
    if (!isA(p, rel.instanceOf, x.entity)) return `${rel.title || 'the reference'} refers to ${p.items[rel.instanceOf]?.title || 'another entity'}, not ${p.items[x.entity]?.title || 'this one'}`
    return null
  }
  const fi = rel.ends.findIndex((e) => isA(p, from.entity, e.entity))
  const ti = rel.ends.findIndex((e, i) => i !== fi && isA(p, x.entity, e.entity))
  if (fi < 0 || ti < 0) return `${rel.title || 'the relationship'} does not connect ${p.items[from.entity]?.title || 'the other parameter'} with ${p.items[x.entity]?.title || 'this one'}`
  if (!['1', '0..1'].includes(rel.ends[ti].card)) return `${rel.title || 'the relationship'} may relate several ${p.items[x.entity]?.title || 'instances'} to one ${p.items[from.entity]?.title || 'instance'}`
  return null
}

/** "House of opening". */
export const derivedText = (p: Project, d: Derived) => `${p.items[d.entity]?.title.trim() || '?'} of ${d.from}`
/** What may be derived: for each instance parameter and relationship, the entity at a far end of cardinality 1 / 0..1. */
export function derivedOptions(p: Project, o: ItemOf<'operation'>): { value: string; text: string }[] {
  const title = (id: Id) => p.items[id]?.title.trim() || '?'
  return o.params.filter((q) => q.name && !q.data && p.items[q.entity]?.kind === 'entity').flatMap((q) => [
    ...itemsOfKind(p, 'relationship').flatMap((r) => {
      const fi = r.ends.findIndex((e) => isA(p, q.entity, e.entity))
      return fi < 0 ? [] : r.ends.flatMap((e, ti) => (ti !== fi && ['1', '0..1'].includes(e.card) ? [{ value: `${q.name}|${r.id}|${e.entity}`, text: `${title(e.entity)} of ${q.name} (${readRel(r, r.ends.map((_, i) => (i === fi ? q.name : title(r.ends[i].entity))))})` }] : []))
    }),
    // references: a variable of the instance whose value is an instance
    ...itemsOfKind(p, 'variable').flatMap((v) => (v.layer === 'domain' && v.type === 'instance' && v.instanceOf && v.parent && isA(p, q.entity, v.parent) ? [{ value: `${q.name}|${v.id}|${v.instanceOf}`, text: `${title(v.instanceOf)} of ${q.name} (its ${v.title || 'reference'})` }] : [])),
  ])
}
/** A free name for a derived instance of `entity`: the entity's title in lower camel case. */
export function newDerivedName(p: Project, o: ItemOf<'operation'>, entity: Id<'entity'>): string {
  const taken = new Set([...o.params, ...o.derived].map((q) => q.name))
  const base = (p.items[entity]?.title.trim() || 'x').replace(/\W+/g, '').replace(/^./, (c) => c.toLowerCase()) || 'x'
  let name = base, k = 2
  while (taken.has(name)) name = base + k++
  return name
}



