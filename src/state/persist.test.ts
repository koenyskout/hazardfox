import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { provideFileStore } from './fileStore'
import { memoryFiles } from './memoryFiles'
import { openProject, restoreAutosave, saveProject } from './persist'
import { getFlag, getJson, setFlag, setJson, setSettingsStorage } from './settings'
import { useStore } from './store'
import { emptyProject } from '../model/project/create'

describe('files and settings behind their interfaces', () => {
  beforeEach(() => useStore.getState().load(emptyProject(), null))
  afterEach(() => { provideFileStore(null); setSettingsStorage(null) })
  it('save then open round-trips through the injected store, in place the second time', async () => {
    const fs = memoryFiles()
    provideFileStore(fs)
    useStore.getState().commit((p) => ({ ...p, meta: { ...p.meta, name: 'My analysis' } }))
    await saveProject()
    expect(Object.keys(fs.files)).toEqual(['My_analysis.hazardfox.json'])
    expect(useStore.getState().dirty).toBe(false)
    useStore.getState().load(emptyProject(), null)
    await openProject()
    expect(useStore.getState().project.meta.name).toBe('My analysis')
    expect(useStore.getState().fileName).toBe('My_analysis.hazardfox.json')
    await saveProject()
    expect(Object.keys(fs.files)).toHaveLength(1)
  })
  it('restores the autosave, none when empty', async () => {
    const fs = memoryFiles()
    provideFileStore(fs)
    expect(await restoreAutosave()).toBeNull()
    fs.autosave = { text: (await (async () => { await saveProject(); return Object.values(fs.files)[0] })()), fileName: 'x.json' }
    expect((await restoreAutosave())?.fileName).toBe('x.json')
  })
  it('settings go through the injected storage', () => {
    const m = new Map<string, string>()
    setSettingsStorage({ get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) })
    expect(getFlag('devices', true)).toBe(true)
    setFlag('devices', false)
    expect(m.get('hazardfox.devices')).toBe('0')
    setJson('decision', { model: 'm' })
    expect(getJson('decision', { model: 'd1', writer: 'w' })).toEqual({ model: 'm', writer: 'w' })
  })
})
