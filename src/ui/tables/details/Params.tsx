import { Select } from '../../common/Select'
import { WhenView } from '../../common/WhenView'
import { ConditionEditor, useNavigate } from '../../condition/ExprEditor'
import { PostEditor } from '../../condition/PostEditor'
import { OperationCheck } from '../../condition/Feasibility'
import { refsOf, renameName, usesNames } from '../../../model/core/expr'
import { elideAt, printExpr } from '../../../model/lang/text'
import { type Ctx } from '../../../model/lang/typing'
import { renderText } from '../../../model/core/labels'
import { isA, worldVariables } from '../../../model/core/relations'
import { opCtx, paramText, preCtx } from '../../../model/formal/operations'
import { argError, argTexts, paramOf, paramSummary, paramVar } from '../../../model/core/params'
import { isRangeOp, isSetOp, OP_LABELS, opsFor, valuesOf } from '../../../model/core/variables'
import { type Project, type ArgCondition, type OpParam, type DefParam, type Param, type ConditionOp, type Id, type ItemOf } from '../../../model/core/types'
import { promoteDefinition } from '../../../model/core/ops'
import { DataTypeSelect } from '../../formal/RangeTypes'
import { itemsOfKind } from '../../../model/core/tree'
import { mention } from '../../../model/core/mention'
import { commit, select, toggled, useLabels, useProject } from '../../common/hooks'
import { Icon } from '../../../render/Icon'
import { useMemo, useState } from 'react'
import { SingleRef } from '../../common/Fields'
import { BLANK_PARAM, EditPopup, ParamRow, SetPatch } from './shared'

export function ParamsSummary({ params, onChange }: { params: Param[]; onChange: (p: Param[]) => void }) {
  const p = useProject()
  return <EditPopup title="Edit parameters" lines={params.filter((x) => x.name).map((x) => paramSummary(p, x))} empty="No parameters" button="Edit parameters…"><ParamsEditor params={params} onChange={onChange} /></EditPopup>
}

export function ArgsSummary({ ca, uca, onChange }: { ca: ItemOf<'ca'>; uca: ItemOf<'uca'>; onChange: (a: ArgCondition[]) => void }) {
  const p = useProject()
  const labels = useLabels()
  return <EditPopup title="Edit parameter conditions" lines={argTexts(p, uca).map((l) => renderText(labels, l))} empty="No conditions on parameters" button="Edit parameter conditions…"><ArgsEditor ca={ca} args={uca.args} onChange={onChange} /></EditPopup>
}

