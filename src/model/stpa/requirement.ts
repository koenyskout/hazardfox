import { Base, defineKind, Id } from '../base/ids'

export interface Requirement extends Base<'requirement', Id<'requirement'>> {
  kind: 'requirement'
  /** constraints, scenarios or UCAs this requirement / mitigation derives from */
  sources: Id<'constraint' | 'scenario' | 'uca' | 'hazard' | 'assumption'>[]
  type: RequirementType
}

export const REQUIREMENT_TYPES = ['requirement', 'mitigation'] as const

export type RequirementType = (typeof REQUIREMENT_TYPES)[number]

declare module '../base/ids' {
  interface ItemKinds { requirement: Requirement }
}

defineKind<'requirement'>({ kind: 'requirement', name: 'Requirement', targets: { sources: null }, enums: { type: REQUIREMENT_TYPES }, tree: true, prefix: 'R', defaults: () => ({ sources: [], type: 'requirement' }), list: ['sources'] })
