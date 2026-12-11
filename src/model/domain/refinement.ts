import { varsOf } from '../lang/literals'
import { mentions } from '../base/mention'
import { itemsOfKind } from '../project/tree'
import { computedOf, otherwiseOf, rulesOf, type Variable } from './variable'
import { ite, val } from '../expr/build'
import type { Expr } from '../expr/ast'
import { selfNames } from '../lang/instances'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'



/** Refinement and the update relations between variable layers, and the operations that add or convert them. */

/** The value a variable is defined by: its `computed` expression, or its refinement rules read as the chain `if when₁ then s₁ else if … else otherwise` (rules are shorthand for a defined value). Without `otherwise`, the last else is the variable itself (its own value: when no rule fires, the rules say nothing). null: not defined. */
export function definedValue(p: Project, v: Variable): Expr | null {
  const comp = computedOf(v), rules = rulesOf(v)
  if (comp) return comp
  if (!rules.length) return null
  const self = selfNames(p, v), at = Array.from({ length: Math.max(0, ...self.map((s) => s.end + 1)) }, (_, i) => self.find((s) => s.end === i)?.name ?? '')
  const ow = otherwiseOf(v)
  return rules.reduceRight<Expr>((rest, r) => ite(r.when, val(r.state), rest), ow ? val(ow) : { k: 'var', id: v.id, at })
}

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
export const wholesOf = (p: Project, v: Id<'variable'>): Id<'variable'>[] => itemsOfKind(p, 'variable').filter((w) => w.id !== v && partsOf(p, w.id).includes(v)).map((w) => w.id)
/** Variables refined directly into v. */
export const refinedBy = (p: Project, v: Id<'variable'>) => itemsOfKind(p, 'variable').filter((w) => refines(p, w).includes(v))