function ParamsEditor({ params, onChange }: { params: Param[]; onChange: (p: Param[]) => void }) {
  const upd = (i: number, patch: Partial<Param>) => onChange(params.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  return (
    <div className="params">
      {params.map((x, i) => (
        <ParamRow key={i} onRemove={() => onChange(params.filter((_, j) => j !== i))}
          cells={[<input placeholder="name" value={x.name} onChange={(e) => upd(i, { name: e.target.value })} />, <DataTypeSelect x={x} onChange={(patch) => upd(i, patch)} />]} />
      ))}
      <div className="rule-add"><button onClick={() => onChange([...params, BLANK_PARAM])}><Icon name="plus" size={12} /> parameter</button></div>
    </div>
  )
}

/** Conditions on the parameters of a UCA's control action: "dose is greater than 5 mg". */
function ArgsEditor({ ca, args, onChange }: { ca: ItemOf<'ca'>; args: ArgCondition[]; onChange: (a: ArgCondition[]) => void }) {
  const p = useProject()
  const upd = (i: number, patch: Partial<ArgCondition>) => onChange(args.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  return (
    <div className="params">
      {args.map((a, i) => {
        const pa = paramOf(ca, a.param), pv = pa && paramVar(p, pa), values = valuesOf(pv), err = argError(p, ca, a)
        return (
          <div key={i} className="cond">
            <Select value={a.param} onChange={(e) => onChange(args.map((x, j) => (j === i ? { param: e.target.value, op: '=', state: '' } : x)))}>
              <option value="" disabled hidden>parameter…</option>
              {ca.params.map((x) => <option key={x.name}>{x.name}</option>)}
            </Select>
            <Select value={a.op} onChange={(e) => upd(i, { op: e.target.value as ConditionOp, set: undefined })}>{opsFor(pv).map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}</Select>
            {isSetOp(a.op)
              ? <span className="setpick"><span className="brace">{'{'}</span>{(pv?.states ?? []).map((s) => <button type="button" key={s} className={'opt' + (a.set?.includes(s) ? ' on' : '')} onClick={() => upd(i, { set: toggled(a.set ?? [], s) })}>{a.set?.includes(s) ? '✓ ' : ''}{s}</button>)}<span className="brace">{'}'}</span></span>
              : values
                ? <Select value={a.state} onChange={(e) => upd(i, { state: e.target.value })}><option value="" disabled hidden>value…</option>{values.map((s) => <option key={s}>{s}</option>)}</Select>
                : <input className="time-amount" type={pv?.type === 'symbolic' ? 'text' : 'number'} placeholder={pv?.type === 'symbolic' ? 'symbol…' : 'value…'} value={a.state} onChange={(e) => upd(i, { state: e.target.value })} />}
            {isRangeOp(a.op) && <><span className="cond-word">and</span><input className="time-amount" type="number" placeholder="value…" value={a.to ?? ''} onChange={(e) => upd(i, { to: e.target.value })} /></>}
            {pv?.type === 'range' && pv.unit && <span className="muted">{pv.unit}</span>}
            <button className="x" title="Remove" onClick={() => onChange(args.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
            {err && a.param && (a.state || a.set?.length) ? <small className="cond-err">{err}</small> : null}
          </div>
        )
      })}
      <div className="rule-add"><button onClick={() => onChange([...args, { param: ca.params[0]?.name ?? '', op: '=', state: '' }])}><Icon name="plus" size={12} /> condition on a parameter</button></div>
    </div>
  )
}

/** Parameters of an operation (name and entity / relationship), edited in a dialog. */
export function OpParamsSummary({ p, it, set }: { p: Project; it: ItemOf<'operation'>; set: SetPatch }) {
  const types = [...itemsOfKind(p, 'entity'), ...itemsOfKind(p, 'relationship')]
  const upd = (i: number, patch: Partial<OpParam>) => set({ params: it.params.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  return (
    <EditPopup title={`Parameters of ${it.title || 'operation'}`} lines={it.params.map((x) => paramText(p, x))} empty="No parameters" button="Edit parameters…">
      <div className="params">
        {it.params.map((x, i) => {
          const setData = (patch: Partial<Param>) => upd(i, { data: { ...x.data!, ...patch } })
          return (
            <ParamRow key={i}
              onRemove={() => set({ params: it.params.filter((_, j) => j !== i), pre: x.name && it.pre && usesNames(it.pre, [x.name]) ? null : it.pre, post: x.name ? it.post.filter((r) => !usesNames(r, [x.name])) : it.post, interrupt: x.name ? it.interrupt.filter((r) => !usesNames(r, [x.name])) : it.interrupt })}
              cells={[
                <input placeholder="name" value={x.name} onChange={(e) => { const name = e.target.value; set({ params: it.params.map((y, j) => (j === i ? { ...y, name } : y)), pre: x.name && name && it.pre ? renameName(it.pre, x.name, name) : it.pre, post: x.name && name ? it.post.map((r) => renameName(r, x.name, name)) : it.post, interrupt: x.name && name ? it.interrupt.map((r) => renameName(r, x.name, name)) : it.interrupt }) }} />,
                <Select value={x.data ? 'value' : 'of'} onChange={(e) => upd(i, e.target.value === 'value' ? { entity: '', data: { ...BLANK_PARAM } } : { data: undefined })}><option value="of">instance of</option><option value="value">value</option></Select>,
                x.data ? <DataTypeSelect x={x.data} onChange={setData} /> : <SingleRef value={x.entity || null} options={types} onChange={(v) => upd(i, { entity: v ?? '' })} />,
                ...(!x.data && p.items[x.entity]?.kind === 'entity' ? [<Select value={x.via ? `${x.via.from}|${x.via.rel}` : ''} onChange={(e) => { const [from, rel] = e.target.value.split('|'); upd(i, { via: rel ? { from, rel: rel as Id<'relationship'> } : undefined }) }}>
                  <option value="">named in the trace</option>
                  {it.params.filter((q, j) => j !== i && q.name && !q.data && p.items[q.entity]?.kind === 'entity').flatMap((q) => itemsOfKind(p, 'relationship').filter((r) => r.ends.some((e) => isA(p, q.entity as Id<'entity'>, e.entity))).map((r) => <option key={q.name + r.id} value={`${q.name}|${r.id}`}>found from {q.name} via {r.title || 'relationship'}</option>))}
                </Select>] : []),
              ]} />
          )
        })}
        <div className="rule-add"><button onClick={() => set({ params: [...it.params, { name: '', entity: '' }] })}><Icon name="plus" size={12} /> parameter</button></div>
      </div>
    </EditPopup>
  )
}

export function PromoteDefinition({ it }: { it: ItemOf<'definition'> }) {
  const p = useProject()
  const owners = [...itemsOfKind(p, 'entity'), ...itemsOfKind(p, 'relationship')]
  const first = it.body ? refsOf(it.body).map((x) => p.items[x]).find((x) => x?.kind === 'variable')?.parent : null
  const [owner, setOwner] = useState<Id | null>(null)
  const chosen = owner ?? first ?? owners[0]?.id ?? null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
      <SingleRef value={chosen} options={owners} onChange={setOwner} />
      <button disabled={!chosen} onClick={() => { const r = chosen && promoteDefinition(p, it.id, chosen as Id<'entity'>); if (r) { commit(() => r.project); select(r.id) } }}>Make variable</button>
    </div>
  )
}

export function DefParamsSummary({ it, set }: { it: ItemOf<'definition'>; set: SetPatch }) {
  const p = useProject()
  const types = itemsOfKind(p, 'entity')
  const upd = (i: number, patch: Partial<DefParam>) => set({ params: it.params.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  return (
    <EditPopup title={`Parameters of ${it.title || 'definition'}`} lines={it.params.map((x) => `${x.name || '?'}: ${p.items[x.entity]?.title ?? '?'}`)} empty="No parameters" button="Edit parameters…">
      <div className="params">
        {it.params.map((x, i) => (
          <ParamRow key={i}
            onRemove={() => set({ params: it.params.filter((_, j) => j !== i), body: x.name && it.body && usesNames(it.body, [x.name]) ? null : it.body })}
            cells={[
              <input placeholder="name" value={x.name} onChange={(e) => { const name = e.target.value.replace(/\s/g, ''); set({ params: it.params.map((y, j) => (j === i ? { ...y, name } : y)), body: x.name && name && it.body ? renameName(it.body, x.name, name) : it.body }) }} />,
              <SingleRef value={x.entity || null} options={types} onChange={(v) => upd(i, { entity: (v ?? '') as Id<'entity'> })} />,
            ]} />
        ))}
        <div className="rule-add"><button onClick={() => set({ params: [...it.params, { name: '', entity: '' as Id<'entity'> }] })}><Icon name="plus" size={12} /> parameter</button></div>
      </div>
    </EditPopup>
  )
}

export function DefBodySummary({ it, set }: { it: ItemOf<'definition'>; set: SetPatch }) {
  const p = useProject()
  const ctx = useMemo<Ctx>(() => ({ p, scope: Object.fromEntries(it.params.filter((x) => x.name && p.items[x.entity]?.kind === 'entity').map((x) => [x.name, x.entity])), self: it.id }), [p, it])
  const vars = useMemo(() => worldVariables(p), [p])
  return (
    <EditPopup title={`Condition of ${it.title || 'definition'}`} lines={[]} empty="No condition yet" button="Edit condition…" view={<WhenView e={it.body} />}>
      <ConditionEditor e={it.body} onChange={(body) => set({ body })} vars={vars} ctx={ctx} />
    </EditPopup>
  )
}

/** Precondition of an operation, edited in a dialog: any true / false condition over the old state and the parameters. */
export function PreSummary({ it, set }: { it: ItemOf<'operation'>; set: SetPatch }) {
  const p = useProject()
  const labels = useLabels()
  const ctx = useMemo(() => preCtx(p, it), [p, it])
  const navigate = useNavigate(it)
  const vars = useMemo(() => worldVariables(p), [p])
  return (
    <EditPopup title={`Precondition of ${it.title || 'operation'}`} lines={it.pre ? [renderText(labels, printExpr(elideAt(p, it.pre, ctx.scope), mention))] : []} empty="Always possible" button="Edit precondition…">
      <p className="muted">When the operation is <em>possible</em> at all, in the state before it: a law of the domain, not a goal. <b>Do not put safety conditions here</b> (‘only if the door is closed’ because opening would be hazardous): that hides the very UCAs the analysis should find. Safe guards come from the findings.</p>
      <ConditionEditor e={it.pre} onChange={(pre) => set({ pre })} vars={vars} ctx={ctx} navigate={navigate} bar={<OperationCheck op={it} />} />
    </EditPopup>
  )
}

/** Postcondition of an operation, edited in a dialog (`PostEditor`). */
export function PostSummary({ it, set, field = 'post' }: { it: ItemOf<'operation'>; set: SetPatch; field?: 'post' | 'interrupt' }) {
  const p = useProject()
  const labels = useLabels()
  const what = field === 'post' ? 'Postcondition' : 'Interrupted outcome'
  return (
    <EditPopup title={`${what} of ${it.title || 'operation'}`} lines={it[field].map((r) => renderText(labels, printExpr(elideAt(p, r, opCtx(p, it).scope), mention)))} empty={`No ${what.toLowerCase()}`} button={`Edit ${what.toLowerCase()}…`}>
      <PostEditor op={it} rows={it[field]} onChange={(rows) => set({ [field]: rows })} />
    </EditPopup>
  )
}
