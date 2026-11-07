import { computeLabels } from './labels'
import { operationOfCa, opCtx } from './operations'
import { satisfiable } from './smtSolve'
import { itemsOfKind } from './tree'
import { varsOf } from './atoms'
import type { Issue } from './validate'
import type { Project } from './types'

/**
 * Findings from the SMT solver (async, separate from the sync `validate`): conditions that can never hold. Only fires where formal conditions exist; a text-only project yields nothing. `unsat` is a proof, `unknown` is never reported.
 * A variable with no instance named is its own lane, so "never" holds for any number of instances within the bounded universe `instances`.
 */
export async function smtIssues(p: Project, opts: { instances?: number } = {}): Promise<Issue[]> {
  const L = computeLabels(p), out: Issue[] = []
  const ctx = { p }
  const never = async (when: NonNullable<ReturnType<typeof itemsOfKind<'uca'>>[number]['when']>) => (await satisfiable(p, [{ expr: when, ctx }], opts)).status === 'unsat'
  for (const h of itemsOfKind(p, 'hazard'))
    if (h.when && await never(h.when)) out.push({ severity: 'warning', item: h.id, rule: 'cond-unsat', message: `${L[h.id]}: the hazard condition can never hold (it contradicts itself or the domain rules)` })
  for (const u of itemsOfKind(p, 'uca')) {
    if (!u.when) continue
    if (await never(u.when)) { out.push({ severity: 'warning', item: u.id, rule: 'cond-unsat', message: `${L[u.id]}: the context can never hold (it contradicts itself or the domain rules)` }); continue }
    const o = u.guide === 'provided' ? operationOfCa(p, u.ca) : null
    if (o?.pre && (await satisfiable(p, [{ expr: u.when, ctx }, { expr: o.pre, ctx: opCtx(p, o) }], opts)).status === 'unsat')
      out.push({ severity: 'warning', item: u.id, rule: 'uca-impossible', message: `${L[u.id]}: ${o.title || 'the operation'} is impossible in this context (its precondition contradicts it), so the action cannot be provided there`, related: [o.id] })
  }
  // an operation that can take the system from a state that is not hazardous into one that is (not necessarily a reachable state: a hint)
  for (const o of itemsOfKind(p, 'operation')) {
    if (!o.post.length) continue
    const oc = opCtx(p, o)
    for (const h of itemsOfKind(p, 'hazard')) {
      if (!h.when) continue
      const r = await satisfiable(p, [{ expr: { k: 'not', e: h.when }, ctx }, ...(o.pre ? [{ expr: o.pre, ctx: oc }] : []), ...o.post.map((expr) => ({ expr, ctx: oc })), { expr: h.when, ctx, after: true }], { ...opts, frame: o })
      if (r.status !== 'sat') continue
      // what changed, and what else the hazard reads
      const val = new Map(r.witness.map((x) => [x.label, x.value])), used = new Set<string>(varsOf(h.when))
      const changed = r.witness.filter((x) => x.label.includes('′') && val.get(x.label.replace('′', '')) !== undefined && val.get(x.label.replace('′', '')) !== x.value)
      const moved = new Set(changed.map((x) => x.label.replace('′', '')))
      const kept = r.witness.filter((x) => !x.label.includes('′') && x.id && used.has(x.id) && !moved.has(x.label))
      const w = [...changed.map((x) => `${x.label.replace('′', '')}: ${val.get(x.label.replace('′', ''))} → ${x.value}`), ...kept.map((x) => `${x.label} = ${x.value}`)].join(', ')
      out.push({ severity: 'info', item: o.id, rule: 'op-hazard', message: `${L[o.id]}: ${o.title || 'the operation'} can lead to ${L[h.id]}${w ? `: ${w}` : ''}`, related: [h.id] })
    }
  }
  return out
}
