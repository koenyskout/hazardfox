import type { Expr } from '../expr/ast'
import type { Project } from '../project/item'
import type { ItemOf } from '../base/ids'
import { effectOf } from '../operation/operations'
import { requiredAtoms } from '../lang/literals'
import { consistent } from './ucaRefinement'

const conjuncts = (e: Expr | null): Expr[] => (!e || e.k === 'hole' ? [] : e.k === 'and' ? e.of.flatMap(conjuncts) : e.k === 'or' || e.k === 'quant' || (e.k === 'not' && ['and', 'or', 'not', 'quant'].includes(e.e.k)) ? [] : [e])

/** A UCA that provides the control action in a context where the operation it realizes is impossible: the plain (not per-instance) conditions of the context and of the operation's precondition contradict each other. Only certain conjuncts are compared, so a report is a real contradiction. */
export function ucaImpossible(p: Project, u: ItemOf<'uca'>): ItemOf<'operation'> | null {
  if (u.guide !== 'provided' || !u.when) return null
  const o = effectOf(p, u.ca)
  if (!o?.pre) return null
  const atoms = [...conjuncts(u.when), ...conjuncts(o.pre)].flatMap((e) => requiredAtoms(e, {}, p)).filter((a) => a.lit && (a.lit.kind === 'text' || (a.lit.kind === 'value' && !a.lit.at.length)))
  return atoms.length && !consistent(p, atoms) ? o : null
}
