import { computeLabels } from './labels'
import { operationOfCa, opCtx } from './operations'
import type { ItemOf } from './types'
import { satisfiable, type SmtResult } from './smtSolve'
import type { SmtPart } from './smt'
import { and, eq, is, laneFor, mapChildren, ownerEnds, quant, val, variable, type Expr } from './lang'
import { assignment } from './operations'
import { children } from './lang'
import { say } from './say'
import { replaceMentions } from './refs'
import { DELETED } from './labels'
import { itemsOfKind } from './tree'
import type { Id } from './types'
import { varsOf } from './atoms'
import type { Issue } from './validate'
import type { Project } from './types'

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
  const identity = Object.fromEntries(o.params.filter((x) => x.name).map((x) => [x.name, x.name]))
  const rows = new Map<string, Expr>()
  const next = (e: Expr): boolean => (e.k === 'var' && !!e.next) || children(e).some(next)
  for (const row of o.post) {
    const a = assignment(row)
    if (!a || next(a.r)) return null
    rows.set(laneFor(a.l.id, a.l.at, identity), a.r)
  }
  const ids = new Set([...rows.keys()].map((k) => k.split('@')[0]))
  let bad = false
  const go = (e: Expr, bound: boolean): Expr => {
    if (e.k === 'var') { const r = rows.get(laneFor(e.id, e.at, identity)); if (r && !bound) return r; if (ids.has(e.id)) bad = true; return e }
    return mapChildren(e, (c) => go(c, bound || e.k === 'quant' || e.k === 'count'))
  }
  const out = go(h, false)
  return bad ? null : out
}

const conjuncts = (e: Expr): Expr[] => (e.k === 'and' ? e.of.flatMap(conjuncts) : [e])

/** A smallest set of conjuncts (of the unsatisfiable `parts`) that still cannot hold together: delete one at a time while it stays unsat (at most 12 conjuncts examined). */
async function conflict(p: Project, parts: SmtPart[], opts: { instances?: number }): Promise<Expr[]> {
  let cs = parts.flatMap((x) => conjuncts(x.expr).map((expr) => ({ ...x, expr })))
  if (cs.length > 12) return []
  for (let i = 0; i < cs.length;) {
    const rest = cs.filter((_, j) => j !== i)
    if (rest.length && (await satisfiable(p, rest, opts)).status === 'unsat') cs = rest; else i++
  }
  return cs.map((c) => c.expr)
}
/** Why: "A and B cannot hold together" / "A contradicts the domain rules". Empty when nothing smaller than the whole condition was found. */
const because = (p: Project, L: Record<string, string>, core: Expr[]): string => {
  const t = (e: Expr) => replaceMentions(say(p, e), (id) => L[id] ?? DELETED)
  if (core.length === 0) return ''
  return core.length === 1 ? `“${t(core[0])}” can never hold (it contradicts itself or the domain rules)` : `“${core.map(t).join('” and “')}” cannot hold together`
}

export async function smtIssues(p: Project, opts: { instances?: number } = {}): Promise<Issue[]> {
  const L = computeLabels(p), out: Issue[] = []
  const ctx = { p }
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
    const o = u.guide === 'provided' ? operationOfCa(p, u.ca) : null
    const both: SmtPart[] = o?.pre ? [{ expr: u.when, ctx }, { expr: o.pre, ctx: opCtx(p, o) }] : []
    if (o?.pre && (await satisfiable(p, both, opts)).status === 'unsat') {
      const why = because(p, L, await conflict(p, both, opts))
      out.push({ severity: 'warning', item: u.id, rule: 'uca-impossible', message: `${L[u.id]}: ${o.title || 'the operation'} is impossible in this context (its precondition contradicts it), so the action cannot be provided there${why ? `: ${why}` : ''}`, related: [o.id] })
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
    const o = operationOfCa(p, c.id), part = (u: (typeof us)[number]): SmtPart => ({ expr: u.when!, ctx })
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
        const val = new Map(r.witness.map((x) => [x.label, x.value])), used = new Set<string>(varsOf(h.when))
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
        const used = new Set<string>([...varsOf(h.when), ...varsOf(o.pre)])
        const inst = instanceLiterals(p, r.witness, used)
        const lits = r.witness.filter((x) => !x.label.includes('′') && x.id && used.has(x.id) && !x.names?.length && x.value !== '').map((x) => is(x.id as never, x.value.replace(/^#/, ''))).concat(inst)
        out.push({ severity: 'info', item: c.id, rule: 'uca-gap', message: `${L[c.id]}: no UCA covers providing it when it can lead to ${L[h.id]}${w ? `: ${w}` : ''}`, related: [h.id, o.id], draft: { ca: c.id, hazards: [h.id as never], when: lits.length ? (lits.length === 1 ? lits[0] : and(...lits)) : null } })
      }
    }
  }
  return out
}
