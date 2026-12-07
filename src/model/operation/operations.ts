import { itemsOfKind } from '../project/tree'
import { readRel } from '../domain/relationship'
import { requiredAtoms } from '../lang/literals'
import { consistent } from '../refinement/ucaRefinement'
import { paramSummary } from '../stpa/actionParams'
import { check, type Ctx, tyOfSpec } from '../lang/typing'
import { type Env, evalExpr, laneFor, secs } from '../lang/eval'
import type { Expr } from '../expr/ast'
import { walk } from '../expr/walk'
import { Lane, type State } from '../trace/lane'
import { generalisations, isA, manyEntity, predicateOf } from '../domain/relations'
import type { Derived, OpParam } from '../domain/operation'
import type { Variable } from '../domain/variable'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'
import type { TraceEvent } from '../trace/types'



/** Operations with a parameter of this entity or relationship, in order. */
export const operationsOf = (p: Project, entity: Id): ItemOf<'operation'>[] => itemsOfKind(p, 'operation').filter((o) => o.params.some((x) => x.entity === entity)).sort((a, b) => a.rank - b.rank)
/** Operations an entity inherits from the entities it specialises, with the entity that declares them. */
export const inheritedOperations = (p: Project, entity: Id) => generalisations(p, entity).flatMap((g) => operationsOf(p, g).map((o) => ({ o, from: g })))

/** Parameters and derived instances, all as parameters (a derived one carries its `via`): what rows and conditions may name. */
export const allParams = (o: { params: OpParam[]; derived: Derived[] }): OpParam[] => [...o.params, ...o.derived.map((d): OpParam => ({ name: d.name, entity: d.entity, via: { from: d.from, rel: d.rel } }))]

/** "gate: Gate" or "level: 0–10 mm". */
export const paramText = (p: Project, x: OpParam) => (x.data ? paramSummary(p, { ...x.data, name: x.name || '?' }) : `${x.name || '?'}: ${p.items[x.entity]?.title || '?'}${x.via ? ` (from ${x.via.from} via ${p.items[x.via.rel]?.title || '?'})` : ''}`)

/** "Lower(gate: Gate)" with the parameter types as plain text. */
export const opSignature = (p: Project, o: ItemOf<'operation'>) => `${o.title || 'operation'}(${o.params.map((x) => `${paramText(p, x)}`).join(', ')})`

/** The operation a control action realizes, if it exists. */
export const operationOfCa = (p: Project, ca: Id): ItemOf<'operation'> | null => {
  const c = p.items[ca]
  const o = c?.kind === 'ca' && c.operation ? p.items[c.operation] : undefined
  return o?.kind === 'operation' ? o : null
}

/** The operation a control action's occurrence is: the realized one for an ideal actuator; none for an explicit one, whose command only asks the actuator to carry it out. */
export const effectOf = (p: Project, ca: Id): ItemOf<'operation'> | null => ((p.items[ca] as ItemOf<'ca'> | undefined)?.actuation === 'explicit' ? null : operationOfCa(p, ca))

/** The operation an event target stands for: the operation itself, or the one a control action with an ideal actuator is. */
export const operationOf = (p: Project, on: Id): ItemOf<'operation'> | null => (p.items[on]?.kind === 'operation' ? (p.items[on] as ItemOf<'operation'>) : effectOf(p, on))

/** Whether a trace event on `e` counts as an occurrence of `target`: the same item, or a control action realizing the target operation. */
export const isOccurrence = (p: Project, e: TraceEvent, target: Id): boolean =>
  e.what === 'occurs' && (e.on === target || (p.items[target]?.kind === 'operation' && effectOf(p, e.on)?.id === target))

// ---- postconditions

