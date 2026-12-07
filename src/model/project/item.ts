import type { Id, ProjectBase } from '../base/ids'



export interface SavedReview { key: string; p: Record<string, number> }

export interface Project extends ProjectBase {
  schema: 2
  meta: { name: string; description: string; author: string; strideEnabled: boolean }
  /** Saved AI-check results per item (`key` = hash of what was checked); outside undo history. */
  reviews?: Record<Id, SavedReview>
  /** Mentioned tags registry is derived; nothing stored. */
}


