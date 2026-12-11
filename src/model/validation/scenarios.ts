import { analyzeScenario, describe, type TraceFinding } from '../simulation/analysis'
import { scenarioTarget } from '../stpa/scenario'
import { itemsOfKind } from '../project/tree'
import { defineCheck, defineRules, type RuleId, type Severity } from './rules'

const rules = defineRules({
  'scenario-no-target': { title: 'Scenario not linked to its UCA / control action', why: 'A scenario explains one UCA or one control action; without that link its context is lost.', fix: 'Choose the UCA or control action this scenario belongs to.' },
  'scenario-no-hazard': { title: 'Scenario not linked to a hazard', why: 'Scenarios about improper execution have no UCA to inherit hazards from, so they need their own hazard links.', fix: 'Link the hazard(s) that can result from this scenario.' },
  'scenario-no-stride': { title: 'Adversarial scenario without STRIDE category', why: 'STPA-Sec classifies adversarial scenarios by STRIDE category (STRIDE is switched on for this project).', fix: 'Select at least one STRIDE category or mark the scenario non-adversarial.' },
  'trace-law': { title: 'Trace state breaks a domain law', why: 'A domain law holds in every state, so a trace state that breaks it is impossible.', fix: 'Change the values of that step so the law holds, or correct the law.' },
  'trace-rule-conflict': { title: 'Trace value contradicts the computing rules', why: 'A computed variable follows from its parts: once the parts have values in a trace, its value is determined by the rules or the defined value.', fix: 'Clear the value (it is computed) or change the parts.' },
  'trace-pre': { title: 'Operation occurs where its precondition does not hold', why: 'An operation can only happen in a state that satisfies its precondition (what makes it possible, not what makes it safe).', fix: 'Change the trace so the state allows the operation, or relax the precondition if the operation is possible there.' },
  'trace-post': { title: 'Trace disagrees with an operation\'s postcondition', why: 'When an operation occurs, its rows say what the variables they set become; a value outside a choice, or another value than a row computes, contradicts it.', fix: 'Correct the value in the trace, or the row if the trace is right.' },
  'trace-actuation': { title: 'Trace breaks the actuator assumption (command, then effect)', why: 'With explicit actuation a control action is only a command; the actuator should respond with the operation in time, and not act uncommanded. This trace shows that failing: a command without effect, a late effect, or an effect without command. That may be exactly what the scenario shows.', fix: 'If this is the scenario, set its cause to actuator or delivery. Otherwise add the missing event, or check the latency and the control action\'s operation.' },
  'trace-no-instances': { title: 'Quantifier over instances the trace does not name', why: 'Over no instance “all” and “no” are trivially true, which is rarely what the scenario means.', fix: 'Add a row for an instance the trace is about.' },
  'trace-instance': { title: 'Trace row does not name its instances properly', why: 'A row of a variable about many instances names one at every such end, and a name stands for one kind of thing throughout the trace.', fix: 'Name the instance in the row, or rename it so that it is not used as two unrelated kinds.' },
  'trace-unexplained': { title: 'Change in a trace that no operation explains', why: 'A variable changes only where an operation that occurs sets it (or an operation without rows, which may change anything); everything else keeps its value. A change no operation sets has no cause in the model.', fix: 'Add the operation (spontaneous for events outside the controller\'s control) at that step, or cover the variable in an existing postcondition.' },
  'trace-symbol-property': { title: 'Trace breaks a property of a symbolic type', why: 'Unique values must not repeat. A violation is either a mistake in the trace or exactly the scenario to analyse (replay, stale data, lost message).', fix: 'Correct the value in the trace, or keep it if the violation is what the scenario describes.' },
  'trace-algorithm': { title: 'Control action sent against its control algorithm', why: 'The control action has a formal control algorithm, and at this step the controller\'s beliefs and internal state make it false: by its algorithm the controller would not send it. Either the trace shows a flaw beyond the algorithm (a fault, an inadequate algorithm in the real system), or a value in the trace is wrong.', fix: 'If the scenario is meant, say so in the scenario (cause: control algorithm); otherwise correct the beliefs or the event.' },
  'trace-existence': { title: 'Trace uses an instance that does not exist', why: 'An instance of a created entity exists from the step an operation creates it (a new parameter) until one deletes it. While it does not exist it has no values and no relationship holds for it. Here the trace acts on one or sets a value of one while it does not exist, or creates one that already exists.', fix: 'Create the instance first (an event on an operation with a new parameter) and act on it only while it exists. If the instance was there all along, leave it out of the creating event.' },
  'trace-cardinality': { title: 'Trace breaks a cardinality', why: 'A relationship end with cardinality 1 or 0..1 (or another bound) says how many instances there may be related to each instance at the other end. In this step the trace relates more (or fewer) than that: two patients attached to one pump, a train on no section.', fix: 'If the trace shows what can really happen, the cardinality is wrong (make it * or 0..1) and the situation may be a hazard; otherwise correct the trace.' },
  'trace-property': { title: 'Trace breaks an expected property', why: 'A written expected property, the lifetime of a relationship (stays once made, never changes) or a monotonic / sequential type says how values may change from one step to the next; this trace changes them otherwise.', fix: 'Correct the trace, or the property if the change is possible after all.' },
  'trace-stop': { title: 'Trace stops a control action that is not being applied', why: 'A continuous control action is applied from the step where it is sent until a step where it is stopped. Stopping an instantaneous action, something that is no control action, or one that is not being applied has no meaning.', fix: 'Send the action in an earlier step, remove the stop, or mark the control action continuous.' },
  'trace-event-arg': { title: 'Trace event argument does not fit', why: 'An argument of a trace event must be a parameter of that control action (or its operation) and have a value that fits the parameter\'s type; otherwise it is ignored or contradicts the model.', fix: 'Correct the argument name or value in the event, or declare the parameter.' },
  'trace-no-witness': { title: 'Trace does not exhibit the UCA', why: 'A scenario trace should show the unsafe control action: the UCA context holds at the step where the action is sent (or not sent).', fix: 'Adjust the values at the action step, or add / fix the control action event.' },
  'trace-cause-mismatch': { title: 'Trace points at a different causal factor', why: 'Comparing world, signal and belief at the action step suggests another cause than the one chosen: signal ≠ world → feedback; signal = world but belief ≠ signal → process model; belief = world → control algorithm.', fix: 'Change the causal factor, or adjust the trace.' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

/** The rule and severity a trace finding is reported under. */
function ruleOf(f: TraceFinding): [Severity, RuleId] {
  switch (f.type) {
    case 'rule-conflict': return ['warning', 'trace-rule-conflict']
    case 'operation': return ['warning', f.pre ? 'trace-pre' : 'trace-post']
    case 'no-instances': return ['info', 'trace-no-instances']
    case 'instance': return ['warning', 'trace-instance']
    case 'unexplained': return ['info', 'trace-unexplained']
    case 'actuation': return ['info', 'trace-actuation']
    case 'stop': return ['warning', 'trace-stop']
    case 'event-arg': return ['warning', 'trace-event-arg']
    case 'law': return ['warning', 'trace-law']
    case 'symbol': return ['warning', 'trace-symbol-property']
    case 'existence': return ['warning', 'trace-existence']
    case 'property': return ['warning', f.why === 'cardinality' ? 'trace-cardinality' : 'trace-property']
    case 'algorithm': return ['info', 'trace-algorithm']
    case 'no-witness': return ['warning', 'trace-no-witness']
    case 'cause-mismatch': return ['info', 'trace-cause-mismatch']
  }
}

defineCheck(({ p, L, add, nonLeaf }) => {
  for (const s of itemsOfKind(p, 'scenario')) {
    if (!scenarioTarget(s)) add('warning', s, 'scenario-no-target', `${L[s.id]}: not linked to a ${s.scenarioType === 'uca' ? 'UCA' : 'control action'}`)
    if (s.scenarioType === 'ca') {
      if (s.hazards.length === 0) add('warning', s, 'scenario-no-hazard', `${L[s.id]}: no hazard linked`)
      nonLeaf(s, s.hazards)
    }
    const seen = new Set<string>()
    for (const f of analyzeScenario(p, s)) {
      const [severity, rule] = ruleOf(f)
      if (seen.has(rule)) continue
      seen.add(rule)
      const d = describe(p, f, L)
      add(severity, s, rule, `${L[s.id]}: ${d.step === undefined ? '' : `step ${d.step + 1}: `}${d.text}`, d.items)
    }
    if (p.meta.strideEnabled && s.adversarial && s.stride.length === 0)
      add('warning', s, 'scenario-no-stride', `${L[s.id]}: adversarial scenario without STRIDE category`)
  }
})
