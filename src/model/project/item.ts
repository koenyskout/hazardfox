import type { Id, Item, ProjectData } from '../base/ids'



export interface SavedReview { key: string; p: Record<string, number> }

export interface Project extends ProjectData {
  schema: 2
  meta: { name: string; description: string; author: string; strideEnabled: boolean }
  items: Record<Id, Item>
  /** Saved AI-check results per item (`key` = hash of what was checked); outside undo history. */
  reviews?: Record<Id, SavedReview>
  /** Mentioned tags registry is derived; nothing stored. */
}


