import { Base, defineKind, Id } from '../base/ids'

export interface Constraint extends Base<'constraint', Id<'constraint'>> {
  kind: 'constraint'
  hazards: Id<'hazard'>[]
}

declare module '../base/ids' {
  interface ItemKinds { constraint: Constraint }
}

defineKind<'constraint'>({ kind: 'constraint', prefix: 'SC', defaults: () => ({ hazards: [] }), list: ['hazards'] })
