import { elideAt } from '../../../model/lang/instances'
import { useMemo, useState } from 'react'
import { Select } from '../../common/Select'
import { useNavigate } from '../../condition/ExprEditor'
import { PostEditor } from '../../condition/PostEditor'
import { refsOf, renameName, usesNames } from '../../../model/expr/walk'
import { printExpr } from '../../../model/lang/text/print'
import type { TypeCtx } from '../../../model/lang/typing'
import { renderText } from '../../../model/project/labels'
import { createdEntity, worldVariables } from '../../../model/domain/relations'
import { updateItem } from '../../../model/project/edit'
import { Ref } from '../../common/Ref'
import { derivedOptions, derivedText, newDerivedName, paramText } from '../../../model/operation/operations'
import { opCtx, preCtx } from '../../../model/operation/precondition'
import { argError, paramCtx, paramSummary, usesParams } from '../../../model/stpa/actionParams'
import { askConfirm } from '../../common/dialogs'
import type { Param } from '../../../model/stpa/controlStructure'
import type { DefParam } from '../../../model/domain/definition'
import type { Derived, OpParam } from '../../../model/domain/operation'
import type { Id, ItemOf } from '../../../model/base/ids'
import type { Project } from '../../../model/project/item'
import { promoteDefinition } from '../../../model/domain/promote'
import { DataTypeSelect } from '../../formal/NamedTypes'
import { itemsOfKind } from '../../../model/project/tree'
import { mention } from '../../../model/base/mention'
import { commit, select, useLabels, useProject } from '../../common/projectHooks'
import { Icon } from '../../../render/Icon'
import { SingleRef } from '../../common/Fields'
import { OperationCheck } from '../../condition/Feasibility'
import { ConditionPopup } from './ConditionPopup'
import { BLANK_PARAM, EditPopup, ParamRow, SetPatch } from './detailsShared'



/** `ca`: the control action the parameters belong to; removing one that a UCA's parameter condition mentions asks first. */
export function ParamsSummary({ params, onChange, ca }: { params: Param[]; onChange: (p: Param[]) => void; ca?: Id<'ca'> }) {
  const p = useProject()
  return <EditPopup title="Edit parameters" lines={params.filter((x) => x.name).map((x) => paramSummary(p, x))} empty="No parameters" button="Edit parameters…"><ParamsEditor params={params} onChange={onChange} ca={ca} /></EditPopup>
}

/** The condition on the parameters of the UCA's control action ("dose is greater than 5 mg"): the same condition editor, offering only the parameters. */
export function ArgsSummary({ ca, uca, set }: { ca: ItemOf<'ca'>; uca: ItemOf<'uca'>; set: SetPatch }) {
  const p = useProject()
  const ctx = useMemo(() => paramCtx(p, ca), [p, ca])
  const error = argError(p, uca)
  return <ConditionPopup title="Edit condition on parameters" empty="No condition on parameters" button="Edit condition…" e={uca.argsWhen} onChange={(argsWhen) => set({ argsWhen })} vars={[]} ctx={ctx}
    summaryExtra={uca.argsWhen && error ? <small className="cond-err">{error}</small> : undefined} />
}

