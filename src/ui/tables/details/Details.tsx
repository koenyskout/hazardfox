import { useEffect, useState } from 'react'
import { KIND_NAMES, STATUSES } from '../../../model/base/ids'
import type { Item } from '../../../model/project/item'
import { updateItem } from '../../../model/ops/edit'
import { incoming } from '../../../model/project/refs'
import { useStore } from '../../../state/store'
import { commit, useIds, useLabels, useProject } from '../../common/projectHooks'
import { Icon, StatusIcon } from '../../../render/Icon'
import { ChipLabel } from '../../common/ChipLabel'
import { DeleteDialog } from '../TreeTable'
import { Modal } from '../../common/Modal'
import { ChoicePicker } from '../../common/Picker'
import { ReviewItem } from '../../review/Review'
import { Field, RichText, Tags, TextInput } from '../../common/Fields'
import { Ref } from '../../common/Ref'
import { VIEW_OF } from '../../common/viewOfKind'
import { SetPatch, SHOWN_ALSO } from './detailsShared'
import { KindFields } from './KindFields'


export function Details() {
  const p = useProject()
  const id = useStore((s) => s.selected)
  const view = useStore((s) => s.view)
  const cur = id ? p.items[id] : null
  const it = cur && (VIEW_OF[cur.kind] === view || (SHOWN_ALSO[view] ?? []).includes(cur.kind)) ? cur : null
  if (!it) return <aside className="details"><p className="hint">Select an item to edit its details.</p></aside>
  return <aside className="details"><DetailsForm it={it} /></aside>
}

/** Quick-edit popup for one item (same form as the side panel). */
export function EditDialog() {
  const p = useProject()
  const labels = useLabels()
  const stack = useStore((s) => s.editing)
  const closeEditor = useStore((s) => s.closeEditor)
  const top = stack[stack.length - 1]
  useEffect(() => { if (top && !p.items[top]) closeEditor() }, [top, p, closeEditor]) // deleted meanwhile
  return (
    <>
      {stack.map((id, i) => p.items[id] && (
        <Modal key={i + id} title={`Edit ${labels[id]}`} onClose={closeEditor} wide behind={stack.length - 1 - i} stacked={i > 0}>
          <div className="details inline"><DetailsForm it={p.items[id]} popup /></div>
        </Modal>
      ))}
    </>
  )
}

function DetailsForm({ it, popup }: { it: Item; popup?: boolean }) {
  const p = useProject()
  const idLabels = useIds()
  const closeEditor = useStore((s) => s.closeEditor)
  const [deleting, setDeleting] = useState(false)
  const set: SetPatch = (patch, key) => commit((q) => updateItem(q, it.id, patch), key ? `${it.id}:${key}` : undefined)
  const text = (f: 'title' | 'description' | 'notes') => (v: string) => set({ [f]: v }, f)
  const used = incoming(p, it.id).filter((o) => o.parent !== it.id)

  return (
    <>
      <h3>
        <span className={'chip k-' + it.kind}><ChipLabel it={it} label={idLabels[it.id]} /></span> {KIND_NAMES[it.kind]}
      </h3>
      {it.kind !== 'uca' && it.kind !== 'scenario' && (
        <Field single label="Title"><TextInput value={it.title} onChange={text('title')} /></Field>
      )}
      <KindFields it={it} set={set} />
      <ReviewItem it={it} />
      {it.kind !== 'uca' && (
        <Field label="Description"><RichText value={it.description} onChange={text('description')} /></Field>
      )}
      <Field label="Notes / rationale"><RichText value={it.notes} onChange={text('notes')} rows={2} /></Field>
      <div className="two">
        <Field label="Status">
          <ChoicePicker options={STATUSES} value={it.status} onPick={(s) => set({ status: s })} icon={(s) => <StatusIcon status={s} size={16} />} />
        </Field>
        <Field single label="Tags"><Tags value={it.tags} onChange={(v) => set({ tags: v })} /></Field>
      </div>
      {used.length > 0 && (
        <Field label="Referenced by">
          <div className="reflist">{used.map((o) => <Ref key={o.id} id={o.id} />)}</div>
        </Field>
      )}
      <div className={'actions' + (popup ? ' split' : '')}>
        <button className="icon-btn danger" title="Delete" aria-label="Delete" onClick={() => setDeleting(true)}><Icon name="trash" size={16} /></button>
        {popup && <button className="primary" onClick={closeEditor}>Done</button>}
      </div>
      {deleting && <DeleteDialog ids={[it.id]} onClose={() => { setDeleting(false); if (popup) closeEditor() }} />}
    </>
  )
}