type Op = ItemOf<'operation'>
/** What a postcondition may mention: the parameters (an instance of an entity or relationship is an instance name, a value parameter a `param`); primed variables are allowed. */
export function opCtx(p: Project, o: Op): Ctx {
  const scope: Record<string, Id<'entity'>> = {}, rels: Record<string, Id> = {}, params: Record<string, ReturnType<typeof tyOfSpec>> = {}
  for (const x of allParams(o)) {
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
/** The arguments of an occurrence with the instances of `via` parameters filled in: the one related to the named instance by a true predicate lane of the relationship (nothing when none or several). */
export function resolveArgs(p: Project, o: Op, args: Record<string, string> | undefined, env: Env): Record<string, string> {
  const out = { ...args }
  for (const x of allParams(o)) {
    const via = x.via, rel = via && p.items[via.rel], from = via && allParams(o).find((q) => q.name === via.from)
    if (!via || rel?.kind !== 'relationship' || !from || out[x.name] || x.data || !x.entity || !from.entity) continue
    const fi = rel.ends.findIndex((e) => isA(p, from.entity as Id<'entity'>, e.entity))
    const ti = rel.ends.findIndex((e, i) => i !== fi && isA(p, x.entity as Id<'entity'>, e.entity))
    const pred = predicateOf(p, rel.id)
    if (fi < 0 || ti < 0 || !pred || !manyEntity(p, x.entity as Id<'entity'>)) continue
    const hits = (env.lanes?.() ?? []).flatMap((l) => { const { id, at: names } = l.kind === 'var' ? l : { id: '', at: [] as string[] }; return id === pred.id && (names[fi] ?? '') === (out[from.name] ?? '') && names[ti] && env.get(l) === 'true' ? [names[ti]] : [] })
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
export const assignment = (row: Expr): { l: Extract<Expr, { k: 'var' }>; r: Expr } | null => (row.k === 'cmp' && row.op === '=' && row.l.k === 'var' && row.l.next ? { l: row.l, r: row.r } : null)
/** A row `x' in {a, b}`: the variable may take any of the values (nondeterministic outcome). */
export const choice = (row: Expr): { l: Extract<Expr, { k: 'var' }>; set: Expr[] } | null => (row.k === 'in' && row.e.k === 'var' && row.e.next ? { l: row.e, set: row.set } : null)
/** A row `every d in E: x'@d = …` (or `x'@d in {…}`): the instance quantifiers around the assignment, and the assignment or choice itself. Null when the row is not a quantified assignment. */
export function quantAssign(row: Expr): { qs: Extract<Expr, { k: 'quant' }>[]; inner: Expr } | null {
  const qs: Extract<Expr, { k: 'quant' }>[] = []
  let x = row
  while (x.k === 'quant' && x.q === 'all') { qs.push(x); x = x.body }
  return qs.length && (assignment(x) || choice(x)) ? { qs, inner: x } : null
}
const keyOf = (v: Extract<Expr, { k: 'var' }>): Lane => Lane.variable(v.id, v.at)
export interface PostDiag { row: number; msg: string; level: 'error' | 'warning' }
/** The row's defining assignment or choice (also inside `all` quantifiers), else null (a constraint row). */
const defOf = (row: Expr) => assignment(row) ?? choice(row) ?? (quantAssign(row) ? assignment(quantAssign(row)!.inner) ?? choice(quantAssign(row)!.inner) : null)
/** Variables whose new value (x') a row reads, apart from the one it defines. */
function primedUses(row: Expr): Id[] {
  const own = defOf(row)?.l, out: Id[] = []
  walk(row, (x) => { if (x.k === 'var' && x.next && x !== own) out.push(x.id) })
  return out
}
/** The order the rows are evaluated in: every defining row after the rows defining the new values it reads, constraint rows last. Rows are unordered for the author; `cyclic` are the rows left over by a circular dependency (kept in written order). */
export function postOrder(rows: Expr[]): { order: number[]; cyclic: number[] } {
  const defs = rows.map((r) => defOf(r)?.l.id)
  const pending = rows.map((_, i) => i).filter((i) => defs[i])
  const order: number[] = []
  while (pending.length) {
    const k = pending.findIndex((i) => primedUses(rows[i]).every((v) => !pending.some((j) => j !== i && defs[j] === v)))
    if (k < 0) break
    order.push(...pending.splice(k, 1))
  }
  const rest = rows.map((_, i) => i).filter((i) => !defs[i])
  return { order: [...order, ...pending, ...rest], cyclic: pending }
}
/** Problems of the rows: types, every new value (x') that is read must be defined by some row (`x' = e` or `x' in {…}`), no circular definitions, no variable assigned twice. The order of the rows does not matter. */
export function postDiags(p: Project, o: Op, rows: Expr[] = o.post): PostDiag[] {
  const out: PostDiag[] = []
  const ctx = opCtx(p, o)
  const defined = new Set(rows.map((r) => defOf(r)?.l.id))
  const seen = new Set<Lane>()
  rows.forEach((row, i) => {
    for (const d of check(ctx, row)) out.push({ row: i, msg: d.msg, level: d.level })
    const own = defOf(row)?.l
    walk(row, (x) => { if (x.k === 'var' && x.next && x !== own && !defined.has(x.id)) out.push({ row: i, msg: `${p.items[x.id]?.title || 'a variable'}′ (the new value) is used, but no row defines it. Add a row \`x′ = …\` or \`x′ in {…}\` for it, or use the old value`, level: 'error' }) })
    if (own && !quantAssign(row)) { if (seen.has(keyOf(own))) out.push({ row: i, msg: 'assigned twice', level: 'error' }); seen.add(keyOf(own)) }
  })
  for (const i of postOrder(rows).cyclic) out.push({ row: i, msg: 'its new value depends circularly on other rows that define new values', level: 'error' })
  return out
}
/** Whether a variable lane belongs to an instance the operation's parameters name at this occurrence (its frame: unassigned ones stay unchanged, others are not constrained). */
export function inFootprint(p: Project, o: Op, args: Record<string, string> | undefined, lane: Lane): boolean {
  const names = lane.kind === 'var' ? lane.at : []
  const v = p.items[lane.kind === 'var' ? lane.id : ''] as Variable | undefined
  if (v?.kind !== 'variable' || !v.parent) return false
  return allParams(o).some((x) => {
    if (!x.entity || x.data) return false
    if (p.items[x.entity]?.kind === 'relationship') return x.entity === v.parent && (!names.length || names.join('|') === (args?.[x.name] ?? names.join('|')))
    return isA(p, x.entity as Id<'entity'>, v.parent as Id<'entity'>) && (!names[0] || names[0] === (args?.[x.name] ?? names[0]))
  })
}
/** The instance names an occurrence binds (parameter name → instance, from the event's args). */
const bindOf = (o: Op, args: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(allParams(o).filter((x) => x.entity && !x.data && x.name).map((x) => [x.name, args?.[x.name] ?? '']))

/** The raw value text of an evaluated expression for variable `v` (range values come back in seconds for time units). */
export const rawOf = (v: Variable, x: ReturnType<typeof evalExpr>): string => (x === null ? '' : typeof x === 'boolean' ? String(x) : typeof x === 'number' ? String(v.type === 'range' ? x / secs(v.unit.trim()) : x) : x)

/** Apply the postcondition of an occurrence on the old state: the lanes the rows assign, with their new value ('' when unknown). Rows are evaluated in dependency order (a row reading x' after the row defining it); constraint rows are not applied. */
export function applyPost(p: Project, e: TraceEvent, env: Env, old: (lane: Lane) => string | undefined, phase: 'post' | 'interrupt' = 'post'): { assigned: State; failed: number[]; choices: Map<Lane, string[]> } {
  const o = operationOf(p, e.on)
  const assigned: State = new Map()
  const failed: number[] = []
  const choices = new Map<Lane, string[]>()
  const rows = phase === 'post' ? o?.post : o?.interrupt
  if (!o || !rows?.length) return { assigned, failed, choices }
  const ctx = opCtx(p, o)
  const args = resolveArgs(p, o, e.args, env)
  const bind = bindOf(o, args)
  const env2: Env = { ...env, param: (n) => args[n], next: (l) => (assigned.has(l) ? assigned.get(l) : inFootprint(p, o, args, l) ? old(l) : undefined) }
  const run = (row: Expr, top: Expr, bind: Record<string, string>, ctx: Ctx) => {
    const qa = quantAssign(row)
    if (qa) {
      const [q, ...rest] = qa.qs
      const body = rest.length ? rest.reduceRight((b, x) => ({ ...x, body: b }), qa.inner) : qa.inner
      const c2 = { ...ctx, scope: { ...ctx.scope, [q.name]: q.entity } }
      for (const i of env2.instances?.(q.entity) ?? []) if (i) run(body, top, { ...bind, [q.name]: i }, c2)
      return
    }
    const c = choice(row)
    const a = assignment(row)
    if (c) {
      const v = p.items[c.l.id]
      if (v?.kind !== 'variable') return
      const lane = laneFor(c.l.id, c.l.at, bind)
      const vals = c.set.map((x) => rawOf(v, evalExpr(ctx, x, env2, bind, v.type === 'range' ? v.unit.trim() : null)))
      choices.set(lane, vals)
      assigned.set(lane, vals.length === 1 ? vals[0] : '')
    } else if (a) {
      const v = p.items[a.l.id]
      if (v?.kind !== 'variable') return
      assigned.set(laneFor(a.l.id, a.l.at, bind), rawOf(v, evalExpr(ctx, a.r, env2, bind, v.type === 'range' ? v.unit.trim() : null)))
    } else if (evalExpr(ctx, row, env2, bind) === false) failed.push(rows.indexOf(top))
  }
  for (const i of postOrder(rows).order) run(rows[i], rows[i], bind, ctx)
  return { assigned, failed, choices }
}

export function viaError(p: Project, o: Op, x: OpParam): string | null {
  const via = x.via
  if (!via) return null
  const rel = p.items[via.rel], from = allParams(o).find((q) => q.name === via.from)
  if (rel?.kind !== 'relationship') return 'the relationship no longer exists'
  if (!from || from === x || from.data || !from.entity || p.items[from.entity]?.kind !== 'entity') return 'it is found from a parameter that is not an instance of an entity'
  if (x.data || p.items[x.entity]?.kind !== 'entity') return 'only an instance of an entity can be found through a relationship'
  const fi = rel.ends.findIndex((e) => isA(p, from.entity as Id<'entity'>, e.entity))
  const ti = rel.ends.findIndex((e, i) => i !== fi && isA(p, x.entity as Id<'entity'>, e.entity))
  if (fi < 0 || ti < 0) return `${rel.title || 'the relationship'} does not connect ${p.items[from.entity]?.title || 'the other parameter'} with ${p.items[x.entity]?.title || 'this one'}`
  if (!['1', '0..1'].includes(rel.ends[ti].card)) return `${rel.title || 'the relationship'} may relate several ${p.items[x.entity]?.title || 'instances'} to one ${p.items[from.entity]?.title || 'instance'}`
  return null
}

const conjuncts = (e: Expr | null): Expr[] => (!e || e.k === 'hole' ? [] : e.k === 'and' ? e.of.flatMap(conjuncts) : e.k === 'or' || e.k === 'quant' || (e.k === 'not' && ['and', 'or', 'not', 'quant'].includes(e.e.k)) ? [] : [e])
/** A UCA that provides the control action in a context where the operation it realizes is impossible: the plain (not per-instance) conditions of the context and of the operation's precondition contradict each other. Only certain conjuncts are compared, so a report is a real contradiction. */
export function ucaImpossible(p: Project, u: ItemOf<'uca'>): ItemOf<'operation'> | null {
  if (u.guide !== 'provided' || !u.when) return null
  const o = effectOf(p, u.ca)
  if (!o?.pre) return null
  const atoms = [...conjuncts(u.when), ...conjuncts(o.pre)].flatMap((e) => requiredAtoms(e, {}, p)).filter((a) => a.lit && (a.lit.kind === 'text' || (a.lit.kind === 'value' && !a.lit.at.length)))
  return atoms.length && !consistent(p, atoms) ? o : null
}

/** "House of opening". */
export const derivedText = (p: Project, d: Derived) => `${p.items[d.entity]?.title.trim() || '?'} of ${d.from}`
/** What may be derived: for each instance parameter and relationship, the entity at a far end of cardinality 1 / 0..1. */
export function derivedOptions(p: Project, o: ItemOf<'operation'>): { value: string; text: string }[] {
  return o.params.filter((q) => q.name && !q.data && p.items[q.entity]?.kind === 'entity').flatMap((q) => itemsOfKind(p, 'relationship').flatMap((r) => {
    const fi = r.ends.findIndex((e) => isA(p, q.entity as Id<'entity'>, e.entity))
    return fi < 0 ? [] : r.ends.flatMap((e, ti) => (ti !== fi && ['1', '0..1'].includes(e.card) ? [{ value: `${q.name}|${r.id}|${e.entity}`, text: `${p.items[e.entity]?.title.trim() || '?'} of ${q.name} (${readRel(r, r.ends.map((_, i) => (i === fi ? q.name : p.items[r.ends[i].entity]?.title.trim() || '?')))})` }] : []))
  }))
}
/** A free name for a derived instance of `entity`: the entity's title in lower camel case. */
export function newDerivedName(p: Project, o: ItemOf<'operation'>, entity: Id<'entity'>): string {
  const taken = new Set([...o.params, ...o.derived].map((q) => q.name))
  const base = (p.items[entity]?.title.trim() || 'x').replace(/\W+/g, '').replace(/^./, (c) => c.toLowerCase()) || 'x'
  let name = base, k = 2
  while (taken.has(name)) name = base + k++
  return name
}


