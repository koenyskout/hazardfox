import { StructViewToggle, useStructView } from '../diagram/structView'
import { structOf } from '../../model/core/types'
import type { ItemOf } from '../../model/core/types'
import { useEffect, useState } from 'react'
import { useStore } from '../../model/core/store'
import { operationsOf } from '../../model/formal/operations'
import { clusterStructs, isPredicate, structPath, worldVariables } from '../../model/core/relations'
import { effectiveLosses } from '../../model/core/derived'
import { describeStates } from '../../model/core/variables'
import { say } from '../../model/lang/say'
import { byLabel, renderText } from '../../model/core/labels'
import { Icon } from '../../render/Icon'
import { updateItem, updateMeta } from '../../model/core/ops'
import { scenarioTarget } from '../../model/core/refs'
import { itemsOfKind } from '../../model/core/tree'
import { generateUcaText, guideApplies } from '../../model/analysis/uca'
import { GUIDE_WORD_LABELS, GUIDE_WORDS, type GuideWord } from '../../model/core/types'
import { Field, TextInput } from '../common/Fields'
import { ItemHover, Ref } from '../common/Ref'
import { FlatTable } from '../tables/FlatTable'
import { addItem, commit, select, useLabels, useProject } from '../common/hooks'
import { DomainDiagram } from '../diagram/DomainDiagram'
import { TreeTable } from '../tables/TreeTable'
import { RangeCell, TypesPage } from '../formal/RangeTypes'
import { ScenarioTrace } from '../formal/Trace'
import { Modal } from '../common/Modal'

const chips = (ids: string[]) => <span className="reflist">{ids.map((i) => <Ref key={i} id={i} />)}</span>

