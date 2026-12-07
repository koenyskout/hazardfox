import { type FileStore, provideFileStore } from './fileStore'

/** File System Access API pickers (Chromium only, not in the DOM typings). */
interface PickerOptions { types: { description: string; accept: Record<string, string[]> }[]; suggestedName?: string }
interface Pickers {
  showOpenFilePicker(o: PickerOptions): Promise<FileSystemFileHandle[]>
  showSaveFilePicker(o: PickerOptions): Promise<FileSystemFileHandle>
}
const pickers = 'showOpenFilePicker' in window ? (window as unknown as Pickers) : null

const DB = 'hazardfox'
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('kv')
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}
async function kv<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb()
  return new Promise((res, rej) => {
    const rq = f(db.transaction('kv', mode).objectStore('kv'))
    rq.onsuccess = () => res(rq.result)
    rq.onerror = () => rej(rq.error)
  })
}

const jsonType = [{ description: 'HazardFox project', accept: { 'application/json': ['.hazardfox.json', '.json'] } }]

function pickFile(accept: string): Promise<File> {
  return new Promise((res, rej) => {
    const i = document.createElement('input')
    i.type = 'file'
    i.accept = accept
    i.onchange = () => (i.files?.[0] ? res(i.files[0]) : rej(new Error('No file')))
    i.click()
  })
}

function download(name: string, data: Blob | string, type = 'application/json') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** The browser's files: File System Access API where there is one (open/save in place), else upload/download; autosave in IndexedDB. */
export const browserFiles: FileStore = {
  inPlace: !!pickers,
  async open() {
    if (pickers) {
      const [h] = await pickers.showOpenFilePicker({ types: jsonType })
      const f = await h.getFile()
      return { text: await f.text(), name: f.name, ref: h }
    }
    const f = await pickFile('.json,application/json')
    return { text: await f.text(), name: f.name, ref: null }
  },
  async save(text, suggestedName, ref) {
    if (!pickers) { download(suggestedName, text); return { name: suggestedName, ref: null } }
    const h = (ref as FileSystemFileHandle | null) ?? (await pickers.showSaveFilePicker({ suggestedName, types: jsonType }))
    const wr = await h.createWritable()
    await wr.write(text)
    await wr.close()
    return { name: h.name, ref: h }
  },
  deliver: download,
  putAutosave: (text, fileName) => kv('readwrite', (s) => s.put({ text, fileName, at: Date.now() }, 'autosave')).then(() => {}, () => {}),
  async getAutosave() {
    try {
      const v = await kv<{ text: string; fileName: string | null } | undefined>('readonly', (s) => s.get('autosave'))
      return v ?? null
    } catch { return null }
  },
}

provideFileStore(browserFiles)
