import { itemsOfKind } from './tree'
import { paramSummary } from './params'
import { check, evalExpr, printExpr, laneFor, secs, tyOfSpec, walk, type Ctx, type Expr, type Env } from './lang'
import { laneParts } from './variables'
import { generalisations, isA } from './formal'
import type { Id, OpParam, ItemOf, Project, TraceEvent, Variable } from './types'

/** Operations with a parameter of this entity or relationship, in order. */
export const operationsOf = (p: Project, entity: Id): ItemOf<'operation'>[] => itemsOfKind(p, 'operation').filter((o) => o.params.some((x) => x.entity === entity)).sort((a, b) => a.rank - b.rank)
/** Operations an entity inherits from the entities it specialises, with the entity that declares them. */
export const inheritedOperations = (p: Project, entity: Id) => generalisations(p, entity).flatMap((g) => operationsOf(p, g).map((o) => ({ o, from: g })))

/** "gate: Gate" or "level: 0–10 mm". */
export const paramText = (p: Project, x: OpParam) => (x.data ? paramSummary(p, { ...x.data, name: x.name || '?' }) : `${x.name || '?'}: ${p.items[x.entity]?.title || '?'}`)

/** "Lower(gate: Gate)" with the parameter types as plain text. */
export const opSignature = (p: Project, o: ItemOf<'operation'>) => `${o.title || 'operation'}(${o.params.map((x) => `${paramText(p, x)}`).join(', ')})`

/** The operation a control action realizes, if it exists. */
export const operationOfCa = (p: Project, ca: Id): ItemOf<'operation'> | null => {
  const c = p.items[ca]
  const o = c?.kind === 'ca' && c.operation ? p.items[c.operation] : undefined
  return o?.kind === 'operation' ? o : null
}

/** The operation an event target stands for: the operation itself, or the one a control action realizes. */
export const operationOf = (p: Project, on: Id): ItemOf<'operation'> | null => (p.items[on]?.kind === 'operation' ? (p.items[on] as ItemOf<'operation'>) : operationOfCa(p, on))

/** Whether a trace event on `e` counts as an occurrence of `target`: the same item, or a control action realizing the target operation. */
export const isOccurrence = (p: Project, e: TraceEvent, target: Id): boolean =>
  e.what === 'occurs' && (e.on === target || (p.items[target]?.kind === 'operation' && operationOfCa(p, e.on)?.id === target))


// ---- postconditions

