import { itemsOfKind } from '../../model/project/tree'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Select } from '../common/Select'
import { StringList } from '../common/StringList'
import { applyStructType, blankField, defineType, nestableStructs, removeType, renameType, type TypeFamily, typeNames, usersOfType } from '../../model/domain/namedTypes'
import { updateItem } from '../../model/project/edit'
import { describeStates, type RangeType, type StructField, type SymbolicType, type TypeSpec } from '../../model/types/typeSpec'
import { normSym, SYMBOLIC_DEFAULT, symProps } from '../../model/types/symbolic'
import type { Project } from '../../model/project/item'
import { type Variable } from '../../model/domain/variable'
import type { Param } from '../../model/stpa/controlStructure'
import { commit, useProject } from '../common/projectHooks'
import { Field, NumberInput, TextInput } from '../common/Fields'
import { Modal } from '../common/Modal'
import { Icon } from '../../render/Icon'
import { askText } from '../common/dialogs'



const show = (t: RangeType) => describeStates({ type: 'range', states: [], rules: [], ...t } as unknown as Variable)

/** Popup to create (`name` null) or edit a named range type. `then` gets the saved name. */
function RangeTypeDialog({ name, init, onClose, then }: { name: string | null; init?: RangeType; onClose: () => void; then?: (name: string) => void }) {
  const p = useProject()
  const [n, setN] = useState(name ?? '')
  const [t, setT] = useState<RangeType>((name && p.rangeTypes?.[name]) || init || { min: null, max: null, unit: '' })
  const taken = n.trim() !== name && !!p.rangeTypes?.[n.trim()]
  const bad = !n.trim() ? 'Name required' : taken ? 'Name already used' : t.min !== null && t.max !== null && t.min > t.max ? 'Min is above max' : ''
  const users = name ? usersOfType(p, 'range', name).length : 0
  const save = () => {
    const nm = n.trim()
    commit((q) => defineType(name && nm !== name ? renameType(q, 'range', name, nm) : q, 'range', nm, t))
    then?.(nm)
    onClose()
  }
  return (
    <Modal title={name ? `Numeric range type ${name}` : 'New numeric range type'} onClose={onClose}>
      <Field single label="Name"><TextInput autoFocus value={n} onChange={setN} placeholder="Name" /></Field>
      <div className="two">
        <Field single label="Min"><NumberInput value={t.min} onChange={(min) => setT({ ...t, min })} /></Field>
        <Field single label="Max"><NumberInput value={t.max} onChange={(max) => setT({ ...t, max })} /></Field>
        <Field single label="Unit"><TextInput value={t.unit} onChange={(unit) => setT({ ...t, unit })} placeholder="Unit" /></Field>
      </div>
      {users > 1 && <p className="muted">Used by {users} variables; they all follow this change.</p>}
      {bad && <p className="muted">{bad}</p>}
      <div className="modal-actions">
        {name && <button className="icon-btn danger" aria-label="Delete type" onClick={() => { commit((q) => removeType(q, 'range', name)); onClose() }} title="Delete type (variables keep their current bounds)"><Icon name="trash" size={15} /></button>}
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!!bad} onClick={save}><Icon name="save" size={13} /> Save</button>
      </div>
    </Modal>
  )
}

export const VariableRangeDialog = ({ v, onClose }: { v: Variable; onClose: () => void }) =>
  <RangeDialog title={`Numeric range of ${v.title || 'variable'}`} value={v} onClose={onClose} onApply={(patch) => commit((q) => updateItem(q, v.id, patch))} />

