import { diagnose, witness } from './diagnosis'
import { actuationIssues, algorithmIssues, argIssues, existenceIssues, stopIssues, emptyUniverses, lawIssues, postIssues, propertyIssues, ruleConflicts, symbolViolations, unexplained } from './traceChecks'
import { laneInstanceIssues } from './lanes'
import { replay } from './replay'
import { operationOf } from '../operation/operations'
import { ucaItem } from '../stpa/hazards'
import type { Cause, Scenario } from '../stpa/scenario'
import type { Expr } from '../expr/ast'
import type { Id, Labels } from '../base/ids'
import { idOf } from '../trace/lane'
import { CAUSE_LABELS } from '../stpa/scenario'
import type { Project } from '../project/item'
import type { Trace } from '../trace/types'

type Of<T> = T extends (...a: never[]) => (infer R)[] ? R : never

/** Everything wrong or suspicious about a trace, as one list: what it is (`type`), where (`step`, `lane`, items) and the data a message needs. */
export type TraceFinding =
  /** A value set in the trace that its rules or definition contradict. */
  | ({ type: 'rule-conflict' } & Of<typeof ruleConflicts>)
  /** An occurring operation whose precondition is false (`pre`) or that disagrees with its postcondition. */
  | ({ type: 'operation' } & Of<typeof postIssues>)
  /** A condition over all / no instances of an entity the trace never names. */
  | { type: 'no-instances'; entity: Id<'entity'> }
  | ({ type: 'instance' } & Of<typeof laneInstanceIssues>)
  /** A domain variable changes that no occurring operation explains. */
  | ({ type: 'unexplained' } & Of<typeof unexplained>)
  /** The actuator assumption (command, then effect) fails. */
  | ({ type: 'actuation' } & Of<typeof actuationIssues>)
  /** A `stopped` event on something that is not a continuous control action that is being applied. */
  | ({ type: 'stop' } & Of<typeof stopIssues>)
  /** An event argument that is no parameter of its action or operation, or a value that does not fit it. */
  | ({ type: 'event-arg' } & Of<typeof argIssues>)
  | ({ type: 'law' } & Of<typeof lawIssues>)
  /** A value of a unique symbolic type repeats. */
  | ({ type: 'symbol' } & Of<typeof symbolViolations>)
  /** A control action is sent where its control algorithm says not to. */
  | ({ type: 'algorithm' } & Of<typeof algorithmIssues>)
  /** A step property breaks: a written expected property, a relationship's lifetime, a monotonic or sequential symbolic type. */
  | ({ type: 'property' } & Of<typeof propertyIssues>)
  /** An instance of a created entity used while it does not exist. */
  | ({ type: 'existence' } & Of<typeof existenceIssues>)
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
    ...ruleConflicts(p, t, r).map((x): TraceFinding => ({ type: 'rule-conflict', ...x })),
    ...postIssues(p, t, r).map((x): TraceFinding => ({ type: 'operation', ...x })),
    ...emptyUniverses(p, t, conds, r).map((entity): TraceFinding => ({ type: 'no-instances', entity })),
    ...laneInstanceIssues(p, t).map((x): TraceFinding => ({ type: 'instance', ...x })),
    ...unexplained(p, t, r).map((x): TraceFinding => ({ type: 'unexplained', ...x })),
    ...actuationIssues(p, t).map((x): TraceFinding => ({ type: 'actuation', ...x })),
    ...stopIssues(p, t).map((x): TraceFinding => ({ type: 'stop', ...x })),
    ...argIssues(p, t).map((x): TraceFinding => ({ type: 'event-arg', ...x })),
    ...lawIssues(p, t, r).map((x): TraceFinding => ({ type: 'law', ...x })),
    ...symbolViolations(p, t, r).map((x): TraceFinding => ({ type: 'symbol', ...x })),
    ...propertyIssues(p, t, r).map((x): TraceFinding => ({ type: 'property', ...x })),
    ...algorithmIssues(p, t, r).map((x): TraceFinding => ({ type: 'algorithm', ...x })),
    ...existenceIssues(p, t, r).map((x): TraceFinding => ({ type: 'existence', ...x })),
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

