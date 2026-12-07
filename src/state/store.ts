import { freeze } from 'immer'
import { create } from 'zustand'
import type { FileRef } from './fileStore'
import { syncParts } from '../model/domain/parts'
import { emptyProject } from '../model/project/create'
import type { Id } from '../model/base/ids'
import type { Project, SavedReview } from '../model/project/item'


const MAX_HISTORY = 200

export type View =
  | 'welcome'
  | 'review'
  | 'overview'
  | 'step1'
  | 'domain'
  | 'structure'
  | 'ucas'
  | 'scenarios'
  | 'requirements'
  | 'trace'
  | 'validation'
  | 'export'

interface State {
  project: Project
  past: Project[]
  future: Project[]
  dirty: boolean
  fileName: string | null
  fileHandle: FileRef | null
  view: View
  selected: Id | null
  paletteOpen: boolean
  /** Edit dialogs, innermost last: one opened from another returns to it when closed. */
  editing: Id[]
  lastKey: string
  lastAt: number

  /** Apply a project transformation as one undo step (same `key` within 1.2s coalesces). */
  commit: (fn: (p: Project) => Project, key?: string) => void
  /** Store AI-check results; not an undo step, but the project counts as changed. */
  saveReviews: (r: Record<Id, SavedReview>) => void
  undo: () => void
  /** Go back to an earlier state (the undo stack as it was then), e.g. when a dialog is cancelled. */
  restore: (snap: { project: Project; past: Project[] }) => void
  redo: () => void
  load: (p: Project, fileName: string | null, handle?: FileRef | null, markDirty?: boolean) => void
  setFile: (name: string | null, handle: FileRef | null) => void
  markSaved: () => void
  setView: (v: View) => void
  select: (id: Id | null) => void
  goto: (view: View, id: Id | null) => void
  setPalette: (o: boolean) => void
  openEditor: (id: Id) => void
  closeEditor: () => void
}

export const useStore = create<State>((set, get) => ({
  project: freeze(emptyProject(), true),
  past: [],
  future: [],
  dirty: false,
  fileName: null,
  fileHandle: null,
  view: 'welcome',
  selected: null,
  paletteOpen: false,
  editing: [],
  lastKey: '',
  lastAt: 0,

  commit(fn, key = '') {
    const s = get()
    const next = syncParts(fn(s.project))
    if (next === s.project) return
    const now = Date.now()
    const coalesce = key !== '' && key === s.lastKey && now - s.lastAt < 1200
    set({
      project: next,
      past: coalesce ? s.past : [...s.past, s.project].slice(-MAX_HISTORY),
      future: [],
      dirty: true,
      lastKey: key,
      lastAt: now,
    })
  },
  saveReviews(r) {
    const s = get()
    const reviews = Object.fromEntries(Object.entries({ ...s.project.reviews, ...r }).filter(([id]) => s.project.items[id]))
    set({ project: { ...s.project, reviews }, dirty: true })
  },
  restore(snap) {
    const s = get()
    set({ project: { ...snap.project, reviews: s.project.reviews }, past: snap.past, future: [], dirty: true, lastKey: '' })
  },
  undo() {
    const s = get()
    const prev = s.past[s.past.length - 1]
    if (!prev) return
    set({ project: { ...prev, reviews: s.project.reviews }, past: s.past.slice(0, -1), future: [s.project, ...s.future], dirty: true, lastKey: '' })
  },
  redo() {
    const s = get()
    const [next, ...rest] = s.future
    if (!next) return
    set({ project: { ...next, reviews: s.project.reviews }, past: [...s.past, s.project], future: rest, dirty: true, lastKey: '' })
  },
  load(p, fileName, handle = null, markDirty = false) {
    set((s) => ({ project: freeze(p, true), past: [], future: [], dirty: markDirty, fileName, fileHandle: handle, selected: null, lastKey: '', view: s.view === 'welcome' ? 'overview' : s.view }))
  },
  setFile: (fileName, fileHandle) => set({ fileName, fileHandle }),
  markSaved: () => set({ dirty: false }),
  setView: (view) => set((s) => ({ view, selected: view === s.view ? s.selected : null })),
  select: (selected) => set({ selected }),
  goto: (view, selected) => set({ view, selected }),
  setPalette: (paletteOpen) => set({ paletteOpen }),
  openEditor: (id) => set((s) => (s.editing[s.editing.length - 1] === id ? s : { editing: [...s.editing, id] })),
  closeEditor: () => set((s) => ({ editing: s.editing.slice(0, -1) })),
}))

