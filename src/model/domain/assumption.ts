import { Base, defineKind, Id } from '../base/ids'
import { Expr } from '../expr/ast'

export interface Assumption extends Base<'assumption'> {
  kind: 'assumption'
  about: Id[]
  role: AssumptionRole
  /** Formal condition for a `law` / `initial` / `property` assumption: laws only of the domain (what is physically or contractually true), never goals the design should achieve; a law or property with `prev` is about every two consecutive steps. */
  when: Expr | null
}

/** What an assumption is: a plain `note`, a formal domain `law` (assumed to hold in every state; with `prev`, in every step), the `initial` condition (holds at the start) or a `property` (expected of every state or step: checked on traces and operations, never assumed). */
const ASSUMPTION_ROLES = ['note', 'law', 'initial', 'property'] as const

export type AssumptionRole = (typeof ASSUMPTION_ROLES)[number]

declare module '../base/ids' {
  interface ItemKinds { assumption: Assumption }
}

defineKind<'assumption'>({ kind: 'assumption', name: 'Assumption', targets: { about: null }, enums: { role: ASSUMPTION_ROLES }, prefix: 'A', defaults: () => ({ about: [], role: 'note', when: null }), list: ['about'] })
