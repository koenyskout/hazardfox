import { check, type TypeCtx, tyOfSpec } from '../lang/typing'
import { type Env, evalExpr } from '../lang/eval'
import { isA, manyEntity, predicateOf } from '../domain/relations'
import type { Id } from '../base/ids'
import type { Project } from '../project/item'
import { UNKNOWN, type TraceEvent } from '../trace/types'
import { Lane } from '../trace/lane'

import { allParams, type Op, operationOf } from './operations'

/** Preconditions: what a precondition may mention and when it holds. */
export const bindOf = (o: Op, args: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(allParams(o).filter((x) => x.entity && !x.data && x.name).map((x) => [x.name, args?.[x.name] ?? '']))
/** What a postcondition may mention: the parameters (an instance of an entity or relationship is an instance name, a value parameter a `param`); primed variables are allowed. */
export function opCtx(p: Project, o: Op): TypeCtx {
  const bindings: Record<string, Id<'entity'>> = {}, rels: Record<string, Id> = {}, params: Record<string, ReturnType<typeof tyOfSpec>> = {}
  for (const x of allParams(o)) {
    if (!x.name) continue
    if (x.data) params[x.name] = tyOfSpec(x.data)
    else if (p.items[x.entity]?.kind === 'entity') bindings[x.name] = x.entity as Id<'entity'>
    else if (p.items[x.entity]?.kind === 'relationship') rels[x.name] = x.entity
  }
  return { p, bindings, rels, params, primes: true }
}
/** What a precondition may mention: the same as a postcondition, but only old values (no primes). */
export const preCtx = (p: Project, o: Op): TypeCtx => ({ ...opCtx(p, o), primes: false })
/** Type problems of the precondition. */
export const preDiags = (p: Project, o: Op) => (o.pre ? check(preCtx(p, o), o.pre) : [])
/** The arguments of an occurrence with the instances of `via` parameters filled in: the value of a reference, or the one related to the named instance by a true predicate lane of the relationship (nothing when none or several). */
export function resolveArgs(p: Project, o: Op, args: Record<string, string> | undefined, env: Env): Record<string, string> {
  const out = { ...args }
  for (const x of allParams(o)) {
    const via = x.via, rel = via && p.items[via.rel], from = via && allParams(o).find((q) => q.name === via.from)
    if (!via || !from || out[x.name] || x.data || !x.entity || !from.entity) continue
    if (rel?.kind === 'variable' && rel.type === 'instance' && rel.parent) {
      // a reference: the value of the variable of the instance it is found from
      const v = env.get(Lane.variable(rel.id, manyEntity(p, rel.parent) ? [out[from.name] ?? ''] : []))
      if (v && v !== UNKNOWN) out[x.name] = v
      continue
    }
    if (rel?.kind !== 'relationship') continue
    const fi = rel.ends.findIndex((e) => isA(p, from.entity, e.entity))
    const ti = rel.ends.findIndex((e, i) => i !== fi && isA(p, x.entity, e.entity))
    const pred = predicateOf(p, rel.id)
    if (fi < 0 || ti < 0 || !pred || !manyEntity(p, x.entity)) continue
    const hits = (env.lanes()).flatMap((l) => { const { id, at: names } = l.kind === 'var' ? l : { id: '', at: [] as string[] }; return id === pred.id && (names[fi] ?? '') === (out[from.name] ?? '') && names[ti] && env.get(l) === 'true' ? [names[ti]] : [] })
    if (hits.length === 1) out[x.name] = hits[0]
  }
  return out
}
/** Whether the precondition holds in the old state (null = unknown; no precondition always holds). */
export function preHolds(p: Project, e: TraceEvent, env: Env): boolean | null {
  const o = operationOf(p, e.on)
  if (!o?.pre) return true
  const args = resolveArgs(p, o, e.args, env)
  return evalExpr(preCtx(p, o), o.pre, { ...env, param: (n) => args[n] }, bindOf(o, args)) as boolean | null
}
/** A row `x' = e`: the variable it assigns (with its instance names) and the value. */
