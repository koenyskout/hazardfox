import type { Expr } from '../expr/ast'
import { walk } from '../expr/walk'
import { assignment, choice, quantAssign } from './postcondition'
import { itemsOfKind } from '../project/tree'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'

/** What an operation's rows can do to a boolean world variable (a relationship's predicate): `make` = set it true, `break` = set it false, `either` = something not decidable from the row (an expression, a parameter). */
export type Effect = 'make' | 'break' | 'either'
export interface Change { op: ItemOf<'operation'>; phase: 'post' | 'interrupt'; effects: Set<Effect> }

/** The values a right-hand side can take, as far as they are literal: `true` / `false`, through `ite` and `case`; anything else is `either`. */
function leaves(e: Expr, out: Set<Effect>): void {
  if (e.k === 'const') out.add(e.v === 'true' ? 'make' : e.v === 'false' ? 'break' : 'either')
  else if (e.k === 'ite') { leaves(e.a, out); leaves(e.b, out) }
  else if (e.k === 'case') e.arms.forEach((a) => leaves(a.e, out))
  else out.add('either')
}

/** For every boolean world variable that some operation row assigns: which operations make it, break it, or may do either (`x' = true`, `x' = false`, `x' in {…}`, an expression). Quantified rows and `ite` count. */
export function changesOf(p: Project): Map<Id, Change[]> {
  const out = new Map<Id, Change[]>()
  for (const op of itemsOfKind(p, 'operation')) {
    for (const phase of ['post', 'interrupt'] as const) {
      const per = new Map<Id, Set<Effect>>()
      for (const row of op[phase]) {
        const inner = quantAssign(row)?.inner ?? row
        const a = assignment(inner), c = choice(inner)
        const target = a?.l ?? c?.l
        if (!target) continue
        const s = per.get(target.id) ?? new Set<Effect>()
        if (a) leaves(a.r, s)
        else c!.set.forEach((x) => leaves(x, s))
        per.set(target.id, s)
      }
      for (const [v, effects] of per) out.set(v, [...(out.get(v) ?? []), { op, phase, effects }])
    }
  }
  return out
}

/** Whether a condition mentions the variable (old or new value). */
export const mentions = (e: Expr | null | undefined, v: Id): boolean => { let f = false; if (e) walk(e, (x) => { if (x.k === 'var' && x.id === v) f = true }); return f }