function ParamsEditor({ params, onChange, ca }: { params: Param[]; onChange: (p: Param[]) => void; ca?: Id<'ca'> }) {
  const p = useProject()
  const labels = useLabels()
  const remove = async (i: number) => {
    const uses = ca && params[i].name ? usesParams(p, ca, [params[i].name]) : []
    if (uses.length && !(await askConfirm(`${params[i].name} is used in the condition on parameters of ${uses.map((u) => labels[u.id]).join(', ')}. Deleting it removes the comparisons that mention it.`, { title: 'Delete parameter in use', confirm: 'Delete' }))) return
    onChange(params.filter((_, j) => j !== i))
  }
  const upd = (i: number, patch: Partial<Param>) => onChange(params.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  return (
    <div className="params">
      {params.map((x, i) => (
        <ParamRow key={i} onRemove={() => void remove(i)}
          cells={[<input placeholder="name" value={x.name} onChange={(e) => upd(i, { name: e.target.value })} />, <DataTypeSelect x={x} onChange={(patch) => upd(i, patch)} />]} />
      ))}
      <div className="rule-add"><button onClick={() => onChange([...params, BLANK_PARAM])}><Icon name="plus" size={12} /> parameter</button></div>
    </div>
  )
}

/** Parameters of an operation (name and entity / relationship), edited in a dialog. */
export function OpParamsSummary({ p, it, set }: { p: Project; it: ItemOf<'operation'>; set: SetPatch }) {
  const types = [...itemsOfKind(p, 'entity'), ...itemsOfKind(p, 'relationship')]
  const upd = (i: number, patch: Partial<OpParam>) => set({ params: it.params.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  return (
    <EditPopup title={`Parameters of ${it.title || 'operation'}`} lines={[...it.params.map((x) => paramText(p, x)), ...it.derived.map((d) => `${d.name || '?'} = ${derivedText(p, d)}`)]} empty="No parameters" button="Edit parameters…">
      <div className="params">
        {it.params.map((x, i) => {
          const setData = (patch: Partial<Param>) => upd(i, { data: { ...x.data!, ...patch } })
          const ent = x.entity && p.items[x.entity]?.kind === 'entity' ? (x.entity as Id<'entity'>) : null
          const title = ent ? p.items[ent]!.title.trim() || 'entity' : 'entity'
          const permanent = ent && !createdEntity(p, ent)
          const makeCreated = (params: OpParam[]) => commit((q) => updateItem(updateItem(q, it.id, { params }), ent!, { lifecycle: 'created' }))
          const kind = (v: string) => {
            if (v === 'value') return upd(i, { entity: '', data: { ...BLANK_PARAM }, new: undefined })
            const params = it.params.map((y, j) => (j === i ? { ...y, data: undefined, new: v === 'new' || undefined } : y))
            if (v === 'new' && permanent) makeCreated(params)
            else set({ params })
          }
          const details = x.new && !x.data && (permanent
            ? <span className="hint warn">A new {title} needs an entity whose instances come and go, but {title}’s are permanent. <button className="link" onClick={() => makeCreated(it.params)}>Make {title}’s instances created</button></span>
            : <span className="hint">Creates a {title}: it does not exist before the operation and does after.{ent && <> {title}’s instances are created by operations (<Ref id={ent} />).</>}</span>)
          return (
            <ParamRow key={i} details={details || undefined}
              onRemove={() => set({ params: it.params.filter((_, j) => j !== i), pre: x.name && it.pre && usesNames(it.pre, [x.name]) ? null : it.pre, post: x.name ? it.post.filter((r) => !usesNames(r, [x.name])) : it.post, interrupt: x.name ? it.interrupt.filter((r) => !usesNames(r, [x.name])) : it.interrupt })}
              cells={[
                <input placeholder="name" value={x.name} onChange={(e) => { const name = e.target.value; set({ params: it.params.map((y, j) => (j === i ? { ...y, name } : y)), pre: x.name && name && it.pre ? renameName(it.pre, x.name, name) : it.pre, post: x.name && name ? it.post.map((r) => renameName(r, x.name, name)) : it.post, interrupt: x.name && name ? it.interrupt.map((r) => renameName(r, x.name, name)) : it.interrupt }) }} />,
                <Select value={x.data ? 'value' : x.new ? 'new' : 'of'} title="An existing instance, a new one the operation creates (its entity's instances are then created by operations), or a value" onChange={(e) => kind(e.target.value)}><option value="of">instance of</option>{(!x.entity || ent) && <option value="new">new instance of</option>}<option value="value">value</option></Select>,
                x.data ? <DataTypeSelect x={x.data} onChange={setData} /> : <SingleRef prompt="Which entity or relationship is this parameter?" value={x.entity || null} options={types} onChange={(v) => upd(i, { entity: v ?? '', ...(v && p.items[v]?.kind !== 'entity' ? { new: undefined } : {}) })} />,
              ]} />
          )
        })}
        <div className="rule-add"><button onClick={() => set({ params: [...it.params, { name: '', entity: '' }] })}><Icon name="plus" size={12} /> parameter</button></div>
        <h4 className="derived-head" title="Instances found from a parameter through a relationship. They are never supplied by the caller.">Derived</h4>
        {it.derived.map((d, i) => {
          const options = derivedOptions(p, it)
          const cur = `${d.from}|${d.rel}|${d.entity}`
          const upd2 = (patch: Partial<Derived>) => set({ derived: it.derived.map((y, j) => (j === i ? { ...y, ...patch } : y)) })
          return (
            <ParamRow key={'d' + i}
              onRemove={() => set({ derived: it.derived.filter((_, j) => j !== i), pre: it.pre && usesNames(it.pre, [d.name]) ? null : it.pre, post: it.post.filter((r) => !usesNames(r, [d.name])), interrupt: it.interrupt.filter((r) => !usesNames(r, [d.name])) })}
              cells={[
                <input placeholder="name" value={d.name} onChange={(e) => { const name = e.target.value; set({ derived: it.derived.map((y, j) => (j === i ? { ...y, name } : y)), pre: d.name && name && it.pre ? renameName(it.pre, d.name, name) : it.pre, post: d.name && name ? it.post.map((r) => renameName(r, d.name, name)) : it.post, interrupt: d.name && name ? it.interrupt.map((r) => renameName(r, d.name, name)) : it.interrupt }) }} />,
                <Select value={cur} onChange={(e) => { const [from, rel, entity] = e.target.value.split('|'); upd2({ from, rel: rel, entity: entity }) }}>
                  {!options.some((o) => o.value === cur) && <option value={cur}>{d.from ? `? of ${d.from}` : 'choose…'}</option>}
                  {options.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}
                </Select>,
              ]} />
          )
        })}
        <div className="rule-add"><button disabled={!derivedOptions(p, it).length} title={derivedOptions(p, it).length ? '' : 'A parameter needs a relationship to a single instance of another entity'} onClick={() => { const o = derivedOptions(p, it)[0]; const [from, rel, entity] = o.value.split('|'); set({ derived: [...it.derived, { name: newDerivedName(p, it, entity), entity: entity, from, rel: rel }] }) }}><Icon name="plus" size={12} /> derived instance</button></div>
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
      <SingleRef prompt="Which entity or relationship should the new variable belong to?" value={chosen} options={owners} onChange={setOwner} />
      <button disabled={!chosen} onClick={() => { const r = chosen && promoteDefinition(p, it.id, chosen); if (r) { commit(() => r.project); select(r.id) } }}>Make variable</button>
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
              <SingleRef prompt="Which entity or relationship is this parameter?" value={x.entity || null} options={types} onChange={(v) => upd(i, { entity: (v ?? '') })} />,
            ]} />
        ))}
        <div className="rule-add"><button onClick={() => set({ params: [...it.params, { name: '', entity: '' }] })}><Icon name="plus" size={12} /> parameter</button></div>
      </div>
    </EditPopup>
  )
}

