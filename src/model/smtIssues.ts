import { computeLabels } from './labels'
import { operationOfCa, opCtx } from './operations'
import { satisfiable, type SmtResult } from './smtSolve'
import type { SmtPart } from './smt'
import { and, is, type Expr } from './lang'
import { say } from './say'
import { replaceMentions } from './refs'
import { DELETED } from './labels'
import { itemsOfKind } from './tree'
import { varsOf } from './atoms'
import type { Issue } from './validate'
import type { Project } from './types'

/**
 * Findings from the SMT solver (async, separate from the sync `validate`): conditions that can never hold. Only fires where formal conditions exist; a text-only project yields nothing. `unsat` is a proof, `unknown` is never reported.
 * A variable with no instance named is its own lane, so "never" holds for any number of instances within the bounded universe `instances`.
 */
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
  // an operation that can take the system from a state that is not hazardous into one that is (not necessarily a reachable state: a hint).
  // If a control action realizes it, the state should be covered by a provided UCA of that action: otherwise it is a gap, with a draft UCA.
  for (const o of itemsOfKind(p, 'operation')) {
    if (!o.post.length) continue
    const oc = opCtx(p, o), cas = itemsOfKind(p, 'ca').filter((c) => c.operation === o.id)
    for (const h of itemsOfKind(p, 'hazard')) {
      if (!h.when) continue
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
      if (!cas.length) {
        const r = await satisfiable(p, parts([]), { ...opts, frame: o })
        if (r.status !== 'sat') continue
        const w = describe(r)
        out.push({ severity: 'info', item: o.id, rule: 'op-hazard', message: `${L[o.id]}: ${o.title || 'the operation'} can lead to ${L[h.id]}${w ? `: ${w}` : ''}`, related: [h.id] })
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
        const lits = r.witness.filter((x) => !x.label.includes('′') && x.id && used.has(x.id) && !x.names?.length && x.value !== '').map((x) => is(x.id as never, x.value.replace(/^#/, '')))
        out.push({ severity: 'info', item: c.id, rule: 'uca-gap', message: `${L[c.id]}: no UCA covers providing it when it can lead to ${L[h.id]}${w ? `: ${w}` : ''}`, related: [h.id, o.id], draft: { ca: c.id, hazards: [h.id as never], when: lits.length ? (lits.length === 1 ? lits[0] : and(...lits)) : null } })
      }
    }
  }
  return out
}
