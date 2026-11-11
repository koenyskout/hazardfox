import { diffLayouts, instanceLayout, markDiff } from '../diagram/instance'
import type { DomainLayout } from '../diagram/domainLayout'
import { manyEntity } from '../core/variables'
import { computeLabels } from '../core/labels'
import { effectOf, opCtx, preCtx } from '../formal/operations'
import type { ItemOf } from '../core/types'
import { satisfiable, type SmtResult } from './smtSolve'
import type { Forbidden } from '../diagram/instance'
import { instanceName, lawsOf, type SmtPart } from './smt'
import { and, eq, is, or, mapChildren, quant, unfold, val, variable } from '../core/expr'
import { evalExpr, laneFor, type Env } from '../lang/eval'
import { ownerEnds } from '../lang/typing'
import { predicateOf } from '../core/relations'
import { type Expr } from '../core/types'
import { allParams, assignment } from '../formal/operations'
import { children } from '../core/expr'
import { say } from '../lang/say'
import { replaceMentions } from '../core/mention'
import { DELETED } from '../core/labels'
import { itemsOfKind } from '../core/tree'
import { Lane } from '../core/lane'
import type { Id } from '../core/types'
import { varsOf } from '../lang/atoms'
import type { Issue } from '../analysis/validate'
import type { Project } from '../core/types'

/**
 * Findings from the SMT solver (async, separate from the sync `validate`): conditions that can never hold. Only fires where formal conditions exist; a text-only project yields nothing. `unsat` is a proof, `unknown` is never reported.
 * A variable with no instance named is its own lane, so "never" holds for any number of instances within the bounded universe `instances`.
 */
