import { Lane } from '../trace/lane'
import { satisfiable } from './satisfiable'
import { computedOf, rulesOf } from '../domain/variable'
import type { Project } from '../project/item'
import type { Scenario } from '../stpa/scenario'
import { ucaItem } from '../stpa/hazards'
import type { Trace, TraceStep } from '../trace/types'


export type ContextStep = { status: 'found'; step: TraceStep } | { status: 'never' | 'unknown' | 'none'; reason: string }

/** A trace step in which the scenario's UCA context holds, found by the solver (any condition shape, quantifiers and computed variables included). Values of computed / refined variables are left to the trace, which derives them. */
export async function contextStep(p: Project, s: Scenario, t: Trace, opts: { instances?: number } = {}): Promise<ContextStep> {
  const u = ucaItem(p, s)
  if (!u?.when) return { status: 'none', reason: 'The UCA has no formal context.' }
  const r = await satisfiable(p, [{ expr: u.when, ctx: { p } }], opts)
  if (r.status === 'unsat') return { status: 'never', reason: 'The context can never hold.' }
  if (r.status === 'unknown') return { status: 'unknown', reason: r.reason }
  const values: TraceStep['values'] = new Map()
  for (const x of r.witness) {
    const v = x.id ? p.items[x.id] : null
    if (v?.kind !== 'variable' || v.layer !== 'domain' || computedOf(v) || rulesOf(v).length || x.value === '' || x.label.includes('′')) continue
    values.set(Lane.variable(v.id, x.names ?? []), x.value.replace(/^#/, ''))
  }
  return { status: 'found', step: { t: 't' + t.steps.length, note: 'The context holds (found by the solver).', values, events: [] } }
}


