import { varsOf } from '../lang/literals'
import { mentions } from '../base/mention'
import { beliefsOf, signalsInto } from '../stpa/processModel'
import { itemsOfKind } from '../project/tree'
import { aboutOf, computedOf, rulesOf, type Variable } from '../domain/variable'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'



/** Refinement and the update relations between variable layers, and the operations that add or convert them. */

/** Variables a refined world variable is defined from (refinement ρ: its rules, and @-mentions in its definition). */
export const refines = (p: Project, v: Variable): Id<'variable'>[] =>
  [...new Set([...rulesOf(v).flatMap((r) => varsOf(r.when, p)), ...(computedOf(v) ? varsOf(computedOf(v)!, p) : []), ...mentions(v.definition)])].filter((id) => id !== v.id && p.items[id]?.kind === 'variable')

/** All lower-level variables v is refined into, transitively (includes v itself only on a cycle). */
export function partsOf(p: Project, v: Id<'variable'>): Id<'variable'>[] {
  const out = new Set<Id<'variable'>>()
  const go = (id: Id<'variable'>) => { const x = p.items[id]; if (x?.kind === 'variable') for (const w of refines(p, x)) if (!out.has(w)) { out.add(w); go(w) } }
  go(v)
  return [...out]
}
/** Higher-level variables refined (transitively) into v. */
const wholesOf = (p: Project, v: Id<'variable'>): Id<'variable'>[] => itemsOfKind(p, 'variable').filter((w) => w.id !== v && partsOf(p, w.id).includes(v)).map((w) => w.id)
/** Variables refined directly into v. */
export const refinedBy = (p: Project, v: Id<'variable'>) => itemsOfKind(p, 'variable').filter((w) => refines(p, w).includes(v))

/** Signals that update a belief: those about the same world variable, or one of its parts, on feedback into its controller. */
export function updatedBy(p: Project, belief: Variable) {
  if (!belief.parent || !aboutOf(belief)) return []
  const about = [aboutOf(belief), ...partsOf(p, aboutOf(belief)!)]
  return signalsInto(p, belief.parent as Id<'node'>).filter((s) => aboutOf(s) && about.includes(aboutOf(s)))
}

/** Beliefs a signal updates (in the receiving controller). */
export const updates = (p: Project, signal: Variable) => {
  const fb = signal.parent ? p.items[signal.parent] : null
  if ((fb?.kind !== 'feedback' && fb?.kind !== 'information') || !aboutOf(signal)) return []
  const about = [aboutOf(signal), ...wholesOf(p, aboutOf(signal)!)]
  return beliefsOf(p, fb.to).filter((b) => aboutOf(b) && about.includes(aboutOf(b)))
}

