import type { FileStore } from './fileStore'

/** A `FileStore` in memory (tests, hosts without files): "opens" what `files` holds, saves back into it. */
export function memoryFiles(files: Record<string, string> = {}): FileStore & { files: Record<string, string>; autosave: { text: string; fileName: string | null } | null; delivered: string[] } {
  const s = {
    files, autosave: null as { text: string; fileName: string | null } | null, delivered: [] as string[], inPlace: true,
    async open() { const name = Object.keys(files)[0]; if (!name) throw new Error('No file'); return { text: files[name], name, ref: name } },
    async save(text: string, suggestedName: string, ref: unknown) { const name = (ref as string | null) ?? suggestedName; files[name] = text; return { name, ref: name } },
    deliver(name: string) { s.delivered.push(name) },
    async putAutosave(text: string, fileName: string | null) { s.autosave = { text, fileName } },
    async getAutosave() { return s.autosave },
  }
  return s
}
