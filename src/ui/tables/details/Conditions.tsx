import { worldVariables } from '../../../model/domain/relations'
import { linking } from '../../../model/project/index'
import { requiredAtoms } from '../../../model/lang/literals'
import type { Expr } from '../../../model/expr/ast'
import type { ItemOf } from '../../../model/base/ids'
import type { Project } from '../../../model/project/item'
import { rulesOf } from '../../../model/domain/variable'
import { renderText } from '../../../model/project/labels'
import { refineUca } from '../../../model/uca/ucaRefinement'
import { itemsOfKind } from '../../../model/project/tree'
import { commit, useLabels, useProject } from '../../common/projectHooks'
import { Field, RichText } from '../../common/Fields'
import { LinkField } from './KindField'
import { Ref } from '../../common/Ref'
import { ConditionPopup } from './ConditionPopup'
import type { Verdict } from '../../common/WhenView'
import { SetPatch } from './detailsShared'



/** The head and variables a UCA context or hazard condition is edited with. */
function conditionSetup(p: Project, it: ItemOf<'uca' | 'hazard'>, labels: Record<string, string>) {
  const ca = it.kind === 'uca' ? p.items[it.ca] : undefined
  // The context is actual state: world variables and the controller's own internal state, not beliefs or signals.
  const vars = it.kind === 'hazard' ? worldVariables(p) : itemsOfKind(p, 'variable').filter((v) => v.layer === 'domain' || (v.layer === 'internal' && ca?.kind === 'ca' && v.parent === ca.from))
  const label = <b>{labels[it.id]}</b>
  const head = <span>{it.kind === 'uca' ? <>{label} applies when</> : <>The system is in hazard state {label} when</>}</span>
  return { vars, head }
}

export function ContextSummary({ it, set, verdict }: { it: ItemOf<'uca'>; set: SetPatch; verdict?: Verdict }) {
  const p = useProject()
  const labels = useLabels()
  return (
    <ConditionPopup title="Edit context" empty="No context yet" button="Edit context…" verdict={verdict} e={it.when} onChange={(when) => set({ when })} {...conditionSetup(p, it, labels)}
      summaryExtra={it.context && <ul><li>{renderText(labels, it.context)}</li></ul>}
      extra={<Field label="Additional context (free text)"><RichText value={it.context} onChange={(v) => set({ context: v }, 'context')} rows={3} placeholder="Additional context (free text)" /></Field>} />
  )
}

export function HazardCondition({ it, set }: { it: ItemOf<'hazard'>; set: SetPatch }) {
  const p = useProject()
  const labels = useLabels()
  return <ConditionPopup title="Edit hazardous condition" e={it.when} onChange={(when) => set({ when })} {...conditionSetup(p, it, labels)} />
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
  const kids = linking(p, 'uca', 'refines', it.id)
  const refinable = requiredAtoms(it.when, {}, p).flatMap((a, i) => (a.lit?.kind === 'value' ? [[a.lit, i] as const] : [])).filter(([l]) => { const v = p.items[l.id]; return v?.kind === 'variable' && rulesOf(v).length > 0 })
  return (
    <>
      {it.refines && (
        <LinkField it={it} f="refines" set={set} label="Refines" hint="The more general UCA that this one makes more detailed." />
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


