import { Base, defineKind, Id } from '../base/ids'
import { Expr } from '../expr/ast'
import { GUIDE_WORDS, GuideWord } from './controlStructure'
import { refsOf, reref } from '../expr/walk'


export interface Uca extends Base<'uca'> {
  kind: 'uca'
  ca: Id<'ca'>
  guide: GuideWord
  /** When the action is unsafe, as one typed condition over world variables (`null` = none given). */
  when: Expr | null
  /** Condition on the control action's parameters, a boolean expression over its `$params` only (`null` = none): "provides Set dose with dose above 5 mg". */
  argsWhen: Expr | null
  /** Free text refinement */
  context: string
  /** If set, replaces the generated sentence */
  override: string
  /** Leaf hazards */
  hazards: Id<'hazard'>[]
  /** Controller constraint */
  constraint: string
  /** Higher-level UCA whose context this one refines (by substituting a refined variable's rules) */
  refines: Id<'uca'> | null
}

declare module '../base/ids' {
  interface ItemKinds { uca: Uca }
}

defineKind<'uca'>({
  kind: 'uca', name: 'Unsafe control action', targets: { ca: ['ca'], hazards: ['hazard'], refines: ['uca'] }, enums: { guide: GUIDE_WORDS }, prefix: 'UCA',
  defaults: () => ({ ca: '', guide: 'not-provided', when: null, argsWhen: null, context: '', override: '', hazards: [], constraint: '', refines: null }),
  group: (u) => `uca:${u.ca}`,
  required: ['ca'], optional: ['refines'], list: ['hazards'], text: ['context', 'override', 'constraint'],
  refs: (u) => (u.when ? refsOf(u.when) : []),
  rewrite: (u, from, to) => { u.when = reref(u.when, from, to) },
})