/** A finding in words: the sentence (without the step), the step it is about and the items it concerns. */
export function describe(p: Project, f: TraceFinding, L: Labels): { text: string; step?: number; items: Id[] } {
  const title = (id: string, fallback = 'a variable') => p.items[id]?.title || fallback
  const lane = (l: Parameters<typeof idOf>[0]) => title(idOf(l), L[idOf(l)])
  switch (f.type) {
    case 'rule-conflict': return { step: f.step, text: `${lane(f.lane)} is set to ${f.value}, but its rules or definition give ${f.expected}`, items: [idOf(f.lane)] }
    case 'operation': return { step: f.step, text: f.msg, items: [f.op] }
    case 'no-instances': return { text: `a condition says "no" or "all" over ${title(f.entity, 'an entity')}, but the trace names no instance of it, so it stays undecided`, items: [f.entity] }
    case 'instance': return { text: f.why === 'unnamed' ? `${lane(f.lane)} does not say which ${p.items[f.entity]?.title ?? 'instance'} it is about` : f.why === 'bad' ? `${lane(f.lane)} names ${f.name}, but it has no such instance end` : `${f.name} is used as unrelated kinds of thing (here, in ${lane(f.lane)}, as ${title(f.entity, 'an entity')})`, items: [idOf(f.lane)] }
    case 'unexplained': return { step: f.step, text: `${lane(f.lane)} changes, but no operation of this step sets it`, items: [idOf(f.lane)] }
    case 'actuation': return { step: f.step, text: f.kind === 'uncommanded' ? `${title(f.op, 'the operation')} occurs without a command` : `${L[f.ca!]} is ${f.kind === 'late' ? 'answered by' : 'not answered by'} ${title(f.op, 'the operation')}${f.kind === 'late' ? ' only after its latency' : ''}`, items: [f.op] }
    case 'stop': return { step: f.step, text: f.kind === 'not-action' ? `${title(f.on, 'an item')} is stopped, but only a control action can be` : f.kind === 'instantaneous' ? `${L[f.on]} is stopped, but it is instantaneous: only a continuous control action is applied for a while` : `${L[f.on]} is stopped, but it is not being applied (no earlier step sends it)`, items: [f.on] }
    case 'event-arg': return { step: f.step, text: f.msg, items: [f.on] }
    case 'law': return { step: f.step, text: `breaks the law "${title(f.law, '')}"`, items: [f.law] }
    case 'symbol': return { step: f.step, text: `${title(f.id, L[f.id])} goes from ${f.previous} to ${f.value}, which breaks "${f.property}"`, items: [f.id] }
    case 'algorithm': return { step: f.step, text: `${L[f.ca]} is sent although its control algorithm says not to (the controller's beliefs and state here do not call for it)`, items: [f.ca] }
    case 'property': {
      const what = f.lane ? lane(f.lane) : title(f.source, L[f.source] ?? 'the property'), change = f.lane ? ` (from ${f.previous || '?'} to ${f.value || '?'})` : ''
      const rel = p.items[f.source], others = Object.values(f.bind).join(', ')
      if (f.why === 'cardinality' && rel?.kind === 'relationship' && f.end !== undefined) {
        const e = rel.ends[f.end], what = p.items[e.entity]?.title || 'instances'
        return { step: f.step, text: `${others ? `for ${others}, ` : ''}${title(f.source, 'the relationship')} relates a number of ${what} other than its cardinality ${e.card} allows`, items: [f.source] }
      }
      const text = f.why === 'property' ? `breaks the expected property "${title(f.source, '')}"` : f.why === 'stays-once-made' ? `${what} ends${change}, although the relationship stays once made` : f.why === 'fixed' ? `${what} changes${change}, although the relationship never changes` : f.why === 'monotonic' ? `${what} goes back${change}, although it never decreases` : `${what} skips a value${change}, although it changes one step at a time`
      return { step: f.step, text, items: [f.source] }
    }
    case 'existence': {
      const on = f.on ? title(f.on, L[f.on] ?? 'an operation') : ''
      const text = f.why === 'absent' ? `${on} acts on ${f.name}, which does not exist here (not created yet, or deleted)` : f.why === 'exists' ? `${on} creates ${f.name}, which already exists` : `${lane(f.lane!)} is set, but ${f.name} does not exist here (not created yet, or deleted)`
      return { step: f.step, text, items: f.on ? [f.on] : f.lane ? [idOf(f.lane)] : [] }
    }
    case 'no-witness': return { text: f.why, items: [] }
    case 'cause-mismatch': return { text: `trace suggests "${CAUSE_LABELS[f.cause]}" (${f.why})`, items: [] }
  }
}
