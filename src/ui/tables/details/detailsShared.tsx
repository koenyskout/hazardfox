import { Fragment, useRef, useState, type ReactNode } from 'react'
import { Select } from '../../common/Select'
import { typeSpec } from '../../../model/types/typeSpec'
import type { AssumptionRole } from '../../../model/domain/assumption'
import { CARDINALITIES } from '../../../model/domain/entity'
import type { VariableLayer } from '../../../model/domain/variable'
import type { Param } from '../../../model/stpa/controlStructure'
import type { Kind, Patch } from '../../../model/base/ids'
import type { Project } from '../../../model/project/item'
import { Icon } from '../../../render/Icon'
import { Modal } from '../../common/Modal'
import { useStore, type View } from '../../../state/store'



/** Kinds that may be selected in a view although they belong to another one. */
export const SHOWN_ALSO: Partial<Record<View, Kind[]>> = { ucas: ['ca'], scenarios: ['uca', 'ca'], structure: ['variable'], domain: ['node'] }

export type SetPatch = (patch: Patch, key?: string) => void

/** Multiplicity of one relationship end: predefined values, plus whatever an older file holds. */
export const CardSelect = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <Select style={{ width: 'auto', flex: 'none' }} value={value} onChange={(e) => onChange(e.target.value)}>
    {!(CARDINALITIES as readonly string[]).includes(value) && <option>{value}</option>}
    {CARDINALITIES.map((c) => <option key={c}>{c}</option>)}
  </Select>
)

export const Rating = ({ v, on }: { v: number; on: (v: number) => void }) => (
  <Select value={v} onChange={(e) => on(+e.target.value)}>
    <option value={0}>—</option>
    {[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}
  </Select>
)

export const ROLE_LABELS: Record<AssumptionRole, string> = { note: 'Note (text only)', law: 'Domain law (formal)', initial: 'Initial condition (formal)', property: 'Expected property (formal, checked)' }

export const BLANK_PARAM: Param = { name: '', ...typeSpec({ type: 'range' }) }

/** The parameters of a control action: a name and a type (enum with states / boolean / range with bounds and unit), as for variables. */
/** Summary lines with a button that opens the editor in a dialog. */
/** An edit dialog whose edits apply live: Done keeps them, Cancel (and only Cancel) restores the project as it was when the dialog opened. */
export function useEditDialog() {
  const [open, setOpen] = useState(false)
  const snap = useRef<{ project: Project; past: Project[] } | null>(null)
  return {
    open,
    show: () => { const { project, past } = useStore.getState(); snap.current = { project, past }; setOpen(true) },
    done: () => setOpen(false),
    cancel: () => { if (snap.current) useStore.getState().restore(snap.current); setOpen(false) },
  }
}

/** The footer of an editor dialog: an optional check bar (feasibility), Cancel and Done. */
export function DialogFooter({ check, dialog }: { check?: ReactNode; dialog: ReturnType<typeof useEditDialog> }) {
  return <div className="modal-actions foot"><div>{check}</div><button onClick={dialog.cancel} title="Discard the changes made in this dialog">Cancel</button><button className="primary" onClick={dialog.done}>Done</button></div>
}

export function EditPopup({ title, lines, empty, button, children, view, check }: { title: string; lines: string[]; empty: string; button: string; children: ReactNode; view?: ReactNode; /** check bar in the footer next to Done */ check?: ReactNode }) {
  const d = useEditDialog()
  return (
    <div className="ctx-summary">
      {view && view}
      {!view && (lines.length ? <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : <span className="muted">{empty}</span>)}
      <button type="button" onClick={d.show}><Icon name="pencil" size={12} /> {button}</button>
      {d.open && (
        <Modal title={title} onClose={d.done} wide>
          {children}
          <DialogFooter check={check} dialog={d} />
        </Modal>
      )}
    </div>
  )
}

/** One parameter: cells in a grid (name, type, …), remove button, and the type details underneath. */
/** One line of a parameter editor, led by the parameter icon (`derived` for a value computed from the parameters). */
export function ParamRow({ cells, cols = cells.length, details, onRemove, derived }: { cells: ReactNode[]; cols?: number; details?: ReactNode; onRemove: () => void; derived?: boolean }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `auto repeat(${cols}, minmax(0, 1fr)) auto`, gap: '6px 8px', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border, #e5e5e5)' }}>
      <span className="name-chip param" title={derived ? 'Derived value' : 'Parameter'}><Icon name={derived ? 'derived' : 'param'} size={13} /></span>
      {cells.map((c, i) => <Fragment key={i}>{c}</Fragment>)}
      <button className="x" title="Remove" onClick={onRemove}><Icon name="x" size={12} /></button>
      {details && <div style={{ gridColumn: '1 / -1', paddingLeft: 22 }}>{details}</div>}
    </div>
  )
}

export const LAYER_HINTS: Record<VariableLayer, string> = {
  domain: 'Actual state of the world. UCA contexts are stated over these.',
  signal: 'An observation carried by a feedback; may differ from the world when feedback is wrong, late or missing.',
  belief: 'Part of a controller\'s process model; may differ from the world.',
  internal: 'State of the control algorithm itself: modes, timers, counters.',
}


