import { useState } from 'react'
import { addItem, commit, select, useLabels, useProject } from '../common/projectHooks'
import { itemsOfKind } from '../../model/project/tree'
import { GUIDE_WORD_LABELS, GUIDE_WORDS, type GuideWord } from '../../model/stpa/controlStructure'
import { ItemHover, Ref } from '../common/Ref'
import { updateItem } from '../../model/project/edit'
import { generateUcaText, guideApplies } from '../../model/lang/ucaText'
import { FlatTable } from '../tables/FlatTable'
import { byLabel } from '../../model/project/labels'
import { chips } from './chips'



export function Ucas() {
  const p = useProject()
  const labels = useLabels()
  const cas = itemsOfKind(p, 'ca')
  const ucas = itemsOfKind(p, 'uca')
  const addUca = (ca: string, guide: GuideWord) => addItem('uca', { ca, guide })
  const [tab, setTab] = useState<'grid' | 'list'>('grid')
  return (
    <div className="page full">
      <div className="tabs">
        <button className={tab === 'grid' ? 'on' : ''} onClick={() => setTab('grid')}>Control action × guide word</button>
        <button className={tab === 'list' ? 'on' : ''} onClick={() => setTab('list')}>Unsafe control actions <i>{ucas.length}</i></button>
      </div>
      {tab === 'grid' && <p className="hint">For each control action and guide word, ask whether it could be unsafe. Tinted cells have no UCA yet: add one with +, or mark the guide word n/a.</p>}
      {tab === 'grid' && (cas.length === 0 ? <p className="empty">Define control actions in the control structure first.</p> : (
        <table className="grid">
          <thead><tr><th>Control action</th>{GUIDE_WORDS.map((g) => <th key={g}>{GUIDE_WORD_LABELS[g]}</th>)}</tr></thead>
          <tbody>
            {cas.map((ca) => (
              <tr key={ca.id}>
                <th><Ref id={ca.id} /> {ca.title}<br /><small className="muted">{ca.kind === 'ca' && p.items[ca.from]?.title} → {ca.kind === 'ca' && p.items[ca.to]?.title}</small></th>
                {GUIDE_WORDS.map((g) => {
                  const cell = ucas.filter((u) => u.ca === ca.id && u.guide === g)
                  const na = ca.kind === 'ca' ? ca.notApplicable.find((n) => n.guide === g) : undefined
                  const toggleNa = () => commit((q) => updateItem(q, ca.id, { notApplicable: ca.kind === 'ca' ? (na ? ca.notApplicable.filter((n) => n.guide !== g) : [...ca.notApplicable, { guide: g, reason: '' }]) : [] }))
                  if (ca.kind === 'ca' && !guideApplies(ca, g) && !cell.length) return (
                    <td key={g} className="na" title="Instantaneous control actions cannot be stopped too soon or applied too long"><span className="muted">N/A – instantaneous</span></td>
                  )
                  if (na && !cell.length) return (
                    <td key={g} className="na" title={na.reason}>
                      <span className="muted">N/A{na.reason && ` – ${na.reason}`}</span>
                      <button className="add" title="Mark applicable again" onClick={toggleNa}>×</button>
                    </td>
                  )
                  return (
                    <td key={g} className={cell.length ? '' : 'gap'}>
                      {cell.map((u) => <ItemHover key={u.id} id={u.id}><button className="chip k-uca" onClick={() => select(u.id)}>{labels[u.id]}</button></ItemHover>)}
                      <button className="add" title="Add UCA" onClick={() => addUca(ca.id, g)}>+</button>
                      {!cell.length && <button className="add" title="Mark this guide word as not applicable" onClick={toggleNa}>n/a</button>}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      {tab === 'list' && <FlatTable kind="uca" titleEditable={false} items={[...ucas].sort(byLabel(labels))}
        addLabel="Add UCA" init={{ ca: cas[0]?.id ?? '' }}
        columns={[
          { head: 'Statement', cell: (u) => generateUcaText(p, labels, u) },
          { head: 'Hazards', cell: (u) => chips(u.hazards), width: '130px' },
        ]} />}
    </div>
  )
}