export function Overview() {
  const p = useProject()
  const set = (patch: Partial<typeof p.meta>) => commit((q) => updateMeta(q, patch), 'meta')
  return (
    <div className="page">
      <h2>Analysis</h2>
      <div className="card form">
        <Field single label="Name"><TextInput value={p.meta.name} onChange={(v) => set({ name: v })} /></Field>
        <Field single label="Author"><TextInput value={p.meta.author} onChange={(v) => set({ author: v })} /></Field>
        <Field single label="Description / system under analysis">
          <textarea rows={4} value={p.meta.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={p.meta.strideEnabled} onChange={(e) => set({ strideEnabled: e.target.checked })} />
          STPA-Sec: tag scenarios with STRIDE categories
        </label>
      </div>
    </div>
  )
}

type Sub = 'loss' | 'hazard' | 'constraint'
export function Step1() {
  const [sub, setSub] = useState<Sub>('loss')
  const p = useProject()
  const labels = useLabels()
  return (
    <div className="page full">
      <div className="tabs">
        {(['loss', 'hazard', 'constraint'] as Sub[]).map((k) => (
          <button key={k} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>
            {k === 'loss' ? 'Losses' : k === 'hazard' ? 'Hazards' : 'System constraints'} <i>{itemsOfKind(p, k).length}</i>
          </button>
        ))}
      </div>
      {sub === 'loss' && (
        <TreeTable kind="loss" extraHeader="Hazards" empty="Losses are things of value that stakeholders do not want to lose."
          extra={(l) => chips(itemsOfKind(p, 'hazard').filter((h) => effectiveLosses(p, h.id).includes(l.id)).map((h) => h.id))} />
      )}
      {sub === 'hazard' && (
        <TreeTable kind="hazard" extraHeader="Losses" empty="A hazard is a system state that, in the worst-case environment, can lead to a loss."
          extra={(h) => chips(effectiveLosses(p, h.id))}
          extra2Header="Condition" extra2={(h) => h.when ? <span className="muted">{renderText(labels, say(p, h.when))}</span> : null} />
      )}
      {sub === 'constraint' && (
        <TreeTable kind="constraint" extraHeader="Hazards" extra={(c) => chips(c.hazards)} />
      )}
    </div>
  )
}

export function Domain() {
  const p = useProject()
  const labels = useLabels()
  const structMode = useStructView()
  const [tab, setTab] = useState<'diagram' | 'entity' | 'variable' | 'relationship' | 'operation' | 'definition' | 'assumption' | 'types'>('diagram')
  const vars = worldVariables(p)
  const selKind = useStore((x) => x.selected && p.items[x.selected]?.kind)
  // arriving with an item selected (search, links) shows the tab it lives on
  useEffect(() => { if (selKind && (['entity', 'relationship', 'variable', 'operation', 'definition', 'assumption'] as const).includes(selKind as never)) setTab(selKind as 'entity') }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page full">
      <div className="tabs">
        <button className={tab === 'diagram' ? 'on' : ''} onClick={() => setTab('diagram')}>Diagram</button>
        <button className={tab === 'entity' ? 'on' : ''} onClick={() => setTab('entity')}><span className="layer-ico l-entity"><Icon name="entity" size={13} /></span>Entities <i>{itemsOfKind(p, 'entity').length}</i></button>
        <button className={tab === 'relationship' ? 'on' : ''} onClick={() => setTab('relationship')}><span className="layer-ico l-relationship"><Icon name="relationship" size={13} /></span>Relationships <i>{itemsOfKind(p, 'relationship').filter((r) => !r.part).length}</i></button>
        <button className={tab === 'variable' ? 'on' : ''} onClick={() => setTab('variable')}><span className="layer-ico l-domain"><Icon name="layer-domain" size={13} /></span>World variables <i>{vars.length}</i></button>
        <button className={tab === 'operation' ? 'on' : ''} onClick={() => setTab('operation')}><span className="layer-ico l-operation"><Icon name="operation" size={13} /></span>Operations <i>{itemsOfKind(p, 'operation').length}</i></button>
        <button className={tab === 'definition' ? 'on' : ''} onClick={() => setTab('definition')} title="Named conditions: conditions with a name, reusable in other conditions"><span className="layer-ico l-definition"><Icon name="definition" size={13} /></span>Definitions <i>{itemsOfKind(p, 'definition').length}</i></button>
        <button className={tab === 'assumption' ? 'on' : ''} onClick={() => setTab('assumption')} title="Assumptions, domain laws (invariants) and the initial condition">Assumptions & laws <i>{itemsOfKind(p, 'assumption').length}</i></button>
        <button className={tab === 'types' ? 'on' : ''} onClick={() => setTab('types')}>Types <i>{Object.keys(p.rangeTypes ?? {}).length + Object.keys(p.enumTypes ?? {}).length + Object.keys(p.structTypes ?? {}).length}</i></button>
      </div>
      {tab === 'diagram' && <DomainDiagram />}
      {tab === 'assumption' && <FlatTable kind="assumption" items={itemsOfKind(p, 'assumption')} columns={[{ head: 'About', cell: (i) => chips(i.about) }]} />}
      {tab === 'entity' && (
        <TreeTable kind="entity" extraHeader="Attributes (variables) / operations"
          empty="Entities are the things in the domain: controllers, processes, devices, data…"
          extra={(e) => <span className="muted">{itemsOfKind(p, 'variable').filter((v) => v.parent === e.id).length} attr · {operationsOf(p, e.id).length} ops</span>} />
      )}
      {tab === 'variable' && (
        <>
          {vars.some((v) => v.struct) && <div style={{ textAlign: 'right', marginBottom: 6 }}><StructViewToggle /></div>}
          <FlatTable kind="variable" addLabel="Add variable…" addTo={itemsOfKind(p, 'entity')}
            groupBy={(v) => v.parent}
            nest={structMode === 'nested' ? structPath : undefined}
            titleView={structMode === 'nested' ? (v) => structOf(v)?.path.split('.').pop() ?? null : undefined}
            groupAdd={(g, v) => ({ layer: v!.layer, parent: g })}
            sub={(v) => v.type === 'range' ? null : describeStates(v)}
            tail={(v) => <RangeCell v={v} />}
            items={clusterByOwner(vars.filter((v) => !isPredicate(p, v)).sort((a, b) => byLabel(labels)(a.parent ?? '', b.parent ?? '') || byLabel(labels)(a, b)))}
            columns={[]} />
        </>
      )}
      {tab === 'types' && <TypesPage />}
      {tab === 'definition' && (
        <FlatTable kind="definition" titleEditable
          columns={[{ head: 'Parameters', cell: (o) => o.kind === 'definition' && o.params.length > 0 ? <span className="muted">({o.params.map((x) => x.name || '?').join(', ')})</span> : null }]}
          items={itemsOfKind(p, 'definition')} />
      )}
      {tab === 'operation' && (
        <FlatTable kind="operation" titleEditable
          columns={[{ head: 'Spontaneous', cell: (o) => o.kind === 'operation' && o.spontaneous ? <span className="muted">yes</span> : null }, { head: 'Parameters', cell: (o) => o.kind === 'operation' && o.params.length > 0 ? <span className="muted">({o.params.map((x) => (x.data ? '$' : '') + (x.name || '?')).join(', ')})</span> : null }]}
          items={itemsOfKind(p, 'operation')} />
      )}
      {tab === 'relationship' && (
        <FlatTable kind="relationship" titleEditable
          columns={[{ head: 'Relation', cell: (r) => r.kind === 'relationship' ? <span>{r.ends.map((e, i) => <span key={i}>{i > 0 && <span className="muted"> {i === 1 ? '' : '· '}{r.ends[i - 1].card} — {e.card} </span>}{e.entity ? <Ref id={e.entity} /> : '?'}{e.role.trim() && <span className="muted"> ({e.role})</span>}</span>)}</span> : null }]}
          items={itemsOfKind(p, 'relationship').filter((r) => !r.part)} />
      )}
    </div>
  )
}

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

export function Scenarios() {
  const p = useProject()
  const labels = useLabels()
  const scenarios = itemsOfKind(p, 'scenario').sort(byLabel(labels))
  const ucas = itemsOfKind(p, 'uca')
  const cas = itemsOfKind(p, 'ca')
  const sortedUcas = [...ucas].sort(byLabel(labels))
  const sortedCas = [...cas].sort(byLabel(labels))
  const outline = [...sortedCas.flatMap((c) => [{ id: c.id, depth: 0 }, ...sortedUcas.filter((u) => u.kind === 'uca' && u.ca === c.id).map((u) => ({ id: u.id, depth: 1 }))]),
    ...sortedUcas.filter((u) => u.kind === 'uca' && !p.items[u.ca]).map((u) => ({ id: u.id, depth: 0 }))]
  const order = new Map(outline.map((x, i) => [x.id, i]))
  const grouped = [...scenarios].sort((a, b) => (order.get(scenarioTarget(a) ?? '') ?? 1e9) - (order.get(scenarioTarget(b) ?? '') ?? 1e9))
  const [traceOf, setTraceOf] = useState<string | null>(null)
  const traced = traceOf ? p.items[traceOf] : null
  return (
    <div className="page full">
      <FlatTable kind="scenario" items={grouped}
        groupBy={(s) => scenarioTarget(s)} groups={outline}
        nest={(s) => s.scenarioType === 'ca' ? ['Control action not executed properly'] : []} nestAsGroup
        groupAdd={(g) => (g && p.items[g]?.kind === 'ca' ? { scenarioType: 'ca', ca: g } : { scenarioType: 'uca', uca: g })}
        adds={[
          { label: 'Scenario for a UCA', init: { scenarioType: 'uca', uca: null } },
          { label: 'Scenario for a control action not executed properly', init: { scenarioType: 'ca', ca: null } },
        ]}
        columns={[
          ...(p.meta.strideEnabled || itemsOfKind(p, 'scenario').some((s) => s.stride.length || s.adversarial) ? [{ head: 'STRIDE', cell: (s: ItemOf<'scenario'>) => <span className="muted">{s.stride.map((x) => x[0]).join('') || (s.adversarial ? '?' : '')}</span>, width: '70px' }] : []),
          { head: 'Risk', cell: (s) => (s.severity && s.likelihood ? <b>{s.severity * s.likelihood}</b> : <span className="muted">—</span>), width: '50px' },
          { head: 'Trace', cell: (s) => <button type="button" className="link-btn" title="Edit and play the trace" onClick={() => setTraceOf(s.id)}>{s.trace.steps.length ? `${s.trace.steps.length} steps` : 'Add…'}</button>, width: '80px' },
        ]} />
      {traced?.kind === 'scenario' && (
        <Modal title={`${labels[traced.id]} trace`} onClose={() => setTraceOf(null)} wide huge>
          <ScenarioTrace key={traced.id} s={traced} />
        </Modal>
      )}
    </div>
  )
}

export function Requirements() {
  return (
    <div className="page full">
      <TreeTable kind="requirement" extraHeader="Derived from" extra={(r) => chips(r.sources)}
        empty="Requirements and mitigations derived from constraints and loss scenarios." />
    </div>
  )
}

/** Variables stay ordered by owner, but those of one struct instance are gathered under the owner. */
const clusterByOwner = (vars: ItemOf<'variable'>[]): ItemOf<'variable'>[] => [...new Set(vars.map((v) => v.parent ?? ''))].flatMap((o) => clusterStructs(vars.filter((v) => (v.parent ?? '') === o)))