/** Conditions on the instance lanes of a counterexample as quantified literals: `some t in Train: V@t = true` (booleans: the instances where it holds; other types: the first instance found). */
function instanceLiterals(p: Project, witness: Extract<SmtResult, { status: 'sat' }>['witness'], used: Set<string>): Expr[] {
  const out: Expr[] = [], seen = new Set<string>(), taken = new Set<string>()
  for (const x of witness) {
    if (!x.id || x.label.includes('′') || !x.names?.some(Boolean) || !used.has(x.id) || x.value === '') continue
    const v = p.items[x.id]
    if (v?.kind !== 'variable' || seen.has(x.id) || (v.type === 'boolean' && x.value !== 'true')) continue
    seen.add(x.id)
    const ends = ownerEnds(p, v), binders: { name: string; entity: Id<'entity'> }[] = []
    const at = x.names.map((n, i) => {
      if (!n || !ends[i]) return ''
      const e = ends[i].entity as Id<'entity'>, base = ((p.items[e]?.title || 'x').trim()[0] ?? 'x').toLowerCase()
      let k = 1; while (taken.has(base + k)) k++
      taken.add(base + k); binders.push({ name: base + k, entity: e })
      return base + k
    })
    let body = eq(variable(x.id as Id<'variable'>, ...at), val(x.value.replace(/^#/, '')))
    for (const b of binders.reverse()) body = quant('some', b.name, b.entity, body)
    out.push(body)
  }
  return out
}

/** The hazard condition before the operation, for the state after it (the weakest precondition of plain `x' = e` rows): each assigned variable is replaced by its row's right-hand side. Null when the rows are not that simple (choices, quantified rows, rows reading new values) or the hazard quantifies over an assigned variable. */
function wp(o: ItemOf<'operation'>, h: Expr): Expr | null {
  const identity = Object.fromEntries(allParams(o).filter((x) => x.name).map((x) => [x.name, x.name]))
  const rows = new Map<string, Expr>()
  const next = (e: Expr): boolean => (e.k === 'var' && !!e.next) || children(e).some(next)
  for (const row of o.post) {
    const a = assignment(row)
    if (!a || next(a.r)) return null
    rows.set(laneFor(a.l.id, a.l.at, identity).key, a.r)
  }
  const ids = new Set([...rows.keys()].map((k) => k.split('@')[0]))
  let bad = false
  const go = (e: Expr, bound: boolean): Expr => {
    if (e.k === 'var') { const r = rows.get(laneFor(e.id, e.at, identity).key); if (r && !bound) return r; if (ids.has(e.id)) bad = true; return e }
    return mapChildren(e, (c) => go(c, bound || e.k === 'quant' || e.k === 'count'))
  }
  const out = go(h, false)
  return bad ? null : out
}

const conjuncts = (e: Expr): Expr[] => (e.k === 'and' ? e.of.flatMap(conjuncts) : [e])

type Core = { expr: Expr; law?: Id<'assumption'>; from?: string }
/** A smallest set of conjuncts (of the unsatisfiable `parts`, together with the domain laws) that still cannot hold together: delete one at a time while it stays unsat (at most 12 conjuncts examined). */
async function conflict(p: Project, parts: (SmtPart & { from?: string })[], opts: { instances?: number; laws?: boolean; frame?: ItemOf<'operation'> }): Promise<Core[]> {
  let cs: (SmtPart & { law?: Id<'assumption'>; from?: string })[] = parts.flatMap((x) => conjuncts(x.expr).map((expr) => ({ ...x, expr })))
  if (opts.laws !== false) cs = [...cs, ...lawsOf(p).flatMap((l) => [{ expr: l.expr, ctx: { p }, law: l.id }, ...(opts.frame ? [{ expr: l.expr, ctx: { p }, law: l.id, after: true }] : [])])]
  if (cs.length > 12) return []
  const o = { ...opts, laws: false }
  for (let i = 0; i < cs.length;) {
    const rest = cs.filter((_, j) => j !== i)
    if (rest.length && (await satisfiable(p, rest, o)).status === 'unsat') cs = rest; else i++
  }
  return cs.filter((c, i) => !c.law || cs.findIndex((d) => d.law === c.law) === i).map((c) => ({ expr: c.expr, law: c.law, from: c.from }))
}
/** Why: "A and B cannot hold together" / "A contradicts the domain rules". Empty when nothing smaller than the whole condition was found. */
const because = (p: Project, L: Record<string, string>, core: Core[]): string => {
  const t = (e: Expr) => replaceMentions(say(p, e), (id) => L[id] ?? DELETED)
  const d = (c: Core) => (c.law ? `${L[c.law]} (${t(c.expr)})` : `“${t(c.expr)}”`)
  if (core.length === 0) return ''
  return core.length === 1 ? `${d(core[0])} can never hold (it contradicts itself or the domain rules)` : `${core.map(d).join(' and ')} cannot hold together`
}

export async function smtIssues(p: Project, opts: { instances?: number; laws?: boolean } = {}): Promise<Issue[]> {
  const L = computeLabels(p), out: Issue[] = []
  const ctx = { p }
  // the domain laws must be consistent (with each other, the domain rules and the initial condition); if not, the other findings ignore them
  const laws = lawsOf(p), inits = itemsOfKind(p, 'assumption').filter((a) => a.role === 'initial' && a.when)
  if (opts.laws !== false && laws.length) {
    const lp: SmtPart[] = laws.map((l) => ({ expr: l.expr, ctx }))
    if ((await satisfiable(p, lp, { ...opts, laws: false })).status === 'unsat') {
      const why = because(p, L, await conflict(p, [], { ...opts, laws: true }))
      out.push({ severity: 'warning', item: laws[0].id, rule: 'law-inconsistent', message: `${L[laws[0].id]}: the domain laws contradict each other or the domain rules${why ? `: ${why}` : ''}`, related: laws.slice(1).map((l) => l.id) })
      opts = { ...opts, laws: false }
    }
  }
  const initParts: SmtPart[] = inits.map((a) => ({ expr: a.when!, ctx }))
  if (inits.length && (await satisfiable(p, initParts, opts)).status === 'unsat') {
    const why = because(p, L, await conflict(p, initParts, opts))
    out.push({ severity: 'warning', item: inits[0].id, rule: 'law-inconsistent', message: `${L[inits[0].id]}: the initial condition cannot hold${why ? `: ${why}` : ' (it contradicts itself or the domain laws)'}` })
  }
  const never = async (when: NonNullable<ReturnType<typeof itemsOfKind<'uca'>>[number]['when']>) => (await satisfiable(p, [{ expr: when, ctx }], opts)).status === 'unsat'
  for (const h of itemsOfKind(p, 'hazard'))
    if (h.when && await never(h.when)) {
      const why = because(p, L, await conflict(p, [{ expr: h.when, ctx }], opts))
      out.push({ severity: 'warning', item: h.id, rule: 'cond-unsat', message: `${L[h.id]}: the hazard condition can never hold${why ? `: ${why}` : ' (it contradicts itself or the domain rules)'}` })
    }
  for (const u of itemsOfKind(p, 'uca')) {
    if (!u.when) continue
    if (await never(u.when)) {
      const why = because(p, L, await conflict(p, [{ expr: u.when, ctx }], opts))
      out.push({ severity: 'warning', item: u.id, rule: 'cond-unsat', message: `${L[u.id]}: the context can never hold${why ? `: ${why}` : ' (it contradicts itself or the domain rules)'}` }); continue
    }
    const o = u.guide === 'provided' ? effectOf(p, u.ca) : null
    const both: SmtPart[] = o?.pre ? [{ expr: u.when, ctx }, { expr: o.pre, ctx: opCtx(p, o) }] : []
    if (o?.pre && (await satisfiable(p, both, opts)).status === 'unsat') {
      const why = because(p, L, await conflict(p, both, opts))
      out.push({ severity: 'warning', item: u.id, rule: 'uca-impossible', message: `${L[u.id]}: ${o.title || 'the operation'} is impossible in this context (its precondition contradicts it), so the action cannot be provided there${why ? `: ${why}` : ''}`, related: [o.id] })
    }
  }
  // every operation must preserve the domain laws (from a state where all laws hold)
  if (opts.laws !== false && laws.length)
    for (const o of itemsOfKind(p, 'operation')) {
      if (!o.post.length) continue
      const oc = opCtx(p, o)
      for (const l of laws) {
        const r = await satisfiable(p, [...laws.map((x) => ({ expr: x.expr, ctx })), ...(o.pre ? [{ expr: o.pre, ctx: oc }] : []), ...o.post.map((expr) => ({ expr, ctx: oc })), { expr: { k: 'not', e: l.expr }, ctx, after: true }], { ...opts, laws: false, frame: o })
        if (r.status === 'sat') out.push({ severity: 'warning', item: o.id, rule: 'law-preserved', message: `${L[o.id]}: ${o.title || 'the operation'} can break the domain law ${L[l.id]} (it can be done in a state where the laws hold and leaves one where ${L[l.id]} fails)`, related: [l.id] })
      }
    }
  // from the initial state: hazardous at the start, or reachable by a short sequence of operations (bounded search, pruned at infeasible prefixes)
  if (inits.length) {
    const pending = itemsOfKind(p, 'hazard').filter((h) => h.when)
    for (const h of [...pending]) {
      const r = await satisfiable(p, [...initParts, { expr: h.when!, ctx }], opts)
      if (r.status === 'sat') { out.push({ severity: 'warning', item: h.id, rule: 'hazard-initial', message: `${L[h.id]}: the system can start in this hazard state (the initial condition does not exclude it)` }); pending.splice(pending.indexOf(h), 1) }
    }
    const ops = itemsOfKind(p, 'operation').filter((o) => o.post.length)
    const K = 3, budget = { n: 150 }
    const seqParts = (seq: typeof ops): { parts: SmtPart[]; frames: { op: (typeof ops)[number]; step: number }[] } => ({
      parts: [...initParts, ...seq.flatMap((o, i) => { const oc = opCtx(p, o); return [...(o.pre ? [{ expr: o.pre, ctx: oc, step: i }] : []), ...o.post.map((expr) => ({ expr, ctx: oc, step: i }))] })],
      frames: seq.map((op, step) => ({ op, step })),
    })
    let level: (typeof ops)[] = [[]]
    for (let k = 1; k <= K && pending.length && level.length && ops.length; k++) {
      const next: (typeof ops)[] = []
      for (const prefix of level) for (const o of ops) {
        const seq = [...prefix, o]
        if (budget.n-- <= 0) break
        const { parts, frames } = seqParts(seq)
        if ((await satisfiable(p, parts, { ...opts, frames, timeoutMs: 2000 })).status !== 'sat') continue
        next.push(seq)
        for (const h of [...pending]) {
          if (budget.n-- <= 0) break
          const r = await satisfiable(p, [...parts, { expr: h.when!, ctx, step: k }], { ...opts, frames, timeoutMs: 2000 })
          if (r.status !== 'sat') continue
          pending.splice(pending.indexOf(h), 1)
          out.push({ severity: 'info', item: h.id, rule: 'hazard-path', message: `${L[h.id]}: reachable from the initial state by ${seq.map((x) => L[x.id] + ' ' + (x.title || 'operation')).join(' → ')}`, related: seq.map((x) => x.id) })
        }
      }
      level = next
    }
  }
  // a sub-hazard is a case of its parent: its condition must imply the parent's
  for (const h of itemsOfKind(p, 'hazard')) {
    const par = h.parent ? p.items[h.parent] : null
    if (!h.when || par?.kind !== 'hazard' || !par.when) continue
    const r = await satisfiable(p, [{ expr: h.when, ctx }, { expr: { k: 'not', e: par.when }, ctx }], opts)
    if (r.status === 'sat') out.push({ severity: 'info', item: h.id, rule: 'hazard-refine', message: `${L[h.id]}: its condition can hold without ${L[par.id]}'s, so it is not a case of its parent hazard`, related: [par.id] })
  }
  // the sub-hazards together cover the parent: a state of the parent that none of them describes means a case is missing
  for (const par of itemsOfKind(p, 'hazard')) {
    const kids = itemsOfKind(p, 'hazard').filter((h) => h.parent === par.id)
    if (!par.when || !kids.length || kids.some((k) => !k.when)) continue
    const rest: Expr = { k: 'not', e: kids.length === 1 ? kids[0].when! : { k: 'or', of: kids.map((k) => k.when!) } }
    const r = await satisfiable(p, [{ expr: par.when, ctx }, { expr: rest, ctx }], opts)
    if (r.status === 'sat') {
      const w = r.witness.filter((x) => !x.label.includes('′') && x.id && x.value !== '').map((x) => `${x.label} = ${x.value}`).join(', ')
      out.push({ severity: 'info', item: par.id, rule: 'hazard-incomplete', message: `${L[par.id]}: a state of this hazard is covered by none of its sub-hazards${w ? `: ${w}` : ''}`, related: kids.map((k) => k.id) })
    }
  }
  // pairs of UCAs of one control action: providing and not providing both unsafe in one context (dilemma); a context included in another's (redundant)
  for (const c of itemsOfKind(p, 'ca')) {
    const us = itemsOfKind(p, 'uca').filter((u) => u.ca === c.id && u.when && !u.args.length)
    const o = effectOf(p, c.id), part = (u: (typeof us)[number]): SmtPart => ({ expr: u.when!, ctx })
    for (const a of us) for (const b of us) {
      if (a.id >= b.id) continue
      const hasText = (e: Expr): boolean => e.k === 'text' || children(e).some(hasText)
      if (a.guide !== b.guide && (hasText(a.when!) || hasText(b.when!))) continue // a condition in words says nothing the solver can compare
      if ((a.guide === 'provided' && b.guide === 'not-provided') || (a.guide === 'not-provided' && b.guide === 'provided')) {
        // one instance per entity: the contexts must overlap on the same order / product / …, not on two different ones
        const r = await satisfiable(p, [part(a), part(b), ...(o?.pre ? [{ expr: o.pre, ctx: opCtx(p, o) }] : [])], { ...opts, instances: 1 })
        if (r.status === 'sat') {
          const w = r.witness.filter((x) => !x.label.includes('′') && x.id && x.value !== '').map((x) => `${x.label} = ${x.value}`).join(', ')
          out.push({ severity: 'warning', item: a.id, rule: 'uca-dilemma', message: `${L[a.id]}: its context is incomplete: it overlaps ${L[b.id]}${w ? ` (e.g. ${w})` : ''}, but providing and not providing ${L[c.id]} cannot both be unsafe in one situation. At least one context is missing a condition (a variable, or a state of the order, the controller's belief…) that tells the two situations apart`, related: [b.id] })
        }
      } else if (a.guide === b.guide) {
        // the narrower one (its context implies the other's, hazards included) is redundant
        const within = async (x: typeof a, y: typeof a) => x.hazards.every((h) => y.hazards.includes(h)) && (await satisfiable(p, [part(x), { expr: { k: 'not', e: y.when! }, ctx }], opts)).status === 'unsat'
        const ab = await within(a, b), ba = await within(b, a)
        if (ab || ba) {
          const [x, y] = ab && ba ? [b, a] : ab ? [a, b] : [b, a]
          out.push({ severity: 'info', item: x.id, rule: 'uca-redundant', message: `${L[x.id]}: its context is included in that of ${L[y.id]}${ab && ba ? ' (equivalent)' : ''}, which already names its hazards`, related: [y.id] })
        }
      }
    }
  }
  // an operation that can take the system from a state that is not hazardous into one that is (not necessarily a reachable state: a hint).
  // If a control action realizes it, the state should be covered by a provided UCA of that action: otherwise it is a gap, with a draft UCA.
  for (const o of itemsOfKind(p, 'operation')) {
    if (!o.post.length) continue
    const oc = opCtx(p, o), cas = itemsOfKind(p, 'ca').filter((c) => c.operation === o.id)
    for (const h of itemsOfKind(p, 'hazard')) {
      // a hazard split into sub-hazards is covered through them (UCAs link only to leaves)
      if (!h.when || itemsOfKind(p, 'hazard').some((x) => x.parent === h.id)) continue
      const parts = (extra: SmtPart[]): SmtPart[] => [{ expr: { k: 'not', e: h.when! }, ctx }, ...extra, ...(o.pre ? [{ expr: o.pre, ctx: oc }] : []), ...o.post.map((expr) => ({ expr, ctx: oc })), { expr: h.when!, ctx, after: true }]
      const describe = (r: Extract<SmtResult, { status: 'sat' }>) => {
        // what changed, and what else the hazard reads
        const val = new Map(r.witness.map((x) => [x.label, x.value])), used = new Set<string>(varsOf(h.when, p))
        const back = (l: string) => l.replace('′', '')
        const changed = r.witness.filter((x) => x.label.includes('′') && val.get(back(x.label)) !== undefined && val.get(back(x.label)) !== x.value)
        const moved = new Set(changed.map((x) => back(x.label)))
        const kept = r.witness.filter((x) => !x.label.includes('′') && x.id && used.has(x.id) && !moved.has(x.label))
        return [...changed.map((x) => `${back(x.label)}: ${val.get(back(x.label))} → ${x.value}`), ...kept.map((x) => `${x.label} = ${x.value}`)].join(', ')
      }
      // the guard (¬ wp) makes the hazard unreachable through this operation; kept only if the solver agrees
      const guardFor = async (op: ItemOf<'operation'>, hz: Expr): Promise<Expr | null> => {
        const w = wp(op, hz)
        if (!w) return null
        const g: Expr = { k: 'not', e: w }
        const r = await satisfiable(p, [{ expr: { k: 'not', e: hz }, ctx }, { expr: g, ctx: oc }, ...(o.pre ? [{ expr: o.pre, ctx: oc }] : []), ...o.post.map((expr) => ({ expr, ctx: oc })), { expr: hz, ctx, after: true }], { ...opts, frame: op })
        return r.status === 'unsat' ? g : null
      }
      if (!cas.length) {
        const r = await satisfiable(p, parts([]), { ...opts, frame: o })
        if (r.status !== 'sat') continue
        const w = describe(r)
        const guard = await guardFor(o, h.when)
        out.push({ severity: 'info', item: o.id, rule: 'op-hazard', message: `${L[o.id]}: ${o.title || 'the operation'} can lead to ${L[h.id]}${w ? `: ${w}` : ''}${guard ? `. A guard that rules it out: ${replaceMentions(say(p, guard), (id) => L[id] ?? DELETED)}` : ''}`, related: [h.id], ...(guard ? { guard } : {}) })
        continue
      }
      for (const c of cas) {
        const ucas = itemsOfKind(p, 'uca').filter((u) => u.ca === c.id && u.guide === 'provided')
        // a text-only UCA that names the hazard counts as covering it: no way to tell where
        if (ucas.some((u) => !u.when && u.hazards.includes(h.id as never))) continue
        const covered = ucas.flatMap((u) => (u.when ? [u.when] : []))
        const r = await satisfiable(p, parts(covered.length ? [{ expr: { k: 'not', e: covered.length === 1 ? covered[0] : { k: 'or', of: covered } }, ctx }] : []), { ...opts, frame: o })
        if (r.status !== 'sat') continue
        const w = describe(r)
        // draft: the plain world variables of the counterexample's start state that the hazard or the precondition read
        const used = new Set<string>([...varsOf(h.when, p), ...varsOf(o.pre, p)])
        const inst = instanceLiterals(p, r.witness, used)
        const lits = r.witness.filter((x) => !x.label.includes('′') && x.id && used.has(x.id) && !x.names?.length && x.value !== '').map((x) => is(x.id as never, x.value.replace(/^#/, ''))).concat(inst)
        out.push({ severity: 'info', item: c.id, rule: 'uca-gap', message: `${L[c.id]}: no UCA covers providing it when it can lead to ${L[h.id]}${w ? `: ${w}` : ''}`, related: [h.id, o.id], draft: { ca: c.id, hazards: [h.id as never], when: lits.length ? (lits.length === 1 ? lits[0] : and(...lits)) : null } })
      }
    }
  }
  return out
}


type Wit = Extract<SmtResult, { status: 'sat' }>['witness']
/** The names a condition gives to the instances of the state found: each `some x in E` binder names an instance of E where its body holds (first free one), so the example reads like the rule. */
function bindNames(p: Project, e: Expr, ctx: SmtPart['ctx'], witness: Wit, n: number): { names: Record<string, string>; forbidden: Forbidden[] } {
  const vals = new Map<Lane, string>()
  for (const w of witness) if (w.id && w.value !== '' && !w.label.includes('\u2032')) vals.set(Lane.variable(w.id as Id, w.names ?? []), w.value.replace(/^#/, ''))
  const env: Env = { get: (l) => vals.get(l), lanes: () => [...vals.keys()], instances: (en) => Array.from({ length: n }, (_, i) => instanceName(p, en, i)) }
  const out: Record<string, string> = {}, used = new Set<string>(), forbidden: Forbidden[] = []
  const holds = (x: Expr, c: SmtPart['ctx'], bind: Record<string, string>) => { try { return evalExpr(c, x, env, bind) === true } catch { return false } }
  const go = (x: Expr, c: SmtPart['ctx'], bind: Record<string, string>): void => {
    const u = unfold(p, x, Object.keys(c.scope ?? {}))
    if (u.k === 'quant' && u.q === 'some') {
      const inner = { ...c, scope: { ...c.scope, [u.name]: u.entity } }
      for (let i = 0; i < n; i++) {
        const inst = instanceName(p, u.entity, i)
        if (used.has(inst) || Object.values(bind).includes(inst)) continue
        if (evalExpr(inner, u.body, env, { ...bind, [u.name]: inst }) === true) {
          if (u.name && !(inst in out) && !Object.values(out).includes(u.name)) { out[inst] = u.name; used.add(inst) }
          go(u.body, inner, { ...bind, [u.name]: inst })
          return
        }
      }
    } else if (u.k === 'quant' && u.q === 'none') forbidden.push({ name: u.name, entity: u.entity, body: u.body, text: say(p, u) })
    else if (u.k === 'and' || u.k === 'or') for (const m of u.of) go(m, c, bind)
    else if (u.k === 'imp') { if (holds(u.a, c, bind)) { go(u.a, c, bind); go(u.b, c, bind) } }
    else if (u.k === 'ite') { if (holds(u.c, c, bind)) { go(u.c, c, bind); go(u.a, c, bind) } else go(u.b, c, bind) }
  }
  try { go(e, ctx, {}) } catch { /* naming is a nicety */ }
  return { names: out, forbidden }
}
/** Conditions an `if` / `if…then` at the top of `e` rests on: an example where they hold is more telling than one where the rule is met by its premise failing. */
function premises(e: Expr): Expr[] {
  if (e.k === 'imp') return [e.a]
  if (e.k === 'ite') return [e.c]
  return e.k === 'and' ? e.of.flatMap(premises) : []
}
export type Feasibility =
  | { status: 'sat'; instances: number; example: { label: string; value: string }[]; diagram: DomainLayout; block: string }
  | { status: 'never'; why: string; core: { text: string; law?: Id<'assumption'> }[] }
  | { status: 'unknown'; reason: string }
/** Can the condition hold in some state, given the domain laws? The smallest universe (1–3 instances per many-entity) that has a state is used, and the state is listed (only the variables the condition mentions). `never` is a proof within 3 instances, with the smallest conflict found. */
export async function checkCondition(p: Project, e: Expr, ctx: SmtPart['ctx'] = { p }, stopped: () => boolean = () => false, min = 1, avoid: string[] = []): Promise<Feasibility> {
  const part = { expr: e, ctx }
  const pre = premises(e)
  const strong = pre.length ? { expr: and(e, ...pre), ctx } : null
  const blockOn = new Set<string>(varsOf(e, p))
  for (let n = min; n <= Math.max(3, min); n++) {
    let r = strong ? await satisfiable(p, [strong], { instances: n, avoid, blockOn }) : null
    if (!r || r.status !== 'sat') { if (stopped()) return { status: 'unknown', reason: 'stopped' }; r = await satisfiable(p, [part], { instances: n, avoid, blockOn }) }
    if (stopped()) return { status: 'unknown', reason: 'stopped' }
    if (r.status === 'unknown') return { status: 'unknown', reason: r.reason }
    if (r.status === 'sat') {
      const used = new Set<string>(varsOf(e, p))
      const example = r.witness.filter((x) => x.id && used.has(x.id) && !x.label.includes('\u2032') && x.value !== '').map((x) => ({ label: x.label, value: x.value }))
      const { names, forbidden } = bindNames(p, e, ctx, r.witness, n)
      return { status: 'sat', instances: n, example, diagram: await instanceLayout(p, r.witness, used, names, forbidden), block: r.block }
    }
  }
  if (stopped()) return { status: 'unknown', reason: 'stopped' }
  if (avoid.length) return { status: 'unknown', reason: 'no other example' }
  const L = computeLabels(p), core = await conflict(p, [part], { instances: 3 })
  const why = because(p, L, core)
  return { status: 'never', why: why || 'it contradicts itself or the domain rules', core: core.map((c) => ({ text: say(p, c.expr), law: c.law })) }
}

/** The combinations of instance names, one per entity. */
const pairs = (names: string[][]): string[][] => names.reduce<string[][]>((acc, ns) => acc.flatMap((x) => ns.map((y) => [...x, y])), [[]])
export type OpFeasibility =
  | { status: 'sat'; instances: number; before: DomainLayout; after: DomainLayout; changes: string[]; block: string }
  | { status: 'never'; why: string; core: { text: string; law?: Id<'assumption'>; from?: string }[] }
  | { status: 'unknown'; reason: string }
/** Can the operation be carried out: some state satisfies its precondition and the laws, the postcondition holds after it (other variables of its instances unchanged), and the laws hold again? The state before and after are drawn (what the operation mentions); `never` names the smallest conflict. */
export async function checkOperation(p: Project, o: ItemOf<'operation'>, stopped: () => boolean = () => false, min = 1, avoid: string[] = []): Promise<OpFeasibility> {
  const parts: (SmtPart & { from?: string })[] = [...(o.pre ? [{ expr: o.pre, ctx: preCtx(p, o), from: 'pre' }] : []), ...o.post.map((expr) => ({ expr, ctx: opCtx(p, o), from: 'post' }))]
  // the old value of every assigned variable is part of the problem (else the solver may leave it out and the 'before' view cannot show it)
  const mention = o.post.flatMap((row) => {
    const a = assignment(row), v = a && p.items[a.l.id]
    if (!a || !v || v.kind !== 'variable') return []
    const old = { ...a.l, next: undefined } as Expr
    const vals = v.type === 'boolean' ? ['true', 'false'] : v.type === 'enum' ? v.states : []
    return vals.length ? [{ expr: or(...vals.map((x) => eq(old, val(x)))), ctx: opCtx(p, o), from: 'link' }] : []
  })
  parts.push(...mention)
  for (let n = min; n <= Math.max(3, min); n++) {
    const base = new Set<string>([...varsOf(o.pre, p), ...o.post.flatMap((x) => varsOf(x, p))])
    // prefer an example in which the shown instances are related where the model has a relationship between their entities
    const owners = new Set<string>([...base].map((id) => p.items[id]?.parent ?? ''))
    // the instances the operation's parameters name are the ones shown (a repeated entity without a parameter has none to show)
    const shown = (e: Id): string[] => (manyEntity(p, e) ? allParams(o).filter((x) => x.entity === e && !x.data && x.name).map((x) => x.name) : [''])
    const rels = itemsOfKind(p, 'relationship').flatMap((rel) => {
      const pv = predicateOf(p, rel.id)
      return pv && rel.ends.length >= 2 && rel.ends.every((e) => owners.has(e.entity) && shown(e.entity as Id).length) ? [{ rel, pv }] : []
    })
    const ctx = opCtx(p, o)
    // preferred: related instances are shown as related (a has-part link between the first shown whole and part); else the solver decides which whole a shown part has
    const first = (r: { rel: ItemOf<'relationship'> }) => r.rel.ends.map((e) => shown(e.entity as Id)[0])
    const preferred = rels.map((r) => ({ expr: is(r.pv.id, 'true', ...first(r)), ctx, from: 'link' }))
    const free = rels.filter((r) => r.rel.part).flatMap((r) => pairs(r.rel.ends.map((e) => shown(e.entity as Id))).map((at) => ({ expr: or(is(r.pv.id, 'true', ...at), is(r.pv.id, 'false', ...at)), ctx, from: 'link' })))
    const opts = { instances: n, frame: o, avoid, blockOn: new Set([...base, ...rels.filter((r) => r.rel.part).map((r) => r.pv.id)]) }
    const links = rels.map((r) => ({ pv: r.pv }))
    // preferred: a variable the operation sets to a constant is shown changing (the old value differs)
    const changes = o.post.flatMap((row) => { const a = assignment(row); return a && a.r.k === 'const' ? [{ expr: { k: 'cmp', op: '≠', l: { ...a.l, next: undefined }, r: a.r } as Expr, ctx, from: 'link' }] : [] })
    let r = changes.length ? await satisfiable(p, [...parts, ...preferred, ...changes], opts) : { status: 'unsat' } as SmtResult
    if (r.status !== 'sat' && !stopped()) r = rels.length ? await satisfiable(p, [...parts, ...preferred], opts) : await satisfiable(p, parts, opts)
    if (rels.length && r.status !== 'sat' && !stopped()) r = await satisfiable(p, [...parts, ...free], opts)
    if (rels.length && r.status !== 'sat' && !stopped()) r = await satisfiable(p, parts, opts)
    if (stopped()) return { status: 'unknown', reason: 'stopped' }
    if (r.status === 'unknown') return { status: 'unknown', reason: r.reason }
    if (r.status === 'sat') {
      const used = new Set<string>([...base, ...links.map((l) => l.pv.id)])
      const key = (w: { id?: string; names?: string[] }) => `${w.id}|${(w.names ?? []).join(',')}`
      const newer = new Set(r.witness.filter((w) => w.label.includes('′')).map(key))
      const set = new Set<string>(o.post.flatMap((row) => { const a = assignment(row); return a ? [a.l.id] : varsOf(row, p) }))
      const old = new Set(r.witness.filter((w) => !w.label.includes('′')).map(key))
      // the solver omits unconstrained lanes; a variable the operation does not set is the same before as after
      const before = [...r.witness.filter((w) => !w.label.includes('′')), ...r.witness.filter((w) => w.label.includes('′') && !set.has(w.id ?? '') && !old.has(key(w))).map((w) => ({ ...w, label: w.label.replace('′', '') }))]
      // a variable the operation sets is always shown before it; "?" when the solver left its old value open (it does not matter)
      for (const w of r.witness) if (w.label.includes('\u2032') && set.has(w.id ?? '') && !old.has(key(w))) before.push({ ...w, label: w.label.replace('\u2032', ''), value: '?' })
      const after = r.witness.filter((w) => w.label.includes('′') || !newer.has(key(w))).map((w) => ({ ...w, label: w.label.replace('′', '') }))
      const seen = new Map<string, number>(), named: Record<string, string> = {}
      for (const x of allParams(o)) if (x.entity && !x.data && x.name) { const k = seen.get(x.entity) ?? 0; seen.set(x.entity, k + 1); named[`${x.entity}:${manyEntity(p, x.entity as Id) ? instanceName(p, x.entity as Id, k % n) : ''}`] ??= x.name }
      const [b, a] = await Promise.all([instanceLayout(p, before, used, named), instanceLayout(p, after, used, named)])
      markDiff(b, a)
      return { status: 'sat', instances: n, before: b, after: a, changes: diffLayouts(b, a), block: r.block }
    }
  }
  if (stopped()) return { status: 'unknown', reason: 'stopped' }
  if (avoid.length) return { status: 'unknown', reason: 'no other example' }
  const L = computeLabels(p), core = await conflict(p, parts, { instances: 3, frame: o })
  return { status: 'never', why: because(p, L, core) || 'it contradicts itself or the domain rules', core: core.map((c) => ({ text: say(p, c.expr), law: c.law, from: c.from })) }
}
