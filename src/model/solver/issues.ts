import { computeLabels, DELETED } from '../project/labels'
import { linking } from '../project/index'
import { allParams, commands, effectOf } from '../operation/operations'
import { assignment, existence } from '../operation/postcondition'
import { isA } from '../domain/relations'
import { opCtx } from '../operation/precondition'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'
import { satisfiable, type SmtResult } from './satisfiable'
import { lawsOf, propertiesOf, stepLawsOf, type SmtPart } from './lowering'
import { cardinalityProperties, hasPrev } from '../domain/stepProperties'
import { and, eq, is, or, quant, val, variable } from '../expr/build'
import { paramCtx } from '../stpa/actionParams'
import { children, mapChildren } from '../expr/walk'
import { laneFor } from '../lang/eval'
import { ownerEnds } from '../lang/typing'
import type { Expr } from '../expr/ast'
import { say } from '../lang/text/sentence'
import { replaceMentions } from '../base/mention'
import { itemsOfKind } from '../project/tree'
import { varsOf } from '../lang/literals'

const rules = defineRules({
  'cond-unsat': { title: 'Condition can never hold', why: 'No state satisfies this condition (it contradicts itself, a variable\'s values or the domain rules), so the hazard or UCA describes nothing, or a part of it is mistyped.', fix: 'Check the condition for a mistaken value or operator (an "and" that should be an "or"), or the rules and ranges of the variables.' },
  'uca-gap': { title: 'Unsafe context without a UCA', why: 'There is a state in which the control action is possible and, once provided, a hazard condition holds, but no UCA covers it: the analysis misses an unsafe way of providing the action.', fix: 'Add a UCA for the context shown (the draft takes the world variables of the counterexample), or, if it cannot happen, add the domain rules or a precondition that rule the state out.' },
  'hazard-refine': { title: 'Sub-hazard is not a case of its parent', why: 'A sub-hazard refines its parent: every state where it holds should also satisfy the parent. There is a state of the sub-hazard that the parent\'s condition excludes.', fix: 'Weaken the parent condition so it covers the sub-hazard, strengthen the sub-hazard condition, or move it elsewhere in the hazard tree.' },
  'hazard-incomplete': { title: 'Sub-hazards do not cover the parent', why: 'Sub-hazards should cover their parent: every state where the parent holds should satisfy at least one sub-hazard. There is a state of the parent that none describes, so a case is missing or the parent is too broad.', fix: 'Add a sub-hazard for the state shown (the example lists the variables), or narrow the parent condition.' },
  'law-inconsistent': { title: 'Domain laws contradict each other', why: 'The domain laws and the initial condition must be satisfiable together; otherwise no state exists and no check is meaningful.', fix: 'Remove or correct one of the laws named. Only record laws of the domain (what is physically or contractually true), never goals the design should achieve.' },
  'law-preserved': { title: 'Operation breaks a domain law', why: 'A domain law holds in every state, so every operation must preserve it. There is a state where the law holds, the operation is possible, and afterwards the law fails: either the operation should not be possible there, or the law is not a real law.', fix: 'Add the missing precondition or postcondition rows, or correct the law. If the law is really a design goal, remove it from the assumptions: goals belong in hazards and constraints.' },
  'property-preserved': { title: 'Operation breaks an expected property', why: 'An expected property says what the model should guarantee in every state or every step. There is a state where the operation is possible and its effect breaks the property (a state property: from a state where it held).', fix: 'Add the missing precondition or postcondition rows, or correct the property.' },
  'hazard-initial': { title: 'System can start in a hazard state', why: 'The initial condition (plus the domain laws) does not exclude a state in which the hazard condition holds.', fix: 'Strengthen the initial condition, or check whether a domain law is missing.' },
  'hazard-path': { title: 'Hazard reachable from the initial state', why: 'From the initial condition, a short sequence of possible operations leads to a state where the hazard condition holds.', fix: 'Add a precondition to one of the operations, or a UCA / constraint for it; if the sequence cannot happen in practice, a domain law is missing.' },
  'rel-cardinality': { title: 'Operation breaks a cardinality', why: 'A relationship end with cardinality 1 or 0..1 (or another bound) says how many instances may be related at a time. From a state where every cardinality held, this operation can leave one where it fails: it makes a new link without ending the old one, or ends the only one.', fix: 'Add the missing row (end the old link) or a precondition (only when not yet linked). If the result can really happen, the cardinality is wrong: make it * or 0..1; if it is dangerous, it is a hazard.' },
  'constraint-initial': { title: 'Initial state may violate a system constraint', why: 'The initial condition (plus the domain laws) does not exclude a state in which the formal constraint is false.', fix: 'Strengthen the initial condition, or check whether the constraint states too much.' },
  'constraint-path': { title: 'System constraint can be violated', why: 'From the initial condition, a short sequence of possible operations leads to a state where the formal constraint is false: this is what the controls have to prevent.', fix: 'Make sure a control (a UCA, a requirement, a control algorithm) covers each step of the sequence; if the sequence cannot happen in practice, a domain law or precondition is missing.' },
  'constraint-weak': { title: 'System constraint does not exclude its hazard', why: 'A system constraint is usually the negation of its hazards. There is a state where the formal constraint holds and the linked hazard does too, so meeting the constraint does not prevent that hazard.', fix: 'Strengthen the constraint, or link it only to the hazards it prevents.' },
  'constraint-broken': { title: 'Operation can break a system constraint', why: 'From a state where the formal constraint holds, the operation can lead to one where it fails. Unlike a law, a constraint is a goal: the finding says where control is needed, not that the model is wrong.', fix: 'Check that a control action, a precondition of the operation or a requirement keeps the constraint in this case.' },
  'uca-dilemma': { title: 'UCA contexts overlap: a context is missing', why: 'A provided UCA and a not-provided UCA of the same control action have contexts that can hold together. Providing and not providing cannot both be unsafe in the same situation, so at least one context is missing a condition that separates them.', fix: 'Find what distinguishes the two situations (the example shows where they overlap) and add it to the context of one or both UCAs.' },
  'uca-redundant': { title: 'UCA context included in another', why: 'Every state of this UCA\'s context is also a state of another UCA (same control action and guide word) that already covers its hazards, so it adds nothing to the analysis.', fix: 'Merge the two, or drop the narrower one (keep it if its constraint differs).' },
  'op-hazard': { title: 'Operation can lead to a hazard', why: 'There is a non-hazardous state in which the operation is possible and after which a hazard condition holds. The state need not be reachable in practice; it shows how the operation can cause the hazard.', fix: 'Add a precondition (the finding may suggest a guard you can add with one click), or a UCA that covers it. If the state cannot occur, add the domain rules that rule it out.' },
})
declare module '../validation/rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }
import { defineRules, type Issue } from '../validation/rules'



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
      const e = ends[i].entity, base = ((p.items[e]?.title || 'x').trim()[0] ?? 'x').toLowerCase()
      let k = 1; while (taken.has(base + k)) k++
      taken.add(base + k); binders.push({ name: base + k, entity: e })
      return base + k
    })
    let body = eq(variable(x.id, ...at), val(x.value.replace(/^#/, '')))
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
export async function conflict(p: Project, parts: (SmtPart & { from?: string })[], opts: { instances?: number; laws?: boolean; frame?: ItemOf<'operation'> }): Promise<Core[]> {
  let cs: (SmtPart & { law?: Id<'assumption'>; from?: string })[] = parts.flatMap((x) => conjuncts(x.expr).map((expr) => ({ ...x, expr })))
  if (opts.laws !== false) cs = [...cs, ...lawsOf(p).flatMap((l) => [{ expr: l.expr, ctx: { p }, law: l.id }, ...(opts.frame ? [{ expr: l.expr, ctx: { p }, law: l.id, after: true }] : [])]), ...(opts.frame ? stepLawsOf(p).map((l) => ({ expr: l.expr, ctx: { p }, law: l.id, after: true })) : [])]
  if (cs.length > 12) return []
  const o = { ...opts, laws: false }
  for (let i = 0; i < cs.length;) {
    const rest = cs.filter((_, j) => j !== i)
    if (rest.length && (await satisfiable(p, rest, o)).status === 'unsat') cs = rest; else i++
  }
  return cs.filter((c, i) => !c.law || cs.findIndex((d) => d.law === c.law) === i).map((c) => ({ expr: c.expr, law: c.law, from: c.from }))
}
/** Why: "A and B cannot hold together" / "A contradicts the domain rules". Empty when nothing smaller than the whole condition was found. */
export const because = (p: Project, L: Record<string, string>, core: Core[]): string => {
  const t = (e: Expr) => replaceMentions(say(p, e), (id) => L[id] ?? DELETED)
  const d = (c: Core) => (c.law ? `${L[c.law]} (${t(c.expr)})` : `“${t(c.expr)}”`)
  if (core.length === 0) return ''
  return core.length === 1 ? `${d(core[0])} can never hold (it contradicts itself or the domain rules)` : `${core.map(d).join(' and ')} cannot hold together`
}

/** What every check reads: the project, its labels, the solver options (the law check may switch the laws off for the rest), the domain laws and initial conditions, and the findings so far. */
interface Run { p: Project; L: Record<string, string>; ctx: { p: Project }; opts: { instances?: number; laws?: boolean }; out: Issue[]; laws: ReturnType<typeof lawsOf>; inits: ItemOf<'assumption'>[]; initParts: SmtPart[] }

/** The domain laws must be consistent (with each other, the domain rules and the initial condition); if not, the other findings ignore them. */
async function lawsConsistent(r: Run): Promise<void> {
  const { p, L, ctx, opts, out, laws } = r
  if (opts.laws !== false && laws.length) {
    const lp: SmtPart[] = laws.map((l) => ({ expr: l.expr, ctx }))
    if ((await satisfiable(p, lp, { ...opts, laws: false })).status === 'unsat') {
      const why = because(p, L, await conflict(p, [], { ...opts, laws: true }))
      out.push({ severity: 'warning', item: laws[0].id, rule: 'law-inconsistent', message: `${L[laws[0].id]}: the domain laws contradict each other or the domain rules${why ? `: ${why}` : ''}`, related: laws.slice(1).map((l) => l.id) })
      r.opts = { ...opts, laws: false }
    }
  }
}

/** The initial condition must be satisfiable. */
async function initialConsistent(r: Run): Promise<void> {
  const { p, L, opts, out, inits, initParts } = r
  if (inits.length && (await satisfiable(p, initParts, opts)).status === 'unsat') {
    const why = because(p, L, await conflict(p, initParts, opts))
    out.push({ severity: 'warning', item: inits[0].id, rule: 'law-inconsistent', message: `${L[inits[0].id]}: the initial condition cannot hold${why ? `: ${why}` : ' (it contradicts itself or the domain laws)'}` })
  }
}

/** Hazard and UCA conditions that can never hold, and provided UCAs whose context contradicts the realizing operation's precondition. */
async function conditionsNeverHold(r: Run): Promise<void> {
  const { p, L, ctx, opts, out } = r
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
}

/** Every operation must preserve the domain laws (from a state where all laws hold), and keep the step laws. */
async function lawsPreserved(r: Run): Promise<void> {
  const { p, L, ctx, opts, out, laws } = r, all = [...laws, ...stepLawsOf(p)]
  if (opts.laws !== false && all.length)
    for (const o of itemsOfKind(p, 'operation')) {
      if (!o.post.length) continue
      const oc = opCtx(p, o)
      for (const l of all) {
        const r = await satisfiable(p, [...laws.map((x) => ({ expr: x.expr, ctx })), ...(o.pre ? [{ expr: o.pre, ctx: oc }] : []), ...o.post.map((expr) => ({ expr, ctx: oc })), { expr: { k: 'not', e: l.expr }, ctx, after: true }], { ...opts, laws: false, frame: o })
        if (r.status === 'sat') out.push({ severity: 'warning', item: o.id, rule: 'law-preserved', message: `${L[o.id]}: ${o.title || 'the operation'} can break the domain law ${L[l.id]} (it can be done in a state where the laws hold and leaves one where ${L[l.id]} fails)`, related: [l.id] })
      }
    }
}

/** Every operation must keep the expected properties: a state property from a state where it holds (it is inductive), a step property (with `prev`) for the step it makes. The laws are assumed in both states. */
async function propertiesPreserved(r: Run): Promise<void> {
  const { p, L, ctx, opts, out } = r, props = propertiesOf(p)
  if (!props.length) return
  for (const o of itemsOfKind(p, 'operation')) {
    if (!o.post.length) continue
    const oc = opCtx(p, o)
    for (const q of props) {
      const step = hasPrev(q.expr)
      const parts: SmtPart[] = [...(step ? [] : [{ expr: q.expr, ctx }]), ...(o.pre ? [{ expr: o.pre, ctx: oc }] : []), ...o.post.map((expr) => ({ expr, ctx: oc })), { expr: { k: 'not', e: q.expr }, ctx, after: true }]
      const res = await satisfiable(p, parts, { ...opts, frame: o })
      if (res.status === 'sat') out.push({ severity: 'warning', item: o.id, rule: 'property-preserved', message: `${L[o.id]}: ${o.title || 'the operation'} can break the expected property ${L[q.id]} (${step ? 'in the step it makes' : 'it can be done in a state where the property holds and leaves one where it fails'})`, related: [q.id] })
    }
  }
}

/** From the initial state: hazardous at the start, or reachable by a short sequence of operations (bounded search, pruned at infeasible prefixes). */
async function initialHazards(r: Run): Promise<void> {
  const { p, L, ctx, opts, out, inits, initParts } = r
  if (inits.length) {
    // targets: hazard states, and violations of formal system constraints
    const pending = [
      ...itemsOfKind(p, 'hazard').filter((h) => h.when).map((h) => ({ id: h.id, expr: h.when!, init: 'hazard-initial' as const, path: 'hazard-path' as const, start: 'the system can start in this hazard state (the initial condition does not exclude it)', by: 'reachable from the initial state by' })),
      ...itemsOfKind(p, 'constraint').filter((c) => c.invariant).map((c) => ({ id: c.id, expr: { k: 'not', e: c.invariant! } as Expr, init: 'constraint-initial' as const, path: 'constraint-path' as const, start: 'the initial condition does not guarantee the constraint (the system can start violating it)', by: 'can be violated from the initial state by' })),
    ]
    for (const h of [...pending]) {
      const r = await satisfiable(p, [...initParts, { expr: h.expr, ctx }], opts)
      if (r.status === 'sat') { out.push({ severity: h.init === 'hazard-initial' ? 'warning' : 'info', item: h.id, rule: h.init, message: `${L[h.id]}: ${h.start}` }); pending.splice(pending.indexOf(h), 1) }
    }
    const ops = itemsOfKind(p, 'operation').filter((o) => o.post.length)
    const K = 3, budget = { n: 150 }
    const seqParts = (seq: typeof ops): { parts: SmtPart[]; frames: { op: (typeof ops)[number]; step: number }[] } => ({
      parts: [...initParts, ...seq.flatMap((o, i) => { const oc = opCtx(p, o), cmds = commands(p, o); return [...(o.pre ? [{ expr: o.pre, ctx: oc, step: i }] : []), ...(cmds ? [{ expr: or(...cmds.map((c) => c.algorithm!)), ctx, step: i }] : []), ...o.post.map((expr) => ({ expr, ctx: oc, step: i }))] })],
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
          const r = await satisfiable(p, [...parts, { expr: h.expr, ctx, step: k }], { ...opts, frames, timeoutMs: 2000 })
          if (r.status !== 'sat') continue
          pending.splice(pending.indexOf(h), 1)
          out.push({ severity: 'info', item: h.id, rule: h.path, message: `${L[h.id]}: ${h.by} ${seq.map((x) => L[x.id] + ' ' + (x.title || 'operation')).join(' → ')}`, related: seq.map((x) => x.id) })
        }
      }
      level = next
    }
  }
}

/** Every operation that changes a relationship must keep its cardinalities: from a state where every cardinality held, can it leave one where it fails (two patients attached to one pump)? A cardinality is a declaration: checked, never assumed (a physical one may also be written as a law). */
async function cardinalitiesPreserved(r: Run): Promise<void> {
  const { p, L, ctx, opts, out } = r
  const cards = cardinalityProperties(p)
  if (!cards.length) return
  const closed = (c: (typeof cards)[number]) => c.params.reduceRight<Expr>((e, x) => quant('all', x.name, x.entity as Id<'entity'>, e), c.expr)
  for (const o of itemsOfKind(p, 'operation')) {
    if (!o.post.length) continue
    const oc = opCtx(p, o), touched = new Set(o.post.flatMap((row) => varsOf(row, p)))
    // creating or deleting an instance at an end can break a cardinality too
    const lives = new Set([...o.params.filter((x) => x.new).map((x) => x.entity), ...o.post.flatMap((row) => { const ex = existence(row); const x = ex && o.params.find((q) => q.name === ex.name); return x ? [x.entity] : [] })])
    for (const c of cards) {
      const rel = p.items[c.source], e = closed(c)
      if (rel?.kind !== 'relationship' || c.end === undefined || !c.variable) continue
      if (!touched.has(c.variable) && !rel.ends.some((x) => [...lives].some((l) => isA(p, l, x.entity)))) continue
      const res = await satisfiable(p, [{ expr: e, ctx }, ...(o.pre ? [{ expr: o.pre, ctx: oc }] : []), ...o.post.map((expr) => ({ expr, ctx: oc })), { expr: { k: 'not', e }, ctx, after: true }], { ...opts, frame: o })
      if (res.status === 'sat') out.push({ severity: 'warning', item: o.id, rule: 'rel-cardinality', message: `${L[o.id]}: ${o.title || 'the operation'} can break the cardinality ${rel.ends[c.end].card} of ${p.items[rel.ends[c.end].entity]?.title || 'an end'} in ${L[rel.id]} ${rel.title} (from a state where it held)`, related: [rel.id] })
    }
  }
}

/** A formal system constraint: it can hold at all, it excludes the hazards it is for, and which operations can break it (from a state where it held: those are what control has to prevent). */
async function constraintChecks(r: Run): Promise<void> {
  const { p, L, ctx, opts, out } = r
  for (const c of itemsOfKind(p, 'constraint')) {
    if (!c.invariant) continue
    if ((await satisfiable(p, [{ expr: c.invariant, ctx }], opts)).status === 'unsat') {
      const why = because(p, L, await conflict(p, [{ expr: c.invariant, ctx }], opts))
      out.push({ severity: 'warning', item: c.id, rule: 'cond-unsat', message: `${L[c.id]}: the constraint can never be met${why ? `: ${why}` : ' (it contradicts itself or the domain rules)'}` })
      continue
    }
    for (const hid of c.hazards) {
      const h = p.items[hid]
      if (h?.kind !== 'hazard' || !h.when) continue
      if ((await satisfiable(p, [{ expr: c.invariant, ctx }, { expr: h.when, ctx }], opts)).status === 'sat') out.push({ severity: 'info', item: c.id, rule: 'constraint-weak', message: `${L[c.id]}: a state can meet the constraint and still be the hazard ${L[h.id]}, so the constraint alone does not prevent it`, related: [h.id] })
    }
    for (const o of itemsOfKind(p, 'operation')) {
      if (!o.post.length) continue
      const oc = opCtx(p, o)
      const res = await satisfiable(p, [{ expr: c.invariant, ctx }, ...(o.pre ? [{ expr: o.pre, ctx: oc }] : []), ...o.post.map((expr) => ({ expr, ctx: oc })), { expr: { k: 'not', e: c.invariant }, ctx, after: true }], { ...opts, frame: o })
      if (res.status === 'sat') out.push({ severity: 'info', item: c.id, rule: 'constraint-broken', message: `${L[c.id]}: ${L[o.id]} ${o.title || 'the operation'} can break the constraint (from a state where it holds); control has to prevent it there`, related: [o.id] })
    }
  }
}

/** A sub-hazard is a case of its parent: its condition must imply the parent's. */
async function subHazardsRefine(r: Run): Promise<void> {
  const { p, L, ctx, opts, out } = r
  for (const h of itemsOfKind(p, 'hazard')) {
    const par = h.parent ? p.items[h.parent] : null
    if (!h.when || par?.kind !== 'hazard' || !par.when) continue
    const r = await satisfiable(p, [{ expr: h.when, ctx }, { expr: { k: 'not', e: par.when }, ctx }], opts)
    if (r.status === 'sat') out.push({ severity: 'info', item: h.id, rule: 'hazard-refine', message: `${L[h.id]}: its condition can hold without ${L[par.id]}'s, so it is not a case of its parent hazard`, related: [par.id] })
  }
}

/** The sub-hazards together cover the parent: a state of the parent that none of them describes means a case is missing. */
async function subHazardsCover(r: Run): Promise<void> {
  const { p, L, ctx, opts, out } = r
  for (const par of itemsOfKind(p, 'hazard')) {
    const kids = linking(p, 'hazard', 'parent', par.id)
    if (!par.when || !kids.length || kids.some((k) => !k.when)) continue
    const rest: Expr = { k: 'not', e: kids.length === 1 ? kids[0].when! : { k: 'or', of: kids.map((k) => k.when!) } }
    const r = await satisfiable(p, [{ expr: par.when, ctx }, { expr: rest, ctx }], opts)
    if (r.status === 'sat') {
      const w = r.witness.filter((x) => !x.label.includes('′') && x.id && x.value !== '').map((x) => `${x.label} = ${x.value}`).join(', ')
      out.push({ severity: 'info', item: par.id, rule: 'hazard-incomplete', message: `${L[par.id]}: a state of this hazard is covered by none of its sub-hazards${w ? `: ${w}` : ''}`, related: kids.map((k) => k.id) })
    }
  }
}

/** Pairs of UCAs of one control action: providing and not providing both unsafe in one context (dilemma); a context included in another's (redundant). */
async function ucaPairs(r: Run): Promise<void> {
  const { p, L, ctx, opts, out } = r
  for (const c of itemsOfKind(p, 'ca')) {
    const us = itemsOfKind(p, 'uca').filter((u) => u.ca === c.id && u.when)
    // the condition on the action's parameters is part of the context; the parameters are the same for every UCA of the action
    const cctx = { ...ctx, params: paramCtx(p, c).params }
    const full = (u: (typeof us)[number]): Expr => (u.argsWhen ? and(u.when!, u.argsWhen) : u.when!)
    const o = effectOf(p, c.id), part = (u: (typeof us)[number]): SmtPart => ({ expr: full(u), ctx: cctx })
    for (const a of us) for (const b of us) {
      if (a.id >= b.id) continue
      const hasText = (e: Expr): boolean => e.k === 'text' || children(e).some(hasText)
      if (a.guide !== b.guide && (hasText(a.when!) || hasText(b.when!))) continue // a condition in words says nothing the solver can compare
      if ((a.guide === 'provided' && b.guide === 'not-provided') || (a.guide === 'not-provided' && b.guide === 'provided')) {
        if (a.argsWhen || b.argsWhen) continue // providing with other parameter values may be safe: no dilemma
        // one instance per entity: the contexts must overlap on the same order / product / …, not on two different ones
        const r = await satisfiable(p, [part(a), part(b), ...(o?.pre ? [{ expr: o.pre, ctx: opCtx(p, o) }] : [])], { ...opts, instances: 1 })
        if (r.status === 'sat') {
          const w = r.witness.filter((x) => !x.label.includes('′') && x.id && x.value !== '').map((x) => `${x.label} = ${x.value}`).join(', ')
          out.push({ severity: 'warning', item: a.id, rule: 'uca-dilemma', message: `${L[a.id]}: its context is incomplete: it overlaps ${L[b.id]}${w ? ` (e.g. ${w})` : ''}, but providing and not providing ${L[c.id]} cannot both be unsafe in one situation. At least one context is missing a condition (a variable, or a state of the order, the controller's belief…) that tells the two situations apart`, related: [b.id] })
        }
      } else if (a.guide === b.guide) {
        // the narrower one (its context implies the other's, hazards included) is redundant
        const within = async (x: typeof a, y: typeof a) => x.hazards.every((h) => y.hazards.includes(h)) && (await satisfiable(p, [part(x), { expr: { k: 'not', e: full(y) }, ctx: cctx }], opts)).status === 'unsat'
        const ab = await within(a, b), ba = await within(b, a)
        if (ab || ba) {
          const [x, y] = ab && ba ? [b, a] : ab ? [a, b] : [b, a]
          out.push({ severity: 'info', item: x.id, rule: 'uca-redundant', message: `${L[x.id]}: its context is included in that of ${L[y.id]}${ab && ba ? ' (equivalent)' : ''}, which already names its hazards`, related: [y.id] })
        }
      }
    }
  }
}

/** An operation that can take the system from a state that is not hazardous into one that is (not necessarily reachable: a hint). If a control action realizes it, the state should be covered by a provided UCA of that action: otherwise it is a gap, with a draft UCA. */
async function operationHazards(r: Run): Promise<void> {
  const { p, L, ctx, opts, out } = r
  for (const o of itemsOfKind(p, 'operation')) {
    if (!o.post.length) continue
    const oc = opCtx(p, o), cas = linking(p, 'ca', 'operation', o.id)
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
        if (ucas.some((u) => !u.when && u.hazards.includes(h.id))) continue
        const covered = ucas.flatMap((u) => (u.when ? [u.when] : []))
        const r = await satisfiable(p, parts(covered.length ? [{ expr: { k: 'not', e: covered.length === 1 ? covered[0] : { k: 'or', of: covered } }, ctx }] : []), { ...opts, frame: o })
        if (r.status !== 'sat') continue
        const w = describe(r)
        // draft: the plain world variables of the counterexample's start state that the hazard or the precondition read
        const used = new Set<string>([...varsOf(h.when, p), ...varsOf(o.pre, p)])
        const inst = instanceLiterals(p, r.witness, used)
        const lits = r.witness.filter((x) => !x.label.includes('′') && x.id && used.has(x.id) && !x.names?.length && x.value !== '').map((x) => is(x.id!, x.value.replace(/^#/, ''))).concat(inst)
        out.push({ severity: 'info', item: c.id, rule: 'uca-gap', message: `${L[c.id]}: no UCA covers providing it when it can lead to ${L[h.id]}${w ? `: ${w}` : ''}`, related: [h.id, o.id], draft: { ca: c.id, hazards: [h.id as never], when: lits.length ? (lits.length === 1 ? lits[0] : and(...lits)) : null } })
      }
    }
  }
}

export async function smtIssues(p: Project, opts: { instances?: number; laws?: boolean } = {}): Promise<Issue[]> {
  const ctx = { p }, inits = itemsOfKind(p, 'assumption').filter((a) => a.role === 'initial' && a.when)
  const r: Run = { p, L: computeLabels(p), ctx, opts, out: [], laws: lawsOf(p), inits, initParts: inits.map((a) => ({ expr: a.when!, ctx })) }
  for (const check of [lawsConsistent, initialConsistent, conditionsNeverHold, lawsPreserved, propertiesPreserved, cardinalitiesPreserved, constraintChecks, initialHazards, subHazardsRefine, subHazardsCover, ucaPairs, operationHazards]) await check(r)
  return r.out
}
