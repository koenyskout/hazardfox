import { Base, defineKind, Id } from '../base/ids'
import { Offset } from '../base/geometry'

/** Domain model entity (tree: a child may be a specialisation or part of its parent, or just grouped under it). Its attributes are its world variables V(e). */
export interface Entity extends Base<'entity', Id<'entity'>> {
  kind: 'entity'
  /** How this entity relates to its parent (see `EntityRelation`); ignored for a root entity. */
  relation: EntityRelation
  /** Several instances of this entity exist (e.g. trains); conditions on its variables then say for which instances they hold. false = one instance. */
  many: boolean
  /** `permanent` (default): its instances are there all the time. `created`: operations create them (a `new` parameter) and may delete them (`delete x`); quantifiers range over the ones that exist. Specialisations follow their generalisation. */
  lifecycle: Lifecycle
  /** Manual layout nudge in the domain diagram, relative offset applied on top of the auto layout */
  nudge: Offset | null
}

/** Predefined multiplicities of a relationship end (`*` = zero or more); other text from older files is kept as is. */
export const CARDINALITIES = ['1', '0..1', '*', '1..*'] as const

/** Whether an entity's instances are there all the time or are created (and maybe deleted) by operations. */
export const LIFECYCLES = ['permanent', 'created'] as const
export type Lifecycle = (typeof LIFECYCLES)[number]
export const LIFECYCLE_TEXT: Record<Lifecycle, string> = { permanent: 'are there all the time', created: 'are created (and maybe deleted) by operations' }

/** What a child entity is to its parent: a `specialisation` (is-a: it inherits the parent's attributes and operations) or a `part` (part-of: composition). Meaningful only for a nested entity; default `specialisation`. */
const ENTITY_RELATIONS = ['specialisation', 'part'] as const

export type EntityRelation = (typeof ENTITY_RELATIONS)[number]

declare module '../base/ids' {
  interface ItemKinds { entity: Entity }
}

defineKind<'entity'>({ kind: 'entity', name: 'Entity', enums: { relation: ENTITY_RELATIONS, lifecycle: LIFECYCLES }, tree: true, prefix: 'E', defaults: () => ({ nudge: null, relation: 'specialisation', many: false, lifecycle: 'permanent' }) })