type Op = ItemOf<'operation'>
/** What a postcondition may mention: the parameters (an instance of an entity or relationship is an instance name, a value parameter a `param`); primed variables are allowed. */
export function opCtx(p: Project, o: Op): Ctx {
  const scope: Record<string, Id<'entity'>> = {}, rels: Record<string, Id> = {}, params: Record<string, ReturnType<typeof tyOfSpec>> = {}
  for (const x of o.params) {
    if (!x.name) continue
    if (x.data) params[x.name] = tyOfSpec(x.data)
    else if (p.items[x.entity]?.kind === 'entity') scope[x.name] = x.entity as Id<'entity'>
    else if (p.items[x.entity]?.kind === 'relationship') rels[x.name] = x.entity
  }
  return { p, scope, rels, params, primes: true }
}
/** What a precondition may mention: the same as a postcondition, but only old values (no primes). */
export const preCtx = (p: Project, o: Op): Ctx => ({ ...opCtx(p, o), primes: false })
/** Type problems of the precondition. */
export const preDiags = (p: Project, o: Op) => (o.pre ? check(preCtx(p, o), o.pre) : [])
/** Whether the precondition holds in the old state (null = unknown; no precondition always holds). */
export function preHolds(p: Project, e: TraceEvent, env: Env): boolean | null {
  const o = operationOf(p, e.on)
  if (!o?.pre) return true
  return evalExpr(preCtx(p, o), o.pre, { ...env, param: (n) => e.args?.[n] }, bindOf(o, e.args)) as boolean | null
}
/** A row `x' = e`: the variable it assigns (with its instance names) and the value. */
export const assignment = (row: Expr): { l: Extract<Expr, { k: 'var' }>; r: Expr } | null => (row.k === 'cmp' && row.op === '=' && row.l.k === 'var' && row.l.next ? { l: row.l, r: row.r } : null)
const keyOf = (v: Extract<Expr, { k: 'var' }>) => v.id + '@' + (v.at ?? []).join('|')
export interface PostDiag { row: number; msg: string; level: 'error' | 'warning' }
/** Problems of the rows: types, primes only after assignment (TLC's rule), no variable assigned twice. */
export function postDiags(p: Project, o: Op): PostDiag[] {
  const out: PostDiag[] = []
  const ctx = opCtx(p, o)
  const done = new Set<string>()
  o.post.forEach((row, i) => {
    for (const d of check(ctx, row)) out.push({ row: i, msg: d.msg, level: d.level })
    const asg = assignment(row)
    walk(row, (x) => { if (x.k === 'var' && x.next && !(asg && x === asg.l) && !done.has(keyOf(x))) out.push({ row: i, msg: `${p.items[x.id]?.title || 'a variable'}′ (the new value) is used, but no row above sets it. Use the old value, or move the row that sets it up`, level: 'error' }) })
    if (asg) { if (done.has(keyOf(asg.l))) out.push({ row: i, msg: 'assigned twice', level: 'error' }); done.add(keyOf(asg.l)) }
  })
  return out
}
/** Whether a variable lane belongs to an instance the operation's parameters name at this occurrence (its frame: unassigned ones stay unchanged, others are not constrained). */
export function inFootprint(p: Project, o: Op, args: Record<string, string> | undefined, lane: string): boolean {
  const { id, names } = laneParts(lane as never)
  const v = p.items[id] as Variable | undefined
  if (v?.kind !== 'variable' || !v.parent) return false
  return o.params.some((x) => {
    if (!x.entity || x.data) return false
    if (p.items[x.entity]?.kind === 'relationship') return x.entity === v.parent && (!names.length || names.join('|') === (args?.[x.name] ?? names.join('|')))
    return isA(p, x.entity as Id<'entity'>, v.parent as Id<'entity'>) && (!names[0] || names[0] === (args?.[x.name] ?? names[0]))
  })
}
/** The instance names an occurrence binds (parameter name → instance, from the event's args). */
export const bindOf = (o: Op, args: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(o.params.filter((x) => x.entity && !x.data && x.name).map((x) => [x.name, args?.[x.name] ?? '']))

/** The raw value text of an evaluated expression for variable `v` (range values come back in seconds for time units). */
export const rawOf = (v: Variable, x: ReturnType<typeof evalExpr>): string => (x === null ? '' : typeof x === 'boolean' ? String(x) : typeof x === 'number' ? String(v.type === 'range' ? x / secs(v.unit.trim()) : x) : x)

/** Apply the postcondition of an occurrence on the old state: the lanes the rows assign, with their new value ('' when unknown). Later rows read earlier new values; constraint rows are not applied. */
export function applyPost(p: Project, e: TraceEvent, env: Env, old: (lane: string) => string | undefined): { assigned: Record<string, string>; failed: number[] } {
  const o = operationOf(p, e.on)
  const assigned: Record<string, string> = {}
  const failed: number[] = []
  if (!o || !o.post.length) return { assigned, failed }
  const ctx = opCtx(p, o)
  const bind = bindOf(o, e.args)
  const env2: Env = { ...env, param: (n) => e.args?.[n], next: (l) => (l in assigned ? assigned[l] : inFootprint(p, o, e.args, l) ? old(l) : undefined) }
  for (const row of o.post) {
    const a = assignment(row)
    if (a) {
      const v = p.items[a.l.id]
      if (v?.kind !== 'variable') continue
      assigned[laneFor(a.l.id, a.l.at, bind)] = rawOf(v, evalExpr(ctx, a.r, env2, bind, v.type === 'range' ? v.unit.trim() : null))
    } else if (evalExpr(ctx, row, env2, bind) === false) failed.push(o.post.indexOf(row))
  }
  return { assigned, failed }
}

/** Pre as text, empty when always possible. */
export const preText = (o: Op, name: (id: Id) => string): string => (o.pre ? printExpr(o.pre, name) : '')

/** Post as text, one row per line. */
export const postText = (o: Op, name: (id: Id) => string): string => o.post.map((r) => printExpr(r, name)).join('; ')
