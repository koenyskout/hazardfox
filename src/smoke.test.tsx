// @vitest-environment jsdom
import { act } from 'react'
import { provideFileStore } from './state/fileStore'
import { memoryFiles } from './state/memoryFiles'
import { createRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from './App'
import { buildDocx } from './export/docx'
import { defaultOptions } from './export/tables'
import { buildHtml } from './export/html'
import { buildXlsx } from './export/xlsx'
import { exampleProject } from './model/examples/projects/pumpExample'
import { loadExample } from './model/examples/load'
import { deserialize, serialize } from './model/project/serialize'
import { useStore, type View } from './state/store'
import { validate } from './model/validation/validate'
import { itemsOfKind } from './model/project/tree'
import { TraceEditor } from './ui/formal/TraceEditor'

provideFileStore(memoryFiles())
import { VariableMap } from './ui/formal/VariableMap'

const VIEWS: View[] = ['welcome', 'overview', 'step1', 'domain', 'structure', 'ucas', 'scenarios', 'requirements', 'trace', 'validation', 'review']

describe('smoke', () => {
  it('renders every view with the example project and any selection', () => {
    const p = exampleProject()
    useStore.getState().load(p, null)
    for (const v of VIEWS) {
      useStore.setState({ view: v, selected: null })
      expect(renderToString(<App />).length).toBeGreaterThan(500)
      for (const id of Object.keys(p.items)) {
        useStore.setState({ selected: id })
        renderToString(<App />)
      }
    }
  })

  it.each(['hb-autohold', 'pub-aeb', 'pub-train-door', 'hb-crew'])('renders every view and selection of the formalized example %s', (id) => {
    const p = loadExample(id)
    useStore.getState().load(p, null)
    for (const v of VIEWS) {
      useStore.setState({ view: v, selected: null })
      renderToString(<App />)
      for (const it of Object.keys(p.items)) { useStore.setState({ selected: it }); renderToString(<App />) }
    }
  })

  it('renders the variable map and every trace editor', () => {
    const p = exampleProject()
    useStore.getState().load(p, null)
    const el = document.createElement('div')
    const root = createRoot(el)
    act(() => root.render(<VariableMap />))
    expect(el.querySelectorAll('.varmap td.ok').length).toBeGreaterThan(2)
    for (const s of itemsOfKind(p, 'scenario')) {
      act(() => root.render(<TraceEditor s={s} />))
      expect(!!el.querySelector('.trace-grid')).toBe(s.trace.steps.length > 0)
    }
    act(() => root.unmount())
  })

  it('round-trips the file format and validates', () => {
    const p = exampleProject()
    const q = deserialize(serialize(p))
    expect(serialize(q)).toBe(serialize(p))
    expect(validate(p).filter((i) => i.severity === 'error')).toEqual([])
  })

  it('builds xlsx and docx', async () => {
    const p = exampleProject()
    const o = defaultOptions()
    o.sections = o.sections.filter((s) => s !== 'structure' && s !== 'domain') // pictures need a real browser canvas
    const x = await buildXlsx(p, o)
    expect(x.size).toBeGreaterThan(3000)
    const d = await buildDocx(p, o)
    expect(d.size).toBeGreaterThan(3000)
    const h = await buildHtml(p, defaultOptions())
    expect(h).toContain('class="ref"')
    expect(h).toContain('dom-tri')
    expect(h).not.toContain('@@USED')
  })
})
