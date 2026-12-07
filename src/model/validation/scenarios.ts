import { ucaItem } from '../stpa/hazards'
import { CAUSE_LABELS, scenarioTarget } from '../stpa/scenario'
import { operationOf } from '../operation/operations'
import { actuationIssues, emptyUniverses, lawIssues, postIssues, ruleConflicts, symbolViolations, unexplained } from '../simulation/traceChecks'
import { diagnose, witness } from '../simulation/diagnosis'
import { laneInstanceIssues } from '../simulation/traceState'
import { itemsOfKind } from '../project/tree'
import type { Id } from '../base/ids'
import { idOf } from '../trace/lane'
import { defineCheck, defineRules } from './rules'

const rules = defineRules({
  'scenario-no-target': { title: 'Scenario not linked to its UCA / control action', why: 'A scenario explains one UCA or one control action; without that link its context is lost.', fix: 'Choose the UCA or control action this scenario belongs to.' },
  'scenario-no-hazard': { title: 'Scenario not linked to a hazard', why: 'Scenarios about improper execution have no UCA to inherit hazards from, so they need their own hazard links.', fix: 'Link the hazard(s) that can result from this scenario.' },
  'scenario-no-stride': { title: 'Adversarial scenario without STRIDE category', why: 'STPA-Sec classifies adversarial scenarios by STRIDE category (STRIDE is switched on for this project).', fix: 'Select at least one STRIDE category or mark the scenario non-adversarial.' },
  'trace-law': { title: 'Trace state breaks a domain law', why: 'A domain law holds in every state, so a trace state that breaks it is impossible.', fix: 'Change the values of that step so the law holds, or correct the law.' },
  'trace-rule-conflict': { title: 'Trace value contradicts the computing rules', why: 'A computed variable follows from its parts: once the parts have values in a trace, its value is determined by the rules or the defined value.', fix: 'Clear the value (it is computed) or change the parts.' },
  'trace-pre': { title: 'Operation occurs where its precondition does not hold', why: 'An operation can only happen in a state that satisfies its precondition (what makes it possible, not what makes it safe).', fix: 'Change the trace so the state allows the operation, or relax the precondition if the operation is possible there.' },
  'trace-post': { title: 'Trace disagrees with an operation\'s postcondition', why: 'When an operation occurs, its postcondition says what changes: variables of its instances that no row sets stay unchanged.', fix: 'Remove the conflicting value from the trace, or add a row to the operation if the change is intended.' },
  'trace-actuation': { title: 'Trace breaks the actuator assumption (command, then effect)', why: 'With explicit actuation a control action is only a command; the actuator should respond with the operation in time, and not act uncommanded. This trace shows that failing: a command without effect, a late effect, or an effect without command. That may be exactly what the scenario shows.', fix: 'If this is the scenario, set its cause to actuator or delivery. Otherwise add the missing event, or check the latency and the control action\'s operation.' },
  'trace-no-instances': { title: 'Quantifier over instances the trace does not name', why: 'A condition over “all” or “no” instances can be neither shown nor refuted when the trace names no instance.', fix: 'Name the instances in the trace, by adding a row for an instance or declaring them.' },
  'trace-instance': { title: 'Trace row names an instance that is not declared for its entity', why: 'A row about one instance needs a name declared in the trace for the right entity.', fix: 'Declare the instance for the right entity in the trace, or rename the row.' },
  'trace-unexplained': { title: 'Change in a trace that no operation explains', why: 'In a trace with operations, a world variable should change only through an operation that occurs. Otherwise the change has no cause in the model.', fix: 'Add the operation (spontaneous for events outside the controller\'s control) at that step, or cover the variable in an existing postcondition.' },
  'trace-symbol-property': { title: 'Trace breaks a property of a symbolic type', why: 'Unique values must not repeat, monotonic ones must not decrease and sequential ones must advance one step at a time. A violation is either a mistake in the trace or exactly the scenario to analyse (replay, stale data, lost message).', fix: 'Correct the value in the trace, or keep it if the violation is what the scenario describes.' },
  'trace-no-witness': { title: 'Trace does not exhibit the UCA', why: 'A scenario trace should show the unsafe control action: the UCA context holds at the step where the action is sent (or not sent).', fix: 'Adjust the values at the action step, or add / fix the control action event.' },
  'trace-cause-mismatch': { title: 'Trace points at a different causal factor', why: 'Comparing world, signal and belief at the action step suggests another cause than the one chosen: signal ≠ world → feedback; signal = world but belief ≠ signal → process model; belief = world → control algorithm.', fix: 'Change the causal factor, or adjust the trace.' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

defineCheck(({ p, L, add, nonLeaf }) => {
  for (const s of itemsOfKind(p, 'scenario')) {
    if (!scenarioTarget(s)) add('warning', s, 'scenario-no-target', `${L[s.id]}: not linked to a ${s.scenarioType === 'uca' ? 'UCA' : 'control action'}`)
    if (s.scenarioType === 'ca') {
      if (s.hazards.length === 0) add('warning', s, 'scenario-no-hazard', `${L[s.id]}: no hazard linked`)
      nonLeaf(s, s.hazards)
    }
    if (s.trace.steps.length) {
      const c = s.trace.steps.map((_, i) => ruleConflicts(p, s.trace, i)).find((x) => x.length)?.[0]
      if (c) add('warning', s, 'trace-rule-conflict', `${L[s.id]}: ${p.items[idOf(c[0])]?.title || L[idOf(c[0])]} is set to ${c[1]}, but its rules or definition give ${c[2]}`, [idOf(c[0]) as Id])
      const pi = postIssues(p, s.trace)[0]
      if (pi) add('warning', s, pi.pre ? 'trace-pre' : 'trace-post', `${L[s.id]}: step ${pi.step + 1}: ${pi.msg}`, [pi.op])
      const conds = [ucaItem(p, s)?.when ?? null, ...s.trace.steps.flatMap((st) => st.events.map((e) => operationOf(p, e.on)?.pre ?? null))]
      const eu = emptyUniverses(p, s.trace, conds)[0]
      if (eu) add('info', s, 'trace-no-instances', `${L[s.id]}: a condition says "no" or "all" over ${p.items[eu]?.title || 'an entity'}, but the trace names no instance of it, so it stays undecided`, [eu])
      const li0 = laneInstanceIssues(p, s.trace)[0]
      if (li0) add('warning', s, 'trace-instance', `${L[s.id]}: ${li0.why === 'bad' ? `${p.items[idOf(li0.lane) as Id]?.title || 'a variable'} names ${li0.name}, but it has no such instance end` : `${li0.name} (a row of ${p.items[idOf(li0.lane) as Id]?.title || 'a variable'}) is ${li0.why === 'other' ? 'declared as an instance of another entity, not' : 'not declared as an instance of'} ${p.items[li0.entity]?.title || 'its entity'}`}`, [idOf(li0.lane) as Id])
      const un = unexplained(p, s.trace)[0]
      if (un) add('info', s, 'trace-unexplained', `${L[s.id]}: step ${un.step + 1}: ${p.items[idOf(un.lane) as Id]?.title || 'a variable'} changes, but no operation that occurs explains it`, [idOf(un.lane) as Id])
      const ai = actuationIssues(p, s.trace)[0]
      if (ai) add('info', s, 'trace-actuation', `${L[s.id]}: step ${ai.step + 1}: ${ai.kind === 'uncommanded' ? `${p.items[ai.op]?.title || 'the operation'} occurs without a command` : ai.kind === 'late' ? `${L[ai.ca!]} is answered by ${p.items[ai.op]?.title || 'the operation'} only after its latency` : `${L[ai.ca!]} is not answered by ${p.items[ai.op]?.title || 'the operation'}`}`, [ai.op])
      const li = lawIssues(p, s.trace)[0]
      if (li) add('warning', s, 'trace-law', `${L[s.id]}: step ${li.step + 1}: breaks the law "${p.items[li.law]?.title ?? ''}"`, [li.law])
      const sv = symbolViolations(p, s.trace)[0]
      if (sv) add('warning', s, 'trace-symbol-property', `${L[s.id]}: ${p.items[sv.id]?.title || L[sv.id]} goes from ${sv.previous} to ${sv.value}, which breaks "${sv.property}" (step ${sv.step + 1})`, [sv.id])
      const w = witness(p, s)
      if (w && w.ok === false) add('warning', s, 'trace-no-witness', `${L[s.id]}: ${w.why}`)
      const d = w?.ok ? diagnose(p, s) : null
      if (d && s.cause && d.cause !== s.cause && s.cause !== 'controller-failure' && s.cause !== 'other-controller' && !(s.cause === 'process-model' && d.why.startsWith('no signal'))) add('info', s, 'trace-cause-mismatch', `${L[s.id]}: trace suggests "${CAUSE_LABELS[d.cause]}" (${d.why})`)
    }
    if (p.meta.strideEnabled && s.adversarial && s.stride.length === 0)
      add('warning', s, 'scenario-no-stride', `${L[s.id]}: adversarial scenario without STRIDE category`)
  }
})