/** Popup to choose a range type (existing or new) or give custom bounds, for a variable or parameter. */
function RangeDialog({ title, value, onClose, onApply }: { title: string; value: { rangeType: string; min: number | null; max: number | null; unit: string }; onClose: () => void; onApply: (patch: { rangeType: string; min?: number | null; max?: number | null; unit?: string }) => void }) {
  const p = useProject()
  const [type, setType] = useState(value.rangeType)
  const [t, setT] = useState<RangeType>({ min: value.min, max: value.max, unit: value.unit })
  const [creating, setCreating] = useState(false)
  const types = Object.keys(p.rangeTypes ?? {}).sort()
  const cur = type ? p.rangeTypes![type] : t
  const apply = () => { onApply(type ? { rangeType: type } : { rangeType: '', ...t }); onClose() }
  return (
    <Modal title={title} onClose={onClose}>
      <Field single label="Type">
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {types.length > 0 && <Select style={{ flex: 1, minWidth: 0 }} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Custom</option>
            {types.map((x) => <option key={x} value={x}>{x} ({show(p.rangeTypes![x])})</option>)}
          </Select>}
          <button className="btn" style={{ whiteSpace: 'nowrap', flex: 'none' }} onClick={() => setCreating(true)}><Icon name="plus" size={12} /> New type…</button>
        </div>
      </Field>
      {type ? <p className="muted">{show(cur)} — edit the type in Domain model → Types.</p> : (
        <div className="two">
          <Field single label="Min"><NumberInput value={t.min} onChange={(min) => setT({ ...t, min })} /></Field>
          <Field single label="Max"><NumberInput value={t.max} onChange={(max) => setT({ ...t, max })} /></Field>
          <Field single label="Unit"><TextInput value={t.unit} onChange={(unit) => setT({ ...t, unit })} placeholder="Unit" /></Field>
        </div>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="primary" onClick={apply}>Apply</button>
      </div>
      {creating && <RangeTypeDialog name={null} init={type ? undefined : t} onClose={() => setCreating(false)} then={setType} />}
    </Modal>
  )
}

/** A titled section of the Types page: heading, one-line explanation, "+ New" button, then the type cards. */
function Section({ title, hint, onNew, children }: { title: string; hint: string; onNew: () => void; children: React.ReactNode }) {
  return (
    <section className="types-section">
      <h2>{title}</h2>
      <p className="hint">{hint}</p>
      <div className="toolbar"><button onClick={onNew}><Icon name="plus" /> Add {title.toLowerCase().replace(/s$/, '')}</button></div>
      <div className="types-list">{children}</div>
    </section>
  )
}

/** One line per type: name, short definition, usage count, Edit and delete. */
function TypeRow({ name, def, vars, onEdit, onDelete, deleteTip }: { name: string; def: ReactNode; vars: Variable[]; onEdit: () => void; onDelete: () => void; deleteTip: string }) {
  return (
    <div className="type-row">
      <strong className="type-name">{name}</strong>
      <span className="type-def">{def}</span>
      <span className="type-used muted" title={vars.map((v) => v.title || 'untitled').join(', ')}>{vars.length ? `${vars.length} ${vars.length === 1 ? 'variable' : 'variables'}` : 'not used'}</span>
      <span className="type-actions"><button className="btn" onClick={onEdit}><Icon name="pencil" size={12} /> Edit</button><button className="icon-btn danger" aria-label="Delete type" onClick={onDelete} title={deleteTip}><Icon name="trash" size={15} /></button></span>
    </div>
  )
}

/** Footer of the "new type" dialogs: the name problem (if any) and Cancel / Create. */
const CreateActions = ({ name, bad, onClose, onCreate, label = 'Create' }: { name: string; bad: string; onClose: () => void; onCreate: () => void; label?: string }) => (
  <>
    {bad && name !== '' && <p className="muted">{bad}</p>}
    <div className="modal-actions">
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="primary" disabled={!!bad} onClick={onCreate}>{label === 'Save' && <Icon name="save" size={13} />} {label}</button>
    </div>
  </>
)

interface FamilyView {
  family: TypeFamily
  title: string
  hint: string
  empty: string
  /** One line describing a type. */
  summary: (p: Project, name: string) => ReactNode
  /** Variables that follow the type. */
  users: (p: Project, name: string) => Variable[]
  deleteTip: string
  Dialog: (a: { edit: string | null; onClose: () => void }) => ReactNode
}

const FAMILIES: FamilyView[] = [
  { family: 'range', title: 'Numeric range types', hint: 'A numeric range with a unit that several variables share.', empty: 'No numeric range types yet.', summary: (p, n) => show(p.rangeTypes![n]), users: (p, n) => usersOfType(p, 'range', n), deleteTip: 'Delete type (variables keep their bounds)', Dialog: ({ edit, onClose }) => <RangeTypeDialog name={edit} onClose={onClose} /> },
  { family: 'enum', title: 'Enum types', hint: 'Shared lists of states. A variable can also keep its own.', empty: 'No enum types yet. Create one here, or from a variable’s States with “Save as type…”.', summary: (p, n) => p.enumTypes![n].states.join(p.enumTypes![n].ordered ? ' < ' : ', ') || 'no states', users: (p, n) => usersOfType(p, 'enum', n), deleteTip: 'Delete type (variables keep their states)', Dialog: ({ edit, onClose }) => <EnumTypeDialog edit={edit ?? undefined} onClose={onClose} /> },
  { family: 'symbolic', title: 'Symbolic types', hint: 'Types whose values are plain symbols. The properties decide which comparisons and checks apply.', empty: 'No symbolic types yet.', summary: (p, n) => symbolicText(p.symbolicTypes![n]), users: (p, n) => usersOfType(p, 'symbolic', n), deleteTip: 'Delete type (variables keep their properties)', Dialog: ({ edit, onClose }) => <SymbolicTypeDialog edit={edit ?? undefined} onClose={onClose} /> },
  { family: 'struct', title: 'Struct types', hint: 'Groups of fields. Applying one to an entity adds a world variable per field.', empty: 'No struct types yet.', summary: (p, n) => p.structTypes![n].fields.map((f) => f.name).filter(Boolean).join(', ') || 'no fields', users: (p, n) => usersOfType(p, 'struct', n), deleteTip: 'Delete type (existing variables stay)', Dialog: ({ edit, onClose }) => <StructTypeDialog edit={edit ?? undefined} onClose={onClose} /> },
]

/** The types of one family: a card per type, create / edit through the family's dialog, delete. */
function FamilySection(f: FamilyView) {
  const p = useProject()
  const [edit, setEdit] = useState<string | null | undefined>(undefined)
  const names = typeNames(p, f.family).sort()
  return (
    <Section title={f.title} hint={f.hint} onNew={() => setEdit(null)}>
      {!names.length && <p className="empty">{f.empty}</p>}
      {names.map((n) => <TypeRow key={n} name={n} def={f.summary(p, n)} vars={f.users(p, n)} onEdit={() => setEdit(n)} onDelete={() => commit((q) => removeType(q, f.family, n))} deleteTip={f.deleteTip} />)}
      {edit !== undefined && <f.Dialog edit={edit} onClose={() => setEdit(undefined)} />}
    </Section>
  )
}

/** Domain model Types tab: range, enum, symbolic and struct types as sections of cards. */
export function TypesPage() {
  return (
    <div className="page types-page">
      <p className="hint">Named types are shared by variables and control-action parameters: change one and all users follow. <b>Numeric range</b>: numbers with bounds and a unit. <b>Enum</b>: a fixed list of states. <b>Symbolic</b>: plain symbols, optionally ordered. <b>Struct</b>: a group of fields.</p>
      {FAMILIES.map((f) => <FamilySection key={f.family} {...f} />)}
    </div>
  )
}

/** Table cell for a variable's range: type name and bounds, click to change them in a popup. Empty for other types. */
export function RangeCell({ v }: { v: Variable }) {
  const [open, setOpen] = useState(false)
  if (v.type !== 'range') return null
  return (
    <>
      <button className="btn" title={`Change numeric range type (${v.rangeType || 'custom'})`} style={{ flex: 'none', whiteSpace: 'nowrap', fontSize: 11, padding: '1px 6px' }} onClick={(e) => { e.stopPropagation(); setOpen(true) }}>{v.rangeType ? <b>{v.rangeType} </b> : null}{describeStates(v)}</button>
      {open && <VariableRangeDialog v={v} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Popup to create a named, reusable state list (enum type). `then` gets the saved name. */
export function EnumTypeDialog({ init, ordInit, edit, onClose, then }: { init?: string[]; ordInit?: boolean; edit?: string; onClose: () => void; then?: (name: string) => void }) {
  const p = useProject()
  const [n, setN] = useState(edit ?? '')
  const [states, setStates] = useState<string[]>(init ?? (edit ? p.enumTypes?.[edit]?.states : undefined) ?? [])
  const [ordered, setOrdered] = useState(init ? !!ordInit : !!(edit && p.enumTypes?.[edit]?.ordered))
  const nm = n.trim()
  const bad = !nm ? 'Name required' : nm !== edit && p.enumTypes?.[nm] ? 'Name already used' : ''
  const save = () => { commit((q) => defineType(edit && nm !== edit ? renameType(q, 'enum', edit, nm) : q, 'enum', nm, { states: states.map((x) => x.trim()).filter(Boolean), ordered: ordered })); then?.(nm); onClose() }
  return (
    <Modal title={edit ? `Edit enumeration type “${edit}”` : 'New enumeration type'} onClose={onClose}>
      {edit && <p className="hint">A shared type: changes apply to all {usersOfType(p, 'enum', edit).length} variable(s) that use it.</p>}
      <Field single label="Type name"><TextInput autoFocus value={n} onChange={setN} placeholder="Name" /></Field>
      <Field single label="States"><StringList bullet value={states} onChange={setStates} placeholder="State" addLabel="Add state" /></Field>
      <label className="check" style={{ gap: 6, alignItems: 'center' }} title="The list order is the ranking (first = lowest), so conditions can use ‘less than’ and ‘at least’."><input type="checkbox" checked={ordered} onChange={(e) => setOrdered(e.target.checked)} /><Icon name="ordered" size={14} /> <b>ordered</b> <span className="muted">first = lowest</span></label>
      <CreateActions name={n} bad={bad} label={edit ? 'Save' : 'Create'} onClose={onClose} onCreate={save} />
    </Modal>
  )
}

/** Reusable state lists of enum variables, editable here; users follow the change. */
/** Field rows of a struct type (name, type, own states) with add / remove; `self` is the type's name, to keep nesting acyclic. */
function StructFields({ self, fields, onChange }: { self: string; fields: StructField[]; onChange: (f: StructField[]) => void }) {
  const p = useProject()
  const set = (i: number, patch: Partial<StructField>) => onChange(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)))
  return (
    <>
      {fields.map((f, i) => (
        <tr key={i}>
          <td><input value={f.name} placeholder="Field" onChange={(e) => set(i, { name: e.target.value })} /></td>
          <td>
            <DataTypeSelect x={f} own="only for this field" structs={nestableStructs(p, self)}
              onChange={(patch) => {
                const en = patch.enumType ? p.enumTypes?.[patch.enumType] : null, r = patch.rangeType ? p.rangeTypes?.[patch.rangeType] : null
                set(i, { ...patch, ...(r ?? {}), ...(en ? { states: [...en.states], ordered: en.ordered } : {}) } as Partial<StructField>)
              }} />
            {!f.structType && (f.type === 'enum' || f.type === 'set') && !f.enumType && <><StringList value={f.states} onChange={(v) => set(i, { states: v })} placeholder="State" addLabel="Add state" /><label className="check" style={{ gap: 6 }} title="The list order is the ranking (first = lowest)"><input type="checkbox" checked={!!f.ordered} onChange={(e) => set(i, { ordered: e.target.checked })} /> ordered</label></>}
          </td>
          <td><button className="icon-btn danger" aria-label="Remove field" title="Remove field" onClick={() => onChange(fields.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button></td>
        </tr>
      ))}
      <tr><td colSpan={3}><button className="btn" onClick={() => onChange([...fields, blankField()])}><Icon name="plus" size={12} /> Field</button></td></tr>
    </>
  )
}

/** Popup to create a struct type: name and fields together. */
function StructTypeDialog({ edit, onClose }: { edit?: string; onClose: () => void }) {
  const p = useProject()
  const [n, setN] = useState(edit ?? '')
  const [fields, setFields] = useState<StructField[]>(edit ? p.structTypes![edit].fields : [blankField()])
  const nm = n.trim()
  const bad = !nm ? 'Name required' : nm !== edit && p.structTypes?.[nm] ? 'Name already used' : ''
  const save = () => { commit((q) => defineType(edit && nm !== edit ? renameType(q, 'struct', edit, nm) : q, 'struct', nm, { fields: fields.filter((f) => f.name.trim()) })); onClose() }
  return (
    <Modal title={edit ? `Edit struct type “${edit}”` : 'New struct type'} onClose={onClose} wide>
      <Field single label="Name"><TextInput autoFocus value={n} onChange={setN} placeholder="Name" /></Field>
      <table className="grid"><thead><tr><th>Field</th><th>Type</th><th /></tr></thead><tbody><StructFields self={edit ?? nm} fields={fields} onChange={setFields} /></tbody></table>
      <CreateActions name={n} bad={bad} label={edit ? 'Save' : 'Create'} onClose={onClose} onCreate={save} />
    </Modal>
  )
}

/** "+ struct…" for an owner: pick a struct type and a name to create its field variables. */
export function ApplyStruct({ parent }: { parent: string }) {
  const p = useProject()
  const names = Object.keys(p.structTypes ?? {}).sort()
  if (!names.length) return null
  return (
    <Select value="" onChange={async (e) => {
      const t = e.target.value
      const n = t && await askText({ title: `Add ${t}`, label: `Name of the ${t}`, confirm: 'Add' })
      if (n) commit((q) => applyStructType(q, t, n, parent))
    }}>
      <option value="">+ struct…</option>
      {names.map((x) => <option key={x}>{x}</option>)}
    </Select>
  )
}

const symbolicText = (t: SymbolicType) => {
  const n = normSym(t), l = [n.ordered && 'ordered', n.unique && 'unique', n.monotonic && 'monotonic', n.sequential && 'sequential', n.time && 'time'].filter(Boolean)
  return l.join(', ') || 'no properties'
}

const PROPS: { key: 'ordered' | 'unique' | 'monotonic' | 'sequential' | 'time'; tip: string; info: string }[] = [
  { key: 'ordered', tip: 'Values have an order (is less than / at least …); natural order of the symbols, t2 before t10', info: 'Values have an order, so conditions can use “less than” and “at least”.' },
  { key: 'unique', tip: 'Every new value differs from all earlier ones (IDs, nonces); a repeat in a trace is a replay', info: 'Every new value differs from all earlier ones. A repeat in a trace is flagged as a replay.' },
  { key: 'monotonic', tip: 'The value never decreases over time (timestamps, counters); implies ordered', info: 'The value never decreases. A decrease in a trace is flagged as stale data.' },
  { key: 'time', tip: 'The values are points in time (600, 10:05, 2026-12-10T10:05); subtracting two gives a duration in seconds; implies ordered', info: 'The values are points in time, written as seconds (600, 10 min), a clock time (10:05) or a date (2026-12-10T10:05). Conditions can subtract two to get a duration (Received − Sent > 5 min).' },
  { key: 'sequential', tip: 'Each change goes to the direct successor (sequence numbers: t3 → t4); a jump is a lost value; implies ordered', info: 'Each change goes to the next value. A jump in a trace is flagged as a lost value.' },
]
type PropKey = (typeof PROPS)[number]['key']
/** What each property implies (shown nested in the detailed list). */
const PROP_TREE: unknown[][] = [['ordered', ['monotonic'], ['sequential'], ['time']], ['unique']]
/** The properties of a symbolic type as checkboxes (`detailed`: nested by implication, each with an explanation); monotonic / sequential imply ordered. */
function SymbolicProps({ t, onChange, detailed }: { t: SymbolicType; onChange: (t: SymbolicType) => void; detailed?: boolean }) {
  const n = normSym(t)
  const forced = (k: string) => (k === 'ordered' && (n.monotonic || n.sequential || n.time))
  const row = (key: PropKey, kids: unknown[] = []): ReactNode => {
    const { tip, info } = PROPS.find((x) => x.key === key)!
    return (
      <div key={key} title={tip}>
        <label className="check" style={{ gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={!!n[key]} disabled={forced(key)} onChange={(e) => onChange(normSym({ ...t, [key]: e.target.checked }))} />
          <Icon name={key} size={14} /> <b>{key}</b>
        </label>
        {detailed && <div className="muted" style={{ fontSize: 12, margin: '1px 0 0 24px' }}>{info}</div>}
        {detailed && kids.length > 0 && <div style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '8px 0 0 12px', paddingLeft: 12, borderLeft: '2px solid var(--line)' }}>{kids.map((k) => { const [kk, ...rest] = k as [PropKey, ...unknown[]]; return row(kk, rest) })}</div>}
      </div>
    )
  }
  if (detailed) return <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{PROP_TREE.map(([k, ...rest]) => row(k as PropKey, rest))}</div>
  return (
    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
      {PROPS.map(({ key }) => row(key))}
    </div>
  )
}

/** Popup to create a named symbolic (opaque) type. `then` gets the saved name. */
/** Popup to create a named symbolic (opaque) type, or with `edit` (a type's name) to rename it and change its properties. */
function SymbolicTypeDialog({ init, edit, name, onClose, then }: { init?: SymbolicType; edit?: string; /** suggested name of a new type */ name?: string; onClose: () => void; then?: (name: string) => void }) {
  const p = useProject()
  const [n, setN] = useState(edit ?? (name && !p.symbolicTypes?.[name] ? name : ''))
  const [t, setT] = useState<SymbolicType>(init ?? (edit ? p.symbolicTypes?.[edit] : undefined) ?? SYMBOLIC_DEFAULT)
  const nm = n.trim()
  const bad = !nm ? 'Name required' : nm !== edit && p.symbolicTypes?.[nm] ? 'Name already used' : ''
  return (
    <Modal title={edit ? `Edit symbolic type “${edit}”` : 'New symbolic type'} onClose={onClose}>
      <Field single label="Name"><TextInput autoFocus value={n} onChange={setN} placeholder="Name" /></Field>
      <Field label="Properties"><SymbolicProps detailed t={t} onChange={setT} /></Field>
      <CreateActions name={n} bad={bad} label={edit ? 'Save' : 'Create'} onClose={onClose} onCreate={() => { commit((q) => defineType(edit && nm !== edit ? renameType(q, 'symbolic', edit, nm) : q, 'symbolic', nm, t)); then?.(nm); onClose() }} />
    </Modal>
  )
}

/** For a variable or parameter of symbolic type: pick a named type (or own properties) and create one. */
export function SymbolicPicker({ x, onChange }: { x: Partial<SymbolicType> & { symbolicType?: string }; onChange: (patch: Partial<SymbolicType> & { symbolicType?: string }) => void }) {
  const [edit, setEdit] = useState(false)
  const t = symProps(x)
  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
      {x.symbolicType ? <><span className="muted">{symbolicText(t)}</span><button className="icon-btn" aria-label="Edit type" title="Edit this type" onClick={() => setEdit(true)}><Icon name="pencil" size={13} /></button>{edit && <SymbolicTypeDialog edit={x.symbolicType} onClose={() => setEdit(false)} />}</> : <SymbolicProps t={t} onChange={onChange} />}
    </div>
  )
}

/** Opaque named types (Timestamp, ID) whose values are symbolic constants; only the properties matter. */
type ParamData = TypeSpec
const rangeSum = (t: { min: number | null; max: number | null; unit: string }) => describeStates({ type: 'range', states: [], rules: [], ...t } as unknown as Variable)

const TypeLabel = ({ t, plus, children }: { t: 'range' | 'enum' | 'boolean' | 'symbolic' | 'period' | 'set' | 'struct' | 'instance'; plus?: boolean; children: ReactNode }) =>
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, position: 'relative', ...(plus ? { color: 'var(--accent)' } : {}) }}>{plus && <span style={{ position: 'absolute', left: -17, display: 'flex' }}><Icon name="plus" size={12} /></span>}<Icon name={`type-${t}`} size={13} />{children}</span>

const KINDS = ['boolean', 'enum', 'range', 'struct', 'symbolic', 'period', 'set', 'instance'] as const
type Kind5 = (typeof KINDS)[number]
const KIND_NAME = { range: 'Numeric range', enum: 'Enumeration', boolean: 'Boolean', symbolic: 'Symbolic', period: 'Period', set: 'Set', struct: 'Struct', instance: 'Reference' }

/** One popup for a parameter's datatype: kinds on the left; for the chosen kind, a one-off definition, a named type or a new named type on the right. */
/** `own`: offer a one-off definition (its description); `structs`: struct types to choose from (adds the Struct kind, field `structType`); `noSymbolic`: leave out the Symbolic kind; `refs`: offer the Reference kind (a variable whose value is an instance of an entity, field `instanceOf`). */
export function DataTypeSelect({ x, onChange, own, structs, noSymbolic, refs }: { x: ParamData & { structType?: string }; onChange: (patch: Partial<Param> & { structType?: string }) => void; own?: string; structs?: string[]; noSymbolic?: boolean; refs?: boolean }) {
  const p = useProject()
  const btn = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const kind0: Kind5 = x.structType ? 'struct' : (x.type as Kind5)
  const [vk, setVk] = useState<Kind5>(kind0)
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState<Kind5 | null>(null)
  const k = kind0
  const kinds = KINDS.filter((t) => (t !== 'struct' || structs) && (t !== 'instance' || refs) && ((t !== 'symbolic' && t !== 'period') || !noSymbolic))
  const none = { rangeType: '', enumType: '', symbolicType: '' }
  const close = () => { setAt(null); setQ('') }
  useEffect(() => {
    if (!at) return
    const down = (e: MouseEvent) => { if (!(e.target as Element).closest('.select-pop') && !btn.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    window.addEventListener('mousedown', down, true); window.addEventListener('keydown', key, true); window.addEventListener('resize', close)
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('resize', close) }
  }, [at])
  const namedOf = (t: Kind5): Record<string, unknown> | undefined => t === 'instance' ? Object.fromEntries(itemsOfKind(p, 'entity').map((e) => [e.title || e.id, e.id])) : t === 'range' ? p.rangeTypes : t === 'enum' || t === 'set' ? p.enumTypes : t === 'symbolic' || t === 'period' ? p.symbolicTypes : t === 'struct' ? Object.fromEntries((structs ?? []).map((s) => [s, 1])) : undefined
  const fieldOf = (t: Kind5) => t === 'instance' ? 'instanceOf' : t === 'range' ? 'rangeType' : t === 'enum' || t === 'set' ? 'enumType' : t === 'struct' ? 'structType' : 'symbolicType'
  const curName = (t: Kind5) => (k === t ? (t === 'instance' ? p.items[x.instanceOf ?? '']?.title || '' : (x as unknown as Record<string, string>)[fieldOf(t)]) : '') ?? ''
  const detail = (t: Kind5, n: string) => t === 'struct' ? '' : t === 'range' ? ` (${rangeSum(p.rangeTypes![n])})` : t === 'enum' || t === 'set' ? ` (${p.enumTypes![n].states.join(p.enumTypes![n].ordered ? ' < ' : ' | ')})` : ''
  const apply = (t: Kind5, name: string) => { close(); if (t === 'instance') return onChange({ ...none, type: 'instance', instanceOf: (namedOf('instance')?.[name] as string) ?? '' }); onChange(t === 'struct' ? { ...none, structType: name } : { ...none, ...(structs ? { structType: '' } : {}), type: t as Param['type'], ...(name ? { [fieldOf(t)]: name } : {}) }) }
  const names = Object.keys(namedOf(vk) ?? {}).sort()
  const shown = names.filter((n) => (n + detail(vk, n)).toLowerCase().includes(q.toLowerCase()))
    return (
    <>
      <button ref={btn} type="button" className="select" onClick={() => { if (at) return close(); const r = btn.current!.getBoundingClientRect(); setVk(k); setAt({ x: Math.max(8, Math.min(r.left, window.innerWidth - 420 - 8)), y: r.bottom + 4 }) }}>
        <span className="select-val"><TypeLabel t={k}>{k === 'boolean' || (own && k !== 'struct' && !curName(k)) ? KIND_NAME[k] : curName(k) ? `${KIND_NAME[k]} · ${curName(k)}` : `${KIND_NAME[k]} · choose type…`}</TypeLabel></span>
      </button>
      {at && createPortal(
        <div className="select-pop" style={{ left: at.x, top: at.y, display: 'flex', gap: 4, padding: 0, width: 420, maxHeight: Math.max(200, window.innerHeight - at.y - 12) }}>
          <ul style={{ listStyle: 'none', margin: 0, padding: 4, borderRight: '1px solid var(--line)', width: 140, flexShrink: 0 }}>
            {kinds.map((t) => <li key={t} className={(t === vk ? 'hi ' : '') + (t === k ? 'cur' : '')} onMouseEnter={() => setVk(t)} onClick={() => t === 'boolean' ? apply(t, '') : setVk(t)}><TypeLabel t={t}>{KIND_NAME[t]}</TypeLabel></li>)}
          </ul>
          <ul style={{ listStyle: 'none', margin: 0, padding: 4, flex: 1, minWidth: 0, overflowY: 'auto' }}>
            {vk === 'boolean' ? <li className="off">true / false</li> : <>
              <li className="srch"><input ref={(el) => el?.focus({ preventScroll: true })} placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} /></li>
              {own && vk !== 'struct' && vk !== 'instance' && !q && <><li className="grp">Custom</li><li className={k === vk && !curName(vk) ? 'cur' : ''} onClick={() => apply(vk, '')}><b style={{ fontWeight: 600 }}>Own definition</b><span style={{ color: 'var(--muted)', fontSize: '0.9em', marginLeft: 6 }}>{own}</span></li></>}
              {shown.length > 0 && <li className="grp">{vk === 'struct' ? 'Struct types' : vk === 'instance' ? 'An instance of' : 'Named types'}</li>}
              {!names.length && <li className="off">{vk === 'instance' ? 'No entities yet' : `No ${KIND_NAME[vk].toLowerCase()} types yet`}</li>}
              {shown.map((n) => <li key={n} className={curName(vk) === n ? 'cur' : ''} onClick={() => apply(vk, n)} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><b style={{ fontWeight: 600 }}>{n}</b><span style={{ color: 'var(--muted)', fontSize: '0.9em', marginLeft: 6 }}>{detail(vk, n).trim()}</span></li>)}
              {q && !shown.length && <li className="off">No matches</li>}
              {vk !== 'struct' && vk !== 'instance' && <li style={{ color: 'var(--accent)' }} onClick={() => { close(); setCreating(vk) }}><TypeLabel t={vk} plus>New named {vk === 'enum' || vk === 'set' ? 'enumeration' : vk === 'range' ? 'numeric range' : vk === 'period' ? 'timestamp' : vk} type…</TypeLabel></li>}
            </>}
          </ul>
        </div>,
        document.body,
      )}
      {creating === 'range' && <RangeTypeDialog name={null} init={{ min: x.min, max: x.max, unit: x.unit }} onClose={() => setCreating(null)} then={(n) => onChange({ ...none, type: 'range', rangeType: n })} />}
      {creating === 'symbolic' && <SymbolicTypeDialog init={symProps(x)} onClose={() => setCreating(null)} then={(n) => onChange({ ...none, type: 'symbolic', symbolicType: n })} />}
      {creating === 'period' && <SymbolicTypeDialog name="Timestamp" init={{ ...symProps(x), ordered: true }} onClose={() => setCreating(null)} then={(n) => onChange({ ...none, type: 'period', symbolicType: n })} />}
      {creating === 'set' && <EnumTypeDialog init={x.states} ordInit={x.ordered} onClose={() => setCreating(null)} then={(n) => onChange({ ...none, type: 'set', enumType: n })} />}
      {creating === 'enum' && <EnumTypeDialog init={x.states} ordInit={x.ordered} onClose={() => setCreating(null)} then={(n) => onChange({ ...none, type: 'enum', enumType: n })} />}
    </>
  )
}


