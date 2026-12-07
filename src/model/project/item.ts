import { Id, Kind } from '../base/ids'
import { Constraint, ControlAction, CsNode, Feedback, Hazard, Information, Loss, Requirement, Scenario, Uca } from '../stpa/types'
import { Assumption, Definition, Entity, EnumType, Operation, RangeType, Relationship, StructType, SymbolicType, Variable } from '../domain/types'

export type Item =
  | Loss
  | Hazard
  | Constraint
  | Requirement
  | Assumption
  | Entity
  | Operation
  | Definition
  | Relationship
  | Variable
  | CsNode
  | ControlAction
  | Feedback
  | Information
  | Uca
  | Scenario

/** Compile-time check: the `Item` union and `KINDS` list the same kinds. */
export const KINDS_MATCH: [Item['kind']] extends [Kind] ? ([Kind] extends [Item['kind']] ? true : never) : never = true
export type ItemOf<K extends Kind> = Extract<Item, { kind: K }>
/** Changeable fields of an item of kind K (distributes over unions of kinds). */
export type Patch<K extends Kind = Kind> = K extends Kind ? ItemOf<K> extends infer I ? I extends unknown ? Partial<Omit<I, 'id' | 'kind'>> : never : never : never

export interface SavedReview { key: string; p: Record<string, number> }

export interface Project {
  schema: 2
  meta: { name: string; description: string; author: string; strideEnabled: boolean }
  items: Record<Id, Item>
  /** Saved AI-check results per item (`key` = hash of what was checked); outside undo history. */
  reviews?: Record<Id, SavedReview>
  /** Named numeric types (min / max / unit) that range variables can share. */
  rangeTypes?: Record<string, RangeType>
  /** Named reusable state lists for enum variables */
  enumTypes?: Record<string, EnumType>
  /** Named opaque types (ordered / unique / …) for symbolic variables */
  symbolicTypes?: Record<string, SymbolicType>
  /** Named composite types that can be applied to entities and relationships */
  structTypes?: Record<string, StructType>
  /** Mentioned tags registry is derived; nothing stored. */
}
