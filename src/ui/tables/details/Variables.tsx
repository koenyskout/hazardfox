import { useState, type ReactNode } from 'react'
import { Select } from '../../common/Select'
import { ConditionPopup } from './ConditionPopup'
import { selfBindings, withSelf } from '../../../model/lang/instances'
import { ComputedEditor } from '../../condition/PostEditor'
import { say } from '../../../model/lang/text/sentence'
import { HOLE } from '../../../model/expr/build'
import { printExpr } from '../../../model/lang/text/print'
import { renderText } from '../../../model/project/labels'
import { controlledBy, updatedBy, updates } from '../../../model/stpa/processModel'
import { worldVariables } from '../../../model/domain/relations'
import { refinedBy } from '../../../model/domain/refinement'
import { describeStates, valuesOf } from '../../../model/types/typeSpec'
import { computedOf, otherwiseOf, type Rule, rulesOf, type Variable } from '../../../model/domain/variable'
import type { Id, Item } from '../../../model/base/ids'
import { defineType } from '../../../model/domain/namedTypes'
import { updateItem } from '../../../model/project/edit'
import { EnumTypeDialog, VariableRangeDialog } from '../../formal/NamedTypes'
import { itemsOfKind } from '../../../model/project/tree'
import { mention } from '../../../model/base/mention'
import { askText } from '../../common/dialogs'
import { commit, useLabels, useProject } from '../../common/projectHooks'
import { Icon } from '../../../render/Icon'
import { Modal } from '../../common/Modal'
import { Picker } from '../../common/Picker'
import { Field, TextInput } from '../../common/Fields'
import { Ref } from '../../common/Ref'
import { SetPatch } from './detailsShared'



export function RulesSummary({ it, set }: { it: Variable; set: SetPatch }) {
  const p = useProject()
  const labels = useLabels()
  const [open, setOpen] = useState(false)
  const computed = computedOf(it)
  const lines = rulesOf(it).map((r) => `${r.state || '?'} when ${renderText(labels, say(p, r.when)) || '?'}`)
  return (
    <div className="ctx-summary">
      {computed ? <span>= {renderText(labels, printExpr(computed, mention))}</span> : lines.length ? (
        <ul>
          {lines.map((l, i) => <li key={i}>{i ? 'else ' : ''}{l}</li>)}
          <li>otherwise {otherwiseOf(it) || 'unknown'}</li>
        </ul>
      ) : <span className="muted">Not computed: set directly</span>}
      <button type="button" onClick={() => setOpen(true)}><Icon name="pencil" size={12} /> Edit…</button>
      {open && (
        <Modal title={`Compute ${it.title || 'variable'} from other variables`} onClose={() => setOpen(false)} wide>
          {computed
            ? <>
                <p className="muted">The value always follows from other world variables, also after an operation.</p>
                <ComputedEditor v={it} e={computed} onChange={(e) => set({ computed: e })} />
                <div className="rule-add"><button onClick={() => set({ computed: null })}>Use rules instead</button></div>
              </>
            : <>
                <p className="muted">Rules are checked in order; the first whose condition holds decides the value.</p>
                <RulesEditor it={it} set={set} />
                {!rulesOf(it).length && <div className="rule-add"><button onClick={() => set({ computed: HOLE })}><Icon name="plus" size={12} /> defined value (an expression)</button></div>}
              </>}
          <div className="modal-actions"><button className="primary" onClick={() => setOpen(false)}>Done</button></div>
        </Modal>
      )}
    </div>
  )
}

/** Refinement: the variable's value as a function of lower-level world variables; rules are tried in order. */
function RulesEditor({ it, set }: { it: Variable; set: SetPatch }) {
  const p = useProject()
  const vars = worldVariables(p).filter((v) => v.id !== it.id)
  const values = valuesOf(it)
  const value = (v: string, on: (v: string) => void, placeholder: string) => values
    ? <Select value={v} onChange={(e) => on(e.target.value)}><option value="">{placeholder}</option>{values.map((s) => <option key={s}>{s}</option>)}</Select>
    : <TextInput value={v} onChange={on} placeholder={placeholder} />
  const upd = (i: number, r: Partial<Rule>) => set({ rules: rulesOf(it).map((x, j) => (j === i ? { ...x, ...r } : x)) })
  const name = <b>{it.title || 'the variable'}</b>
  return (
    <div className="rules">
      {!rulesOf(it).length && <p className="muted">No rules: {name} gets its value directly in each trace.</p>}
      {rulesOf(it).map((r, i) => (
        <div key={i} className="rule">
          <div className="rule-head"><span>{i ? 'Else, ' : ''}{name} is</span>{value(r.state, (v) => upd(i, { state: v }), 'value…')}<span>when</span></div>
          <ConditionPopup title={`Rule ${i + 1} of ${it.title || 'variable'}`} e={r.when.k === 'hole' ? null : withSelf(p, it, r.when)} onChange={(when) => upd(i, { when: when ?? HOLE })} vars={vars} ctx={{ p, bindings: selfBindings(p, it) }} />
          <button className="x rule-x" title="Remove rule" onClick={() => set({ rules: rulesOf(it).filter((_, j) => j !== i) })}><Icon name="x" size={12} /></button>
        </div>
      ))}
      {rulesOf(it).length > 0 && <div className="rule-head"><span>Otherwise, {name} is</span>{value(otherwiseOf(it), (v) => set({ otherwise: v }, 'otherwise'), 'unknown')}</div>}
      <div className="rule-add"><button onClick={() => set({ rules: [...rulesOf(it), { state: '', when: HOLE }] })}><Icon name="plus" size={12} /> rule</button></div>
    </div>
  )
}

