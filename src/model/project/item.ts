import { Id, Item } from '../base/ids'
import type { EnumType, RangeType, StructType, SymbolicType } from '../domain/typeSpec'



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


