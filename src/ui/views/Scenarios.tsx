import { useState } from 'react'
import { useLabels, useProject } from '../common/projectHooks'
import { itemsOfKind } from '../../model/project/tree'
import { byLabel } from '../../model/project/labels'
import { scenarioTarget } from '../../model/stpa/scenario'
import { FlatTable } from '../tables/FlatTable'
import type { ItemOf } from '../../model/base/ids'
import { Modal } from '../common/Modal'
import { ScenarioTrace } from '../formal/TraceEditor'
import { ContextSummary } from '../tables/details/Conditions'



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
        <Modal title={`${labels[traced.id]} trace`} onClose={() => setTraceOf(null)} full>
          <ScenarioTrace key={traced.id} s={traced} context={ContextSummary} />
        </Modal>
      )}
    </div>
  )
}


