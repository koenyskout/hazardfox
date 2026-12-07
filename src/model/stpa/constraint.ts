import { Base, defineKind, Id } from '../base/ids'

export interface Constraint extends Base<'constraint', Id<'constraint'>> {
  kind: 'constraint'
  hazards: Id<'hazard'>[]
}

declare module '../base/ids' {
  interface ItemKinds { constraint: Constraint }
}

defineKind<'constraint'>({ kind: 'constraint', name: 'System constraint', targets: { hazards: ['hazard'] }, tree: true, prefix: 'SC', defaults: () => ({ hazards: [] }), list: ['hazards'] })
