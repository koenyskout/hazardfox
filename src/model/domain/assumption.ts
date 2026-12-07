import { Base, defineKind, Id } from '../base/ids'
import { Expr } from '../expr/ast'

export interface Assumption extends Base<'assumption'> {
  kind: 'assumption'
  about: Id[]
  role: AssumptionRole
  /** Formal condition for an `invariant` / `initial` assumption: only domain laws (what is physically or contractually true), never goals the design should achieve. */
  when: Expr | null
}

/** What an assumption is: a plain `note`, a formal domain `invariant` (a law that holds in every state) or the `initial` condition (holds at the start). */
export const ASSUMPTION_ROLES = ['note', 'invariant', 'initial'] as const

export type AssumptionRole = (typeof ASSUMPTION_ROLES)[number]

declare module '../base/ids' {
  interface ItemKinds { assumption: Assumption }
}

defineKind<'assumption'>({ kind: 'assumption', name: 'Assumption', targets: { about: null }, enums: { role: ASSUMPTION_ROLES }, prefix: 'A', defaults: () => ({ about: [], role: 'note', when: null }), list: ['about'] })
