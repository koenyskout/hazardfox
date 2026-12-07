import { Base, defineKind, Id } from '../base/ids'
import { Expr } from '../expr/ast'
import { refsOf, reref } from '../expr/walk'

export interface Hazard extends Base<'hazard', Id<'hazard'>> {
  kind: 'hazard'
  /** Explicit loss links (in addition to inherited ones). */
  lossLinks: Id<'loss'>[]
  /** Inherited loss links that are switched off for this hazard. */
  lossExclude: Id<'loss'>[]
  /** World (domain) variables describing the system state or environment conditions that make this a hazard. */
  variables: Id<'variable'>[]
  /** Logical definition of the hazardous state over world variables (`null` = none given). */
  when: Expr | null
  /** STPA-Sec: hazard is caused by / relevant for adversarial actions. */
  security: boolean
}

declare module '../base/ids' {
  interface ItemKinds { hazard: Hazard }
}

defineKind<'hazard'>({
  kind: 'hazard', name: 'Hazard', targets: { lossLinks: ['loss'], lossExclude: ['loss'], variables: ['variable'] },
  tree: true, prefix: 'H',
  defaults: () => ({ lossLinks: [], lossExclude: [], variables: [], when: null, security: false }),
  list: ['lossLinks', 'lossExclude', 'variables'],
  refs: (h) => (h.when ? refsOf(h.when) : []),
  rewrite: (h, from, to) => { h.when = reref(h.when, from, to) },
})