/** Variables owned by an item, with a picker to add one about a world variable (or a new one). */
export function OwnedVars(props: { vars: Variable[]; add: string; options?: Item[]; prompt?: string; onAdd?: (world: Id) => void; onNew?: () => void }) {
  return (
    <div className="reflist">
      {props.vars.map((v) => <Ref key={v.id} id={v.id} />)}
      {props.onNew ? <button className="link" onClick={props.onNew}>{props.add}</button>
        : <Picker prompt={props.prompt} options={props.options ?? []} onPick={(id) => id && props.onAdd?.(id)}><span className="muted">{props.add}</span></Picker>}
    </div>
  )
}

/** How a variable is connected through the layers: world → signals → beliefs, and what controls it. */
/** Read-only summary of a range variable's type; editing happens in a popup. */
export function RangeFields({ v }: { v: Variable }) {
  const p = useProject()
  const [open, setOpen] = useState(false)
  const save = async () => {
    const n = await askText({ title: 'Save range as a type', label: 'Name for this numeric range', initial: v.title, confirm: 'Save' })
    if (n && !p.rangeTypes?.[n]) { commit((q) => defineType(q, 'range', n, { min: v.min, max: v.max, unit: v.unit })); commit((q) => updateItem(q, v.id, { rangeType: n })) }
  }
  return (
    <Field label="Numeric range">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
        <span>{v.rangeType && <b>{v.rangeType} · </b>}{describeStates(v)}</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => setOpen(true)}><Icon name="pencil" size={12} /> Edit…</button>
          {!v.rangeType && <button className="btn" style={{ whiteSpace: 'nowrap' }} onClick={save} title="Share this range with other variables"><Icon name="save" size={12} /> Save as shared type</button>}
        </div>
      </div>
      {open && <VariableRangeDialog v={v} onClose={() => setOpen(false)} />}
    </Field>
  )
}

export function VariableLinks({ v }: { v: Variable }) {
  const p = useProject()
  const all = itemsOfKind(p, 'variable')
  const rows: [string, Id[]][] = v.layer === 'domain'
    ? [['Part of', refinedBy(p, v.id).map((x) => x.id)], ['Observed as', all.filter((x) => x.layer === 'signal' && x.about === v.id).map((x) => x.id)], ['Believed as', all.filter((x) => x.layer === 'belief' && x.about === v.id).map((x) => x.id)], ['Controlled by', controlledBy(p, v.id).map((c) => c.id)]]
    : v.layer === 'signal' ? [['Updates beliefs', updates(p, v).map((x) => x.id)]]
    : v.layer === 'belief' ? [['Updated from signals', updatedBy(p, v).map((x) => x.id)]] : []
  return rows.map(([label, ids]) => (
    <Field key={label} label={label}>
      <div className="reflist">{ids.length ? ids.map((id) => <Ref key={id} id={id} />) : <span className="muted">none</span>}</div>
    </Field>
  ))
}

/** Choose a named, reusable state list for an enum variable or parameter, or save its own states as one. */
export function EnumTypePicker({ x, name, onChange, children }: { x: { enumType: string; states: string[]; ordered?: boolean }; name: string; onChange: (patch: { enumType?: string; ordered?: boolean }) => void; children?: ReactNode }) {
  const p = useProject()
  const [isNew, setNew] = useState(false)
  const [edit, setEdit] = useState(false)
  const names = Object.keys(p.enumTypes ?? {}).sort()
  const save = async () => {
    const n = await askText({ title: 'Save states as a type', label: 'Name for this state list', initial: name, confirm: 'Save' })
    if (n && !p.enumTypes?.[n]) { commit((q) => defineType(q, 'enum', n, { states: x.states, ordered: !!x.ordered })); onChange({ enumType: n }) }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {children}
      {x.enumType && <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span className="muted">{x.states.join(x.ordered ? ' < ' : ' | ')}</span><button className="icon-btn" aria-label="Edit type" title="Edit this type" onClick={() => setEdit(true)}><Icon name="pencil" size={13} /></button></div>}
      {edit && <EnumTypeDialog edit={x.enumType} onClose={() => setEdit(false)} />}
      {!x.enumType && x.states.length > 1 && <label className="check" style={{ gap: 6, alignItems: 'center' }} title="The order of the states is their ranking (first = lowest), so conditions can use ‘less than’ and ‘at least’."><input type="checkbox" checked={!!x.ordered} onChange={(e) => onChange({ ordered: e.target.checked })} /><Icon name="ordered" size={14} /> <b>ordered</b> <span className="muted">first = lowest</span></label>}
      {!x.enumType && (x.states.length > 0
        ? <div><button className="btn" onClick={save} title="Share these states with other variables"><Icon name="save" size={12} /> Save as shared type</button></div>
        : names.length === 0 && <div><button className="btn" onClick={() => setNew(true)} title="Define a shared state list">New shared type…</button></div>)}
      {isNew && <EnumTypeDialog onClose={() => setNew(false)} then={(n) => onChange({ enumType: n })} />}
    </div>
  )
}


