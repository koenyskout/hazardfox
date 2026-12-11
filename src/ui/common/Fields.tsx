import { useState, type ReactNode } from 'react'
import { Icon } from '../../render/Icon'
import { ChipLabel } from './ChipLabel'
import type { Id, Item } from '../../model/base/ids'
import { useLabels, useProject } from './projectHooks'
import { NAMED, Picker } from './Picker'
import { RichEditor } from './RichEditor'
import { ItemHover, Ref } from './Ref'



/** A `<label>` would forward clicks and :hover to the first button inside (pickers, chips, editor toolbar), so only fields with a single input (`single`) use one. */
export function Field(props: { label: string; children: ReactNode; hint?: string; single?: boolean }) {
  const Tag = props.single ? 'label' : 'div'
  return (
    <Tag className="field">
      <span>{props.label}</span>
      {props.children}
      {props.hint && <small className="hint">{props.hint}</small>}
    </Tag>
  )
}

export function TextInput(props: { value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean; autoFocus?: boolean }) {
  if (props.multiline) return <textarea rows={3} autoFocus={props.autoFocus} value={props.value} placeholder={props.placeholder} onChange={(e) => props.onChange(e.target.value)} />
  return <input autoFocus={props.autoFocus} value={props.value} placeholder={props.placeholder} onChange={(e) => props.onChange(e.target.value)} />
}

/** Numeric input that keeps what is being typed ("-", "1.") and reports null while it is not a number. */
export function NumberInput(props: { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(props.value === null ? '' : String(props.value))
  const shown = Number(text) === props.value && text.trim() !== '' ? text : props.value === null && !Number.isFinite(Number(text)) ? text : props.value === null ? '' : String(props.value)
  return <input inputMode="decimal" value={shown} onChange={(e) => { const t = e.target.value; setText(t); props.onChange(t.trim() !== '' && Number.isFinite(Number(t)) ? Number(t) : null) }} />
}

export function RefList<I extends Id>(props: { prompt?: string; value: I[]; options: Item[]; onChange: (v: I[]) => void; placeholder?: string; disabled?: Id[]; create?: { label: string; run: () => I } }) {
  const rest = props.options.filter((o) => !props.value.includes(o.id as I))
  return (
    <div className="reflist">
      {props.value.map((id) => (
        <span key={id} className="chipwrap">
          <Ref id={id} />
          <button className="x" title="Remove" onClick={() => props.onChange(props.value.filter((v) => v !== id))}><Icon name="x" size={12} /></button>
        </span>
      ))}
      <Picker prompt={props.prompt} options={rest} onPick={(id) => id && props.onChange([...props.value, id as I])} create={props.create && { label: props.create.label, run: () => { const id = props.create!.run(); props.onChange([...props.value, id]) } }}><span className="muted">{props.placeholder ?? '+ add…'}</span></Picker>
    </div>
  )
}

export function SingleRef<I extends Id>(props: { prompt?: string; value: I | null; options: Item[]; onChange: (v: I | null) => void; none?: string }) {
  const labels = useLabels()
  const cur = useProject().items[props.value ?? '']
  const opts = cur && !props.options.includes(cur) ? [cur, ...props.options] : props.options
  return (
    <Picker prompt={props.prompt} options={opts} onPick={(id) => props.onChange(id as I | null)}>
      {cur ? <><ItemHover id={cur.id}><span className={'chip k-' + cur.kind}><ChipLabel it={cur} label={labels[cur.id]} /></span></ItemHover>{!NAMED.has(cur.kind) && labels[cur.id] !== cur.title && ` ${cur.title}`}</> : <span className="muted">{props.none ?? '— none —'}</span>}
    </Picker>
  )
}

export const RichText = RichEditor

export function Tags(props: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <input
      value={props.value.join(', ')}
      placeholder="comma, separated"
      onChange={(e) => props.onChange(e.target.value.split(',').map((t) => t.trimStart()))}
      onBlur={(e) => props.onChange(e.target.value.split(',').map((t) => t.trim()).filter(Boolean))}
    />
  )
}