export function DefBodySummary({ it, set }: { it: ItemOf<'definition'>; set: SetPatch }) {
  const p = useProject()
  const ctx = useMemo<TypeCtx>(() => ({ p, bindings: Object.fromEntries(it.params.filter((x) => x.name && p.items[x.entity]?.kind === 'entity').map((x) => [x.name, x.entity])), self: it.id }), [p, it])
  const vars = useMemo(() => worldVariables(p), [p])
  return <ConditionPopup title={`Condition of ${it.title || 'definition'}`} e={it.body} onChange={(body) => set({ body })} vars={vars} ctx={ctx} />
}

/** Precondition of an operation, edited in a dialog: any true / false condition over the old state and the parameters. */
export function PreSummary({ it, set }: { it: ItemOf<'operation'>; set: SetPatch }) {
  const p = useProject()
  const ctx = useMemo(() => preCtx(p, it), [p, it])
  const navigate = useNavigate(it)
  const vars = useMemo(() => worldVariables(p), [p])
  return (
    <ConditionPopup title={`Precondition of ${it.title || 'operation'}`} empty="Always possible" button="Edit precondition…" e={it.pre} onChange={(pre) => set({ pre })} vars={vars} ctx={ctx} navigate={navigate}
      note={<p className="muted">When the operation is <em>possible</em>, judged on the state before it. <b>Do not put safety conditions here</b>: that hides the unsafe control actions the analysis should find. Guards come from the findings.</p>} />
  )
}

/** Postcondition of an operation, edited in a dialog (`PostEditor`). */
export function PostSummary({ it, set, field = 'post' }: { it: ItemOf<'operation'>; set: SetPatch; field?: 'post' | 'interrupt' }) {
  const p = useProject()
  const labels = useLabels()
  const what = field === 'post' ? 'Postcondition' : 'Interrupted outcome'
  return (
    <EditPopup title={`${what} of ${it.title || 'operation'}`} lines={it[field].map((r) => renderText(labels, printExpr(elideAt(p, r, opCtx(p, it).bindings), mention)))} empty={`No ${what.toLowerCase()}`} button={`Edit ${what.toLowerCase()}…`} check={<OperationCheck op={it} rows={it[field]} />}>
      <PostEditor op={it} rows={it[field]} onChange={(rows) => set({ [field]: rows })} bare />
    </EditPopup>
  )
}


