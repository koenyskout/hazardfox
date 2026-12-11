import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Icon } from './render/Icon'
import { Select } from './ui/common/Select'
import { openProject, savesInPlace, saveProject } from './state/persist'
import { newProject } from './model/project/create'
import { useStore, type View } from './state/store'
import { validate } from './model/validation/validate'
import { loadExample } from './model/examples/load'
import { HANDBOOK_EXAMPLES } from './model/examples/projects/handbookExamples'
import { PUBLISHED_EXAMPLES } from './model/examples/projects/publishedExamples'
import { Details, EditDialog } from './ui/tables/details/Details'
import { askUnsaved, DialogHost } from './ui/common/dialogs'
import { useProject } from './ui/common/projectHooks'
import { Palette } from './ui/common/CommandPalette'
import { Structure } from './ui/diagram/Structure'
import { Domain } from './ui/views/Domain'
import { Overview } from './ui/views/Overview'
import { Requirements } from './ui/views/Requirements'
import { Scenarios } from './ui/views/Scenarios'
import { Step1 } from './ui/views/Step1'
import { Ucas } from './ui/views/Ucas'
import { Trace } from './ui/views/TraceView'
import { Validation } from './ui/review/Validation'
import { Welcome } from './ui/views/Welcome'
import { AutoReviewToggle, useAiIssues, useAutoReview } from './ui/review/Review'


const ExportView = lazy(() => import('./ui/views/ExportView').then((m) => ({ default: m.ExportView })))

const NAV: [View, string, string][] = [
  ['welcome', 'Welcome', '🦊'],
  ['overview', 'Overview', '◎'],
  ['domain', 'Domain model', '▦'],
  ['step1', '1 · Losses & hazards', '⚠'],
  ['structure', '2 · Control structure', '⛓'],
  ['ucas', '3 · Unsafe control actions', '✖'],
  ['scenarios', '4 · Loss scenarios', '⤳'],
  ['requirements', 'Requirements', '✔'],
  ['trace', 'Traceability', '⇄'],
  ['validation', 'Validation', '✓'],
  ['export', 'Export', '⇩'],
]

export default function App() {
  const view = useStore((s) => s.view)
  const setView = useStore((s) => s.setView)
  const { undo, redo, past, future, dirty, fileName, load, setPalette } = useStore()
  const p = useProject()
  const lazyP = useDeferredValue(p) // the findings may lag a keystroke behind
  const issues = useMemo(() => validate(lazyP), [lazyP])
  const aiFindings = useAiIssues()
  useAutoReview()
  const [detailsOpen, setDetailsOpen] = useState(() => window.innerWidth > 860)
  const found = issues.concat(aiFindings).filter((i) => i.severity !== 'info')
  const errs = found.length
  const hasError = found.some((i) => i.severity === 'error')

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      const typing = (e.target as HTMLElement)?.tagName === 'TEXTAREA'
      if (mod && k === 'k') { e.preventDefault(); setPalette(true) }
      else if (mod && k === 's') { e.preventDefault(); saveProject(e.shiftKey).catch(() => {}) }
      else if (mod && k === 'o') { e.preventDefault(); openProject().catch(() => {}) }
      else if (mod && k === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo() }
      else if (mod && k === 'y' && !typing) { e.preventDefault(); redo() }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [undo, redo, setPalette])

  const body = {
    welcome: <Welcome />, overview: <Overview />, step1: <Step1 />, domain: <Domain />, structure: <Structure />, ucas: <Ucas />,
    scenarios: <Scenarios />, requirements: <Requirements />, trace: <Trace />, validation: <Validation />, export: <ExportView />,
    review: <Validation details />,
  }[view]
  const wideDetails = view !== 'welcome' && view !== 'trace' && view !== 'validation' && view !== 'review' && view !== 'export'

  /** Before replacing the project: true when it is safe to go on (saved, discarded or nothing to lose). */
  const leave = async () => {
    if (!useStore.getState().dirty) return true
    const a = await askUnsaved()
    if (a === 'save') { try { await saveProject() } catch { return false } return !useStore.getState().dirty }
    return a === 'discard'
  }

  return (
    <div className="app">
      <header>
        <b className="brand">🦊 HazardFox</b>
        <span className="title" title={p.meta.name}><span className="name">{p.meta.name}{dirty ? ' •' : ''}</span><small className="muted">{fileName ?? 'not saved yet'}</small></span>
        <span className="spacer" />
        <button onClick={async () => { if (await leave()) load(newProject(), null) }}>New</button>
        <button onClick={() => openProject().catch(() => {})}>Open</button>
        <button onClick={() => saveProject().catch(() => {})} title={savesInPlace() ? 'Save in place (Ctrl+S)' : 'Download (Ctrl+S)'}><Icon name="save" size={13} /> Save</button>
        <Select value="" title="Load an example project" onChange={async (e) => { const v = e.target.value; if (v && (await leave())) load(loadExample(v), null) }}>
          <option value="">Example…</option>
          <option value="pump">Infusion pump (example)</option>
          <option value="medication">Hospital medication (large domain model)</option>
          <option value="smt-flawed">Train door with contradictory conditions (solver finds them)</option>
          <option value="crossing">Level crossing (several trains: some / every / no)</option>
          <option value="eshop">E-shop (STPA-Sec lecture example)</option>
          <option value="alarm">Burglary alarm</option>
          <option value="monitoring">Patient monitoring platform</option>
          <option value="boom">Aerial refueling, tanker boom (Thomas tutorial)</option>
          <optgroup label="STPA Handbook, appendices">
            {HANDBOOK_EXAMPLES.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </optgroup>
          <optgroup label="Published STPA analyses">
            {PUBLISHED_EXAMPLES.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </optgroup>
        </Select>
        <span className="sep" />
        <button disabled={!past.length} onClick={undo} title="Undo (Ctrl+Z)">↶</button>
        <button disabled={!future.length} onClick={redo} title="Redo (Ctrl+Shift+Z)">↷</button>
        <AutoReviewToggle />
        <button onClick={() => setPalette(true)} title="Ctrl+K">Search <span className="wide-only">⌘K</span></button>
        {wideDetails && <button className={detailsOpen ? 'on' : ''} onClick={() => setDetailsOpen(!detailsOpen)} title={detailsOpen ? 'Hide the details panel' : 'Show the details panel'}>Details</button>}
      </header>
      <nav>
        {NAV.map(([v, l, ic]) => (
          <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)} title={l}>
            <span className="ic">{ic}</span><span className="nav-l">{l}</span>{v === 'validation' && errs > 0 && <i className={'badge' + (hasError ? '' : ' warn')} title={hasError ? 'Errors and warnings' : 'Warnings only'}>{errs}</i>}
          </button>
        ))}
      </nav>
      <main><Suspense fallback={<p className="muted" style={{ padding: 16 }}>Loading…</p>}>{body}</Suspense></main>
      {wideDetails && detailsOpen && <Details />}
      <Palette />
      <EditDialog />
      <DialogHost />
    </div>
  )
}

