import { fileStore } from './fileStore'
import { useStore } from './store'
import { deserialize, serialize } from '../model/project/serialize'
import type { Project } from '../model/project/item'

/** Hands a generated file (an export) to the user. */
export const download = (name: string, data: Blob | string, type?: string) => fileStore().deliver(name, data, type)
/** Whether Save writes in place (Ctrl+S) rather than downloads. */
export const savesInPlace = () => fileStore().inPlace

export async function restoreAutosave(): Promise<{ project: Project; fileName: string | null } | null> {
  try {
    const v = await fileStore().getAutosave()
    return v ? { project: deserialize(v.text), fileName: v.fileName } : null
  } catch {
    return null
  }
}

export async function openProject() {
  const f = await fileStore().open()
  useStore.getState().load(deserialize(f.text), f.name, f.ref)
}

export async function saveProject(as = false) {
  const s = useStore.getState()
  const suggested = (s.project.meta.name || 'analysis').replace(/[^\w.-]+/g, '_') + '.hazardfox.json'
  const saved = await fileStore().save(serialize(s.project), s.fileName ?? suggested, as ? null : s.fileHandle)
  s.setFile(saved.name, saved.ref)
  useStore.getState().markSaved()
}

/** Wire autosave (debounced) and leave-page protection. */
export function startAutosave() {
  let t: ReturnType<typeof setTimeout> | undefined
  useStore.subscribe((s, prev) => {
    if (s.project === prev.project) return
    clearTimeout(t)
    t = setTimeout(() => void fileStore().putAutosave(serialize(s.project), s.fileName), 400)
  })
  window.addEventListener('beforeunload', (e) => {
    if (useStore.getState().dirty) e.preventDefault()
  })
}
