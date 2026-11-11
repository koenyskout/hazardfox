import { WhenView } from '../../common/WhenView'
import { worldVariables } from '../../../model/core/relations'
import { ConditionEditor } from '../../condition/ExprEditor'
import { FeasibilityCheck } from '../../condition/Feasibility'
import { requiredAtoms } from '../../../model/lang/atoms'
import { say } from '../../../model/lang/say'
import { type Expr } from '../../../model/core/types'
import { renderText } from '../../../model/core/labels'
import { type ItemOf, rulesOf } from '../../../model/core/types'
import { refineUca } from '../../../model/formal/refinement'
import { itemsOfKind } from '../../../model/core/tree'
import { commit, useLabels, useProject } from '../../common/hooks'
import { Icon } from '../../../render/Icon'
import { Modal } from '../../common/Modal'
import { useState } from 'react'
import { Field, RichText, SingleRef } from '../../common/Fields'
import { Ref } from '../../common/Ref'
import { SetPatch } from './shared'

export function ContextSummary({ it, set }: { it: ItemOf<'uca'>; set: SetPatch }) {
  const p = useProject()
  const labels = useLabels()
  const [open, setOpen] = useState(false)
  const lines = say(p, it.when) ? [say(p, it.when)] : []
  return (
    <div className="ctx-summary">
      {lines.length || it.context ? (
        <>
          {lines.length > 0 && <WhenView e={it.when} />}
          {it.context && <ul><li>{renderText(labels, it.context)}</li></ul>}
        </>
      ) : <span className="muted">No context yet</span>}
      <button type="button" onClick={() => setOpen(true)}><Icon name="pencil" size={12} /> Edit context…</button>
      {open && (
        <Modal title="Edit context" onClose={() => setOpen(false)} wide>
          <ConditionsEditor it={it} set={set} />
          <Field label="Additional context (free text)">
            <RichText value={it.context} onChange={(v) => set({ context: v }, 'context')} rows={3} placeholder="Additional context (free text)" />
          </Field>
          <div className="modal-actions foot"><CheckFooter it={it} /><button className="primary" onClick={() => setOpen(false)}>Done</button></div>
        </Modal>
      )}
    </div>
  )
}

export function HazardCondition({ it, set }: { it: ItemOf<'hazard'>; set: SetPatch }) {
  const p = useProject()
  const [open, setOpen] = useState(false)
  const lines = say(p, it.when) ? [say(p, it.when)] : []
  return (
    <div className="ctx-summary">
      {lines.length ? <WhenView e={it.when} /> : <span className="muted">No condition yet</span>}
      <button type="button" onClick={() => setOpen(true)}><Icon name="pencil" size={12} /> Edit condition…</button>
      {open && (
        <Modal title="Edit hazardous condition" onClose={() => setOpen(false)} wide>
          <ConditionsEditor it={it} set={set} vars={worldVariables(p)} />
          <div className="modal-actions foot"><CheckFooter it={it} /><button className="primary" onClick={() => setOpen(false)}>Done</button></div>
        </Modal>
      )}
    </div>
  )
}

function CheckFooter({ it }: { it: ItemOf<'uca' | 'hazard'> }) {
  const p = useProject()
  return it.when ? <FeasibilityCheck e={it.when} ctx={{ p }} /> : <span />
}

function ConditionsEditor({ it, set, vars: given }: { it: ItemOf<'uca' | 'hazard'>; set: SetPatch; vars?: ItemOf<'variable'>[] }) {
  const p = useProject()
  const ca = it.kind === 'uca' ? p.items[it.ca] : undefined
  // The context is actual state: world variables and the controller's own internal state, not beliefs or signals.
  const vars = given ?? itemsOfKind(p, 'variable').filter((v) => v.layer === 'domain' || (v.layer === 'internal' && ca?.kind === 'ca' && v.parent === ca.from))
  const label = <b>{useLabels()[it.id]}</b>
  const head = <span>{it.kind === 'uca' ? <>{label} applies when</> : <>The system is in hazard state {label} when</>}</span>
  return <ConditionEditor e={it.when} onChange={(when) => set({ when })} vars={vars} head={head} bar={<></>} />
}

/** Paths (through `and` members and quantifier bodies) of the required conditions, in the order of `requiredAtoms`. */
function atomPaths(e: Expr | null, path: number[] = []): number[][] {
  if (!e || e.k === 'hole') return []
  if (e.k === 'and') return e.of.flatMap((x, i) => atomPaths(x, [...path, i]))
  if (e.k === 'quant') return atomPaths(e.body, [...path, 0])
  if (e.k === 'or') return e.of.length ? atomPaths(e.of[0], [...path, 0]) : []
  return [path]
}

const atomPath = (e: Expr | null, i: number) => atomPaths(e)[i] ?? []

/** UCAs refined from this one (and the one it refines), with a button per context condition whose variable has rules. */
export function UcaRefinement({ it, set }: { it: ItemOf<'uca'>; set: SetPatch }) {
  const p = useProject()
  const kids = itemsOfKind(p, 'uca').filter((u) => u.refines === it.id)
  const refinable = requiredAtoms(it.when, {}, p).flatMap((a, i) => (a.lit?.kind === 'value' ? [[a.lit, i] as const] : [])).filter(([l]) => { const v = p.items[l.id]; return v?.kind === 'variable' && rulesOf(v).length > 0 })
  return (
    <>
      {it.refines && (
        <Field label="Refines" hint="The more general UCA that this one makes more detailed.">
          <SingleRef value={it.refines} options={itemsOfKind(p, 'uca').filter((u) => u.id !== it.id)} onChange={(v) => set({ refines: v })} />
        </Field>
      )}
      {(refinable.length > 0 || kids.length > 0) && (
        <Field label="Refined into" hint="Replaces a computed variable in the context by its rules: one more detailed UCA per case.">
          <div className="reflist">
            {kids.map((u) => <Ref key={u.id} id={u.id} />)}
            {refinable.map(([c, i]) => <button key={i} className="link" onClick={() => commit((q) => refineUca(q, it.id, atomPath(it.when, i)).project)}>Refine on {p.items[c.id].title}</button>)}
          </div>
        </Field>
      )}
    </>
  )
}
