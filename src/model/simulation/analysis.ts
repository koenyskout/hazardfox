import { diagnose, witness } from './diagnosis'
import { actuationIssues, argIssues, emptyUniverses, lawIssues, postIssues, ruleConflicts, symbolViolations, unexplained } from './traceChecks'
import { laneInstanceIssues } from './lanes'
import { replay } from './replay'
import { operationOf } from '../operation/operations'
import { ucaItem } from '../stpa/hazards'
import type { Cause, Scenario } from '../stpa/scenario'
import type { Expr } from '../expr/ast'
import type { Id } from '../base/ids'
import type { Lane } from '../trace/lane'
import type { Project } from '../project/item'
import type { Trace } from '../trace/types'

type Of<T> = T extends (...a: never[]) => (infer R)[] ? R : never

/** Everything wrong or suspicious about a trace, as one list: what it is (`type`), where (`step`, `lane`, items) and the data a message needs. */
export type TraceFinding =
  /** A value set in the trace that its rules or definition contradict. */
  | { type: 'rule-conflict'; step: number; lane: Lane; value: string; expected: string }
  /** An occurring operation whose precondition is false (`pre`) or that disagrees with its postcondition. */
  | ({ type: 'operation' } & Of<typeof postIssues>)
  /** A condition over all / no instances of an entity the trace never names. */
  | { type: 'no-instances'; entity: Id<'entity'> }
  | ({ type: 'instance' } & Of<typeof laneInstanceIssues>)
  /** A domain variable changes that no occurring operation explains. */
  | ({ type: 'unexplained' } & Of<typeof unexplained>)
  /** The actuator assumption (command, then effect) fails. */
  | ({ type: 'actuation' } & Of<typeof actuationIssues>)
  /** An event argument that is no parameter of its action or operation, or a value that does not fit it. */
  | ({ type: 'event-arg' } & Of<typeof argIssues>)
  | ({ type: 'law' } & Of<typeof lawIssues>)
  /** A property of a symbolic type breaks (unique, monotonic, sequential). */
  | ({ type: 'symbol' } & Of<typeof symbolViolations>)
  /** The trace does not exhibit the UCA at its action step. */
  | { type: 'no-witness'; step: number; why: string }
  /** The trace suggests another causal factor than the scenario's. */
  | { type: 'cause-mismatch'; cause: Cause; why: string }

export type FindingOf<T extends TraceFinding['type']> = Extract<TraceFinding, { type: T }>

/** All findings of a trace on its own; `when` is the condition (a UCA context) it should also name instances for. Per type, in step order. */
export function analyzeTrace(p: Project, t: Trace, when: Expr | null = null): TraceFinding[] {
  if (!t.steps.length) return []
  const r = replay(p, t)
  const conds = [when, ...t.steps.flatMap((st) => st.events.map((e) => operationOf(p, e.on)?.pre ?? null))]
  return [
    ...t.steps.flatMap((_, i) => ruleConflicts(p, t, i, r).map(([lane, value, expected]): TraceFinding => ({ type: 'rule-conflict', step: i, lane, value, expected }))),
    ...postIssues(p, t, r).map((x): TraceFinding => ({ type: 'operation', ...x })),
    ...emptyUniverses(p, t, conds, r).map((entity): TraceFinding => ({ type: 'no-instances', entity })),
    ...laneInstanceIssues(p, t).map((x): TraceFinding => ({ type: 'instance', ...x })),
    ...unexplained(p, t, r).map((x): TraceFinding => ({ type: 'unexplained', ...x })),
    ...actuationIssues(p, t).map((x): TraceFinding => ({ type: 'actuation', ...x })),
    ...argIssues(p, t).map((x): TraceFinding => ({ type: 'event-arg', ...x })),
    ...lawIssues(p, t, r).map((x): TraceFinding => ({ type: 'law', ...x })),
    ...symbolViolations(p, t, r).map((x): TraceFinding => ({ type: 'symbol', ...x })),
  ]
}

/** The findings of a scenario's trace, plus whether it exhibits its UCA and whether it points at the chosen cause. */
export function analyzeScenario(p: Project, s: Scenario): TraceFinding[] {
  if (!s.trace.steps.length) return []
  const out = analyzeTrace(p, s.trace, ucaItem(p, s)?.when ?? null)
  const w = witness(p, s)
  if (w && w.ok === false) out.push({ type: 'no-witness', step: w.step, why: w.why })
  const d = w?.ok ? diagnose(p, s) : null
  if (d && s.cause && d.cause !== s.cause && s.cause !== 'controller-failure' && s.cause !== 'other-controller' && !(s.cause === 'process-model' && d.why.startsWith('no signal'))) out.push({ type: 'cause-mismatch', cause: d.cause, why: d.why })
  return out
}
