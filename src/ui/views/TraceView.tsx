import { useState } from 'react'
import { hazardScope, hazardTrace } from '../../model/stpa/hazards'
import { flatten, itemsOfKind } from '../../model/project/tree'
import { Ref } from '../common/Ref'
import { byLabel } from '../../model/project/labels'
import { useLabels, useProject } from '../common/projectHooks'

const chips = (ids: string[], labels?: Record<string, string>) => <span className="reflist">{(labels ? [...ids].sort(byLabel(labels)) : ids).map((i) => <Ref key={i} id={i} />)}</span>

export function Trace() {
  const p = useProject()
  const labels = useLabels()
  const rows = flatten(p, 'hazard')
  const ucas = itemsOfKind(p, 'uca').sort(byLabel(labels))
  const [tab, setTab] = useState<'hazard' | 'matrix' | 'scenario'>('hazard')
  const matrix = tab === 'matrix'
  const scenarios = itemsOfKind(p, 'scenario').sort(byLabel(labels))
  const reqs = itemsOfKind(p, 'requirement').sort(byLabel(labels))
  const [swap, setSwap] = useState(false)
  const linked = (a: { id: string }, b: { id: string }) => {
    const [s, r] = swap ? [b, a] : [a, b]
    return (r as typeof reqs[number]).sources.includes(s.id)
  }
  const rws: { id: string; title: string }[] = swap ? reqs : scenarios
  const cols: { id: string; title: string }[] = swap ? scenarios : reqs
  const rowsOf = (x: { id: string }) => (rws.includes(x) ? cols : rws).filter((o) => (rws.includes(x) ? linked(x, o) : linked(o, x)))
  return (
    <div className="page">
      <div className="tabs">
        <button className={tab === 'hazard' ? 'on' : ''} onClick={() => setTab('hazard')}>Per hazard</button>
        <button className={matrix ? 'on' : ''} onClick={() => setTab('matrix')}>Hazard × UCA matrix</button>
        <button className={tab === 'scenario' ? 'on' : ''} onClick={() => setTab('scenario')}>Scenario × requirement matrix</button>
      </div>
      {tab === 'scenario' ? (
        <>
        <p className="hint">● = the requirement or mitigation derives from the scenario. Tinted headers have no counterpart yet.
          {' '}<button onClick={() => setSwap(!swap)}>Swap axes</button></p>
        <div className="scroll">
          <table className="grid">
            <thead><tr><th>{swap ? 'Requirement' : 'Scenario'}</th>{cols.map((c) => <th key={c.id} className={!rowsOf(c).length ? 'gap' : ''}><Ref id={c.id} /></th>)}</tr></thead>
            <tbody>
              {rws.map((r) => (
                <tr key={r.id}>
                  <th className={'left' + (!rowsOf(r).length ? ' gap' : '')}><Ref id={r.id} /> {r.title}</th>
                  {cols.map((c) => <td key={c.id}>{linked(r, c) ? '●' : ''}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      ) : !matrix ? (
        <>
        <p className="hint">Tinted cells mark hazards without a constraint or UCA yet.</p>
        <table className="grid left">
          <thead><tr><th>Hazard</th><th>Losses</th><th>Constraints</th><th>UCAs</th><th>Scenarios</th><th>Requirements</th></tr></thead>
          <tbody>
            {rows.map(({ item, depth }, ri) => {
              const leaf = !(rows[ri + 1] && rows[ri + 1].depth > depth)
              const t = hazardTrace(p, item.id)
              const ids = (xs: { id: string }[]) => chips(xs.map((x) => x.id), labels)
              return (
                <tr key={item.id}>
                  <td style={{ paddingLeft: 8 + depth * 16 }}><Ref id={item.id} /> {item.title}</td>
                  <td>{chips(t.losses, labels)}</td>
                  <td className={leaf && !t.constraints.length ? 'gap' : ''}>{ids(t.constraints)}</td>
                  <td className={leaf && !t.ucas.length ? 'gap' : ''}>{ids(t.ucas)}</td>
                  <td>{ids(t.scenarios)}</td>
                  <td>{ids(t.requirements)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </>
      ) : (
        <div className="scroll">
          <table className="grid">
            <thead><tr><th>Hazard</th>{ucas.map((u) => <th key={u.id}><Ref id={u.id} /></th>)}</tr></thead>
            <tbody>
              {rows.map(({ item }) => {
                const s = hazardScope(p, item.id)
                return <tr key={item.id}><th className="left"><Ref id={item.id} /> {item.title}</th>{ucas.map((u) => <td key={u.id}>{u.hazards.some((h) => s.has(h)) ? '●' : ''}</td>)}</tr>
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
