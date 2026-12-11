import { useState, useEffect } from 'react'
import { LIFETIME_TEXT } from '../../model/domain/relationship'
import { linking } from '../../model/project/index'
import { useLabels, useProject } from '../common/projectHooks'
import { StructViewToggle, useStructView } from '../common/structView'
import { clusterStructs, isPredicate, structPath, worldVariables } from '../../model/domain/relations'
import { useStore } from '../../state/store'
import { Icon } from '../../render/Icon'
import { itemsOfKind } from '../../model/project/tree'
import { DomainDiagram } from '../diagram/DomainDiagram'
import { FlatTable } from '../tables/FlatTable'
import { chips } from './chips'
import { TreeTable } from '../tables/TreeTable'
import { operationsOf } from '../../model/operation/operations'
import { structOf } from '../../model/domain/variable'
import { describeStates } from '../../model/types/typeSpec'
import { RangeCell, TypesPage } from '../formal/NamedTypes'
import { byLabel } from '../../model/project/labels'
import { Ref } from '../common/Ref'
import type { ItemOf } from '../../model/base/ids'



const SELECTABLE = ['entity', 'relationship', 'variable', 'operation', 'definition', 'assumption'] as const
type Tab = 'diagram' | 'types' | (typeof SELECTABLE)[number]
const isTab = (k: string | null | undefined): k is (typeof SELECTABLE)[number] => (SELECTABLE as readonly string[]).includes(k ?? '')

export function Domain() {
  const p = useProject()
  const labels = useLabels()
  const structMode = useStructView()
  const [tab, setTab] = useState<Tab>('diagram')
  const vars = worldVariables(p)
  const selKind = useStore((x) => x.selected && p.items[x.selected]?.kind)
  // arriving with an item selected (search, links) shows the tab it lives on
  useEffect(() => { if (selKind && isTab(selKind)) setTab(selKind) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page full">
      <div className="tabs">
        <button className={tab === 'diagram' ? 'on' : ''} onClick={() => setTab('diagram')}>Diagram</button>
        <button className={tab === 'entity' ? 'on' : ''} onClick={() => setTab('entity')}><span className="layer-ico l-entity"><Icon name="entity" size={13} /></span>Entities <i>{itemsOfKind(p, 'entity').length}</i></button>
        <button className={tab === 'relationship' ? 'on' : ''} onClick={() => setTab('relationship')}><span className="layer-ico l-relationship"><Icon name="relationship" size={13} /></span>Relationships <i>{itemsOfKind(p, 'relationship').filter((r) => !r.part).length}</i></button>
        <button className={tab === 'variable' ? 'on' : ''} onClick={() => setTab('variable')}><span className="layer-ico l-domain"><Icon name="layer-domain" size={13} /></span>World variables <i>{vars.length}</i></button>
        <button className={tab === 'operation' ? 'on' : ''} onClick={() => setTab('operation')}><span className="layer-ico l-operation"><Icon name="operation" size={13} /></span>Operations <i>{itemsOfKind(p, 'operation').length}</i></button>
        <button className={tab === 'definition' ? 'on' : ''} onClick={() => setTab('definition')} title="Named conditions: conditions with a name, reusable in other conditions"><span className="layer-ico l-definition"><Icon name="definition" size={13} /></span>Definitions <i>{itemsOfKind(p, 'definition').length}</i></button>
        <button className={tab === 'assumption' ? 'on' : ''} onClick={() => setTab('assumption')} title="Assumptions, domain laws and the initial condition">Assumptions & laws <i>{itemsOfKind(p, 'assumption').length}</i></button>
        <button className={tab === 'types' ? 'on' : ''} onClick={() => setTab('types')}>Types <i>{Object.keys(p.rangeTypes ?? {}).length + Object.keys(p.enumTypes ?? {}).length + Object.keys(p.structTypes ?? {}).length}</i></button>
      </div>
      {tab === 'diagram' && <DomainDiagram />}
      {tab === 'assumption' && <FlatTable kind="assumption" items={itemsOfKind(p, 'assumption')} columns={[{ head: 'About', cell: (i) => chips(i.about) }]} />}
      {tab === 'entity' && (
        <TreeTable kind="entity" extraHeader="Attributes (variables) / operations"
          empty="Entities are the things in the domain: controllers, processes, devices, data…"
          extra={(e) => <span className="muted">{linking(p, 'variable', 'parent', e.id).length} attr · {operationsOf(p, e.id).length} ops</span>} />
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
          columns={[{ head: 'Spontaneous', cell: (o) => o.kind === 'operation' && o.spontaneous ? <span className="muted">yes</span> : null }, { head: 'Parameters', cell: (o) => o.kind === 'operation' && o.params.length > 0 ? <span className="muted">({o.params.map((x) => (x.data ? '$' : x.new ? 'new ' : '') + (x.name || '?')).join(', ')})</span> : null }]}
          items={itemsOfKind(p, 'operation')} />
      )}
      {tab === 'relationship' && (
        <FlatTable kind="relationship" titleEditable
          columns={[{ head: 'Relation', cell: (r) => r.kind === 'relationship' ? <span>{r.ends.map((e, i) => <span key={i}>{i > 0 && <span className="muted"> {i === 1 ? '' : '· '}{r.ends[i - 1].card} — {e.card} </span>}{e.entity ? <Ref id={e.entity} /> : '?'}{e.role.trim() && <span className="muted"> ({e.role})</span>}</span>)}</span> : null }, { head: 'Over time', cell: (r) => r.kind === 'relationship' && r.lifetime !== 'undecided' ? <span className="muted">{LIFETIME_TEXT[r.lifetime]}</span> : null }]}
          items={itemsOfKind(p, 'relationship').filter((r) => !r.part)} />
      )}
    </div>
  )
}

/** Variables stay ordered by owner, but those of one struct instance are gathered under the owner. */
const clusterByOwner = (vars: ItemOf<'variable'>[]): ItemOf<'variable'>[] => [...new Set(vars.map((v) => v.parent ?? ''))].flatMap((o) => clusterStructs(vars.filter((v) => (v.parent ?? '') === o)))


