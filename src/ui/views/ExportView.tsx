import { useMemo, useState } from 'react'
import { EXPORTERS } from '../../export/exporters'
import { Select } from '../common/Select'
import { defaultOptions, type ExportOptions, type SectionKey, SECTIONS } from '../../export/tables'
import { download, saveProject } from '../../state/persist'
import { STATUSES } from '../../model/base/ids'
import { toggled, useProject } from '../common/projectHooks'


export function ExportView() {
  const p = useProject()
  const [o, setO] = useState<ExportOptions>(defaultOptions)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const tags = useMemo(() => [...new Set(Object.values(p.items).flatMap((i) => i.tags))].sort(), [p])
  const base = (p.meta.name || 'analysis').replace(/[^\w.-]+/g, '_')
  const run = async (what: string, f: () => Promise<void>) => {
    setBusy(what); setErr('')
    try { await f() } catch (e) { setErr(String((e as Error).message ?? e)) }
    setBusy('')
  }
  const toggle = (k: SectionKey) => setO({ ...o, sections: toggled(o.sections, k) })
  return (
    <div className="page">
      <h2>Export</h2>
      <div className="card form">
        <h4>Sections</h4>
        <div className="stride">
          {SECTIONS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={o.sections.includes(k)} onChange={() => toggle(k)} /> {l}</label>)}
        </div>
        <h4>Filter</h4>
        <div className="stride">
          {STATUSES.map((s) => <label key={s} className="check"><input type="checkbox" checked={o.statuses.includes(s)} onChange={() => setO({ ...o, statuses: toggled(o.statuses, s) })} /> {s}</label>)}
          <label className="check">Tag
            <Select value={o.tag} onChange={(e) => setO({ ...o, tag: e.target.value })}><option value="">any</option>{tags.map((t) => <option key={t}>{t}</option>)}</Select>
          </label>
        </div>
        <div className="actions left">
          {EXPORTERS.map((x) => (
            <button key={x.id} className={x.primary ? 'primary' : undefined} disabled={!!busy} onClick={() => run(x.id, async () => { const d = await x.build(p, o); if (d) download(base + x.suffix, d, x.mime) })}>{busy === x.id && x.primary ? 'Building…' : x.label}</button>
          ))}
          <button disabled={!!busy} onClick={() => run('json', () => saveProject(true))}>Project file (.json)</button>
        </div>
        {err && <p className="err">{err}</p>}
        <p className="hint">Items keep their numbers from the app, so each export shows the current ones.</p>
      </div>
    </div>
  )
}

