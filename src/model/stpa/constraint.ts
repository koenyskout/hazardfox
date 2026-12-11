import { Base, defineKind, Id } from '../base/ids'
import type { Expr } from '../expr/ast'
import { refsOf, reref } from '../expr/walk'

export interface Constraint extends Base<'constraint', Id<'constraint'>> {
  kind: 'constraint'
  hazards: Id<'hazard'>[]
  /** Optional formal form: the condition the system must keep in every state (a design goal: checked, never assumed). Usually the negation of its hazards. */
  invariant: Expr | null
}

declare module '../base/ids' {
  interface ItemKinds { constraint: Constraint }
}

defineKind<'constraint'>({
  kind: 'constraint', name: 'System constraint', targets: { hazards: ['hazard'] }, tree: true, prefix: 'SC', defaults: () => ({ hazards: [], invariant: null }), list: ['hazards'],
  refs: (c) => (c.invariant ? refsOf(c.invariant) : []),
  rewrite: (c, from, to) => { if (c.invariant) c.invariant = reref(c.invariant, from, to) },
})
