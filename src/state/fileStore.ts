/** Where project files come from and go to. The store opaquely remembers what it needs to save in place (`FileRef`). */
export type FileRef = unknown
export interface OpenedFile { text: string; name: string; ref: FileRef | null }

export interface FileStore {
  /** Whether saving writes in place (else it downloads). */
  inPlace: boolean
  open(): Promise<OpenedFile>
  /** Writes `text`; `ref` is the file to overwrite (null: ask where). Returns the saved file's name and reference. */
  save(text: string, suggestedName: string, ref: FileRef | null): Promise<{ name: string; ref: FileRef | null }>
  /** Hands a generated file (an export) to the user. */
  deliver(name: string, data: Blob | string, type?: string): void
  /** The crash-safety copy kept without asking the user. */
  putAutosave(text: string, fileName: string | null): Promise<void>
  getAutosave(): Promise<{ text: string; fileName: string | null } | null>
}

let current: FileStore | null = null
/** Provides the store (the browser one at startup, a fake in tests). */
export const provideFileStore = (s: FileStore | null) => void (current = s)
export const fileStore = (): FileStore => {
  if (!current) throw new Error('No file store provided')
  return current
}
