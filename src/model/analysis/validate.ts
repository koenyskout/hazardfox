import { computeLabels } from '../core/labels'
import { effectiveLosses } from '../core/derived'
import { argError } from '../core/params'
import { mentions } from '../core/mention'
import { refsOf, scenarioTarget, ucaItem } from '../core/refs'
import { affectable, beliefsAbout, beliefsOf, isPredicate } from '../core/relations'
import { partsOf, updatedBy, updates } from '../formal/formal'
import { allParams, operationOf, postDiags, preDiags, ucaImpossible, viaError } from '../formal/operations'
import { actuationIssues, diagnose, lawIssues, postIssues, ruleConflicts, symbolViolations, unexplained, witness, emptyUniverses, laneInstanceIssues } from '../formal/traces'
import { children, isLeaf, itemsOfKind, VARIABLE_OWNER } from '../core/tree'
import { CAUSE_LABELS, LAYER_SHORT, type Id, type Item, type Project, rulesOf, otherwiseOf, computedOf } from '../core/types'
import { guideApplies } from './uca'
import { endName, readingValid } from '../core/labels'
import { varsOf } from '../lang/atoms'
import { check } from '../lang/typing'
import { type Expr } from '../core/types'
import { eq, refsOf as refsOf2, variable } from '../core/expr'
import { varOf } from '../core/lane'
import { parseTime, valuesOf } from '../core/variables'

export const SEVERITIES = ['error', 'warning', 'info'] as const
export type Severity = (typeof SEVERITIES)[number]

export interface Issue {
  severity: Severity
  item: Id | null
  message: string
  /** Key into RULES: what is wrong and how to improve it */
  rule?: RuleId
  /** Other items the finding is about (e.g. the non-leaf hazard a UCA links to) */
  related?: Id[]
  /** 'ai': from the AI review (probabilistic hint) */
  source?: 'ai'
  /** A UCA that would close the gap (one-click add) */
  draft?: { ca: Id<'ca'>; hazards: Id<'hazard'>[]; when: Expr | null }
  /** A condition to add to an operation's precondition so the finding disappears (verified by the solver) */
  guard?: Expr
}

export interface Rule { title: string; why: string; fix: string }

/** Explanation of every finding type: what the problem is, why it matters (STPA Handbook) and how to improve. */
const untyped = (x: { type: string; rangeType?: string; enumType?: string; symbolicType?: string }) => (x.type === 'range' && !x.rangeType) || (x.type === 'enum' && !x.enumType) || (x.type === 'symbolic' && !x.symbolicType)

export const RULES = {
  'dangling-ref': { title: 'Link to a deleted item', why: 'A link field points at an item that no longer exists, so traceability is broken.', fix: 'Open the item and choose a new target, or clear the link.' },
  'dangling-mention': { title: 'Reference to a deleted item in the text', why: 'The text contains an @-reference to an item that no longer exists, so it cannot be shown as a label.', fix: 'Edit the description or notes and remove or replace the reference.' },
  'no-title': { title: 'Item has no title', why: 'Items without a title cannot be recognised in lists, the diagram or the exported report.', fix: 'Give the item a short, concrete title.' },
  'hazard-no-loss': { title: 'Hazard not linked to a loss', why: 'A hazard is a system state that can lead to a loss. Without the link it is unclear why the hazard matters, and the trace to stakeholders is lost.', fix: 'Link the hazard (or one of its parents) to every loss it can lead to. If none applies, it may not be a hazard.' },
  'hazard-no-constraint': { title: 'Hazard without system-level constraint', why: 'Every hazard needs a system-level constraint stating what must hold to prevent it; this is what later steps and requirements refine.', fix: 'Add a constraint that inverts the hazard ("<System> must …") and link it to the hazard.' },
  'loss-no-hazard': { title: 'No hazard leads to this loss', why: 'Each loss should be reachable from at least one hazard, otherwise the analysis does not address it.', fix: 'Link the hazards that can lead to this loss, or add them. If nothing can lead to the loss, reconsider whether it belongs in the analysis.' },
  'non-leaf-target': { title: 'Linked to a hazard that has sub-hazards', why: 'Constraints, UCAs and scenarios must link to the most specific hazards (those without sub-hazards) so that coverage can be judged per hazard.', fix: 'Replace the link by the relevant sub-hazard(s).' },
  'constraint-no-hazard': { title: 'Constraint not linked to a hazard', why: 'A system-level constraint exists to prevent hazards; without a link it cannot be traced or checked.', fix: 'Link the constraint to the hazard(s) it prevents.' },
  'ca-instantaneous-stsoon': { title: 'Instantaneous control action with "stopped too soon / applied too long" UCA', why: 'This guide word only applies to continuous control actions; an instantaneous one cannot be stopped or applied for too long.', fix: 'Delete the UCA, or change the duration of the control action to continuous if that is wrong.' },
  'ca-na-conflict': { title: 'Guide word marked not applicable but has UCAs', why: 'The control action says a guide word cannot apply, yet UCAs exist for it. One of the two is wrong.', fix: 'Remove the "not applicable" mark, or delete the UCAs.' },
  'ca-no-scenarios': { title: 'No scenarios for improper execution of the control action', why: 'Besides why a UCA happens, STPA asks why a control action is not executed properly (actuator, delay, controlled process).', fix: 'Add scenarios of type "control action not executed properly" for this control action.' },
  'controller-no-pm': { title: 'Controller without process model', why: 'A controller decides on what it believes about the process (its process model). UCA contexts and scenarios about flawed beliefs need these beliefs.', fix: 'Add beliefs to the controller: in the Variable map, use "+ belief" next to the world variables it must know about.' },
  'variable-owner': { title: 'Variable has an owner of the wrong kind', why: 'World variables belong to a domain entity, signals to the feedback that carries them, beliefs and internal state to a controller. Otherwise it is unclear whose state the variable is.', fix: 'Open the variable and choose an owner of the right kind, or change its layer.' },
  'context-not-world': { title: 'UCA context uses a belief or signal', why: 'The context of a UCA states what is actually true in the world (or the controller\'s own mode). What the controller believes or observes is a cause and belongs in a loss scenario (STPA Handbook, step 3).', fix: 'Use the world variable this belief / signal is about, and explain the wrong belief in a scenario.' },
  'context-unrepresented': { title: 'Controller cannot know the UCA context', why: 'The controller can only distinguish contexts it has beliefs about: every world variable in a UCA context needs a corresponding process-model variable .', fix: 'Add a belief about this variable to the controller and a feedback that reports it.' },
  'param-name': { title: 'Parameter without a unique name', why: 'UCAs refer to a control action parameter by its name.', fix: 'Give each parameter of the control action its own name.' },
  'param-type': { title: 'Parameter without a named type', why: 'Range, enumeration and symbolic parameters take their bounds, states or properties from a named type of the project, so they are defined once and reused.', fix: 'Pick a named type for the parameter, or create one from the type picker (Boolean parameters need none).' },
  'arg-invalid': { title: 'Condition on a parameter is invalid', why: 'A UCA constrains a parameter that the control action does not have, or with a value that does not fit its type.', fix: 'Pick one of the control action’s parameters and a value of its type (or remove the condition).' },
  'cond-unsat': { title: 'Condition can never hold', why: 'A hazard or UCA condition that no state satisfies (it contradicts itself, a variable\'s range or states, or the domain rules of the variables it uses) describes nothing: the UCA or hazard is vacuous, or one of the conditions is mistyped.', fix: 'Check the condition for a mistaken value or operator (an "and" that should be an "or"), or the rules and ranges of the variables.' },
  'uca-gap': { title: 'Unsafe context without a UCA', why: 'The solver found a state in which the control action is possible and, once provided, a hazard condition holds, but no UCA of this control action (provided) describes that context: the analysis misses an unsafe way of providing the action.', fix: 'Add a UCA for the context shown (the draft takes the world variables of the counterexample), or, if it cannot happen, add the domain rules or a precondition that rule the state out.' },
  'hazard-refine': { title: 'Sub-hazard is not a case of its parent', why: 'A sub-hazard refines its parent: every state in which the sub-hazard holds should also be a state of the parent hazard. The solver found a state of the sub-hazard that the parent\'s condition excludes.', fix: 'Weaken the parent condition so it covers the sub-hazard, strengthen the sub-hazard condition, or move it elsewhere in the hazard tree.' },
  'hazard-incomplete': { title: 'Sub-hazards do not cover the parent', why: 'A hazard split into sub-hazards should be complete: every state in which the parent holds should be a state of at least one sub-hazard. The solver found a state of the parent that none of them describes, so a case is missing (or the parent is broader than intended).', fix: 'Add a sub-hazard for the state shown (the example lists the variables), or narrow the parent condition.' },
  'law-inconsistent': { title: 'Domain laws contradict each other', why: 'The domain laws (invariants) and the initial condition must be satisfiable together with the domain rules; otherwise no state exists, and every solver check would prove everything.', fix: 'Remove or correct one of the laws named. Only record laws of the domain (what is physically or contractually true), never goals the design should achieve.' },
  'law-preserved': { title: 'Operation breaks a domain law', why: 'A domain law holds in every state, so every operation must leave the system in a state where it still holds. The solver found a state where the law holds, the operation is possible, and afterwards the law fails: either the operation is not allowed there (add a precondition), or the law is not a real law of the domain.', fix: 'Add the missing precondition or postcondition rows, or correct the law. If the law is really a design goal, remove it from the assumptions: goals belong in hazards and constraints.' },
  'hazard-initial': { title: 'System can start in a hazard state', why: 'The initial condition (plus the domain laws) does not exclude a state in which the hazard condition holds.', fix: 'Strengthen the initial condition, or check whether a domain law is missing.' },
  'hazard-path': { title: 'Hazard reachable from the initial state', why: 'Starting from the initial condition, the solver found a short sequence of operations (each possible, in the state it starts from) after which the hazard condition holds.', fix: 'Add a precondition to one of the operations, or a UCA / constraint for it; if the sequence cannot happen in practice, a domain law is missing.' },
  'uca-dilemma': { title: 'UCA contexts overlap: a context is missing', why: 'A provided UCA and a not-provided UCA of the same control action have contexts that can hold together (while the action is possible). Providing and not providing cannot both be unsafe in the same situation, so at least one context is incomplete: it leaves out a condition that separates the two situations.', fix: 'Find what distinguishes the two situations (the example state shows where they overlap) and add it to the context of one or both UCAs, e.g. a variable, a state of the order, or what the controller believes.' },
  'uca-redundant': { title: 'UCA context included in another', why: 'Every state of this UCA\'s context is also a state of another UCA (same control action and guide word) that already covers its hazards, so it adds nothing to the analysis.', fix: 'Merge the two, or drop the narrower one (keep it if its constraint differs).' },
  'op-hazard': { title: 'Operation can lead to a hazard', why: 'The solver found a state that is not hazardous, in which the operation is possible, and after which a hazard condition holds. The state need not be reachable in practice; it shows how the operation, by its own postcondition, can cause the hazard.', fix: 'If the operation is meant to be allowed there, add a precondition (the finding suggests a verified guard, with a one-click Add guard), or a control algorithm / UCA that covers it. If the state cannot occur, add the domain rules that rule it out.' },
  'expr-type': { title: 'Condition does not type-check', why: 'Every condition is typed: variables, constants, units and instance names must fit together (a state of the variable, a number for a range, a name introduced by a quantifier on an entity that has several instances).', fix: 'Edit the condition at the indicated spot so both sides have the same type, or remove the instance name.' },
  'belief-no-about': { title: 'Belief not linked to a world variable', why: 'A belief only has meaning if it is clear which world state it stands for; otherwise "the belief is wrong" cannot be judged.', fix: 'Choose the world variable it is about, or describe the world predicate in its definition.' },
  'belief-no-source': { title: 'Belief not updated by any feedback', why: 'A belief that no feedback updates can only be inferred (from own commands or a model) and may become outdated – a typical causal factor.', fix: 'Add a signal about this world variable to a feedback into the controller, or describe in the definition how the belief is inferred.' },
  'signal-unused': { title: 'Signal not used by the controller', why: 'The feedback reports something the receiving controller has no belief about, so it cannot influence its decisions.', fix: 'Add a belief about it to the receiving controller, or remove the signal.' },
  'relationship-reading': { title: 'Relationship reading misses an end', why: 'The reading is the sentence that conditions use for this relationship; it must mention every end, as {1}, {2}, ….', fix: 'Add the missing placeholders, or clear the reading to use the default.' },
  'relationship-ends': { title: 'Relationship ends are not distinct', why: 'Instances of a relationship are told apart by the name of the end they play (its role, by default the entity title). Two ends with the same name cannot be distinguished.', fix: 'Give the ends different roles.' },
  'refinement-cycle': { title: 'Variable refined into itself', why: 'A variable can be computed from more detailed ones. If one of those is in turn computed from the first, the value can never be determined.', fix: 'Remove the variable from the rules of the variables that are computed from it.' },
  'ca-affects-invalid': { title: 'Control action affects an unrelated variable', why: 'A control action changes world variables, or the internal state and beliefs of the controller it is sent to; other variables are not under its control.', fix: 'Remove the variable, or point the action at the node that owns it.' },
  'refinement-invalid': { title: 'Invalid refinement rule', why: 'Each rule gives one value of the computed variable under conditions on world variables; a value it cannot take or an incomplete condition makes the rule meaningless.', fix: 'Pick one of the variable\'s values and fix the condition (world variables only).' },
  'trace-law': { title: 'Trace state breaks a domain law', why: 'A law of the domain (an invariant assumption) holds in every state, so a trace state that breaks it is impossible, however the scenario is told.', fix: 'Change the values of that step so the law holds, or correct the law.' },
  'trace-rule-conflict': { title: 'Trace value contradicts the computing rules', why: 'A computed variable follows from its parts: once the parts have values in a trace, its value is determined by the rules or the defined value.', fix: 'Clear the value (it is computed) or change the parts.' },
  'op-via': { title: 'Parameter found through a relationship is not well defined', why: 'A parameter that is not named in a trace event is found by following a relationship from another parameter. That works when the relationship connects the two entities and the found instance is the only one related to the given one.', fix: 'Pick a relationship that connects the parameter\'s entity with the other parameter\'s, with a single instance at the found end, or name the parameter in the event.' },
  'def-body': { title: 'Definition does not type-check', why: 'A definition is a true / false condition over its parameters and the world variables; wherever it is called, it is inlined.', fix: 'Fix the condition, or remove it.' },
  'def-params': { title: 'Definition parameters are unclear', why: 'Each parameter needs its own name and the entity it stands for, so calls can say which instances they apply to.', fix: 'Name each parameter once and give it an entity.' },
  'def-cycle': { title: 'Definition calls itself', why: 'A definition that (indirectly) calls itself has no meaning: calls are inlined.', fix: 'Remove the call that closes the cycle.' },
  'op-pre': { title: 'Operation precondition does not type-check', why: 'A precondition is a true / false condition over the old state and the parameters. It says when the operation is possible at all, not when it is safe.', fix: 'Fix the condition, or remove it.' },
  'trace-pre': { title: 'Operation occurs where its precondition does not hold', why: 'An operation can only happen in a state that satisfies its precondition (what makes it possible, not what makes it safe).', fix: 'Change the trace so the state allows the operation, or relax the precondition if the operation is possible there.' },
  'uca-impossible': { title: 'UCA context contradicts the operation\'s precondition', why: 'The UCA says the action is provided in a context, but the operation the control action carries out is not possible there (its precondition says so). Either the UCA cannot happen as written, or the precondition is stricter than the real system (a precondition says when the operation is possible, not when it is safe).', fix: 'Check the context and the precondition: weaken the precondition if the action can in fact be provided there, or reconsider the UCA.' },
  'ca-latency': { title: 'Control action latency is not a time', why: 'A latency is a positive number with a time unit, such as 200 ms: the longest time from the command to its effect, used when a trace has numeric step times.', fix: 'Write the latency as a number and a unit, or clear it.' },
  'trace-actuation': { title: 'Trace breaks the actuator assumption (command, then effect)', why: 'With explicit actuation a control action is only the command; the actuator is assumed to answer it with the operation it realizes, in time, and to do nothing uncommanded (unless the operation is spontaneous). This trace shows the assumption failing: a command without effect, a late effect, or an effect without command. That is what the scenario is meant to show; it is information, not an error.', fix: 'If this is the scenario, set its cause to actuator or delivery. Otherwise add the missing event, or check the latency and the control action\'s operation.' },
  'op-unrealized': { title: 'No control action performs this operation', why: 'An operation that is not spontaneous happens only as the effect of a control action realizing it, so as modelled nothing can ever cause it.', fix: 'Set the operation on the control action that carries it out, or mark the operation spontaneous (an event in the environment, or a fault).' },
  'op-duration': { title: 'Operation duration is not a time', why: 'A duration is a positive number with a time unit, such as 3 s or 200 ms; it decides when the postcondition applies in a trace with numeric step times.', fix: 'Write the duration as a number and a unit, or clear it for an instantaneous operation.' },
  'op-post': { title: 'Operation postcondition does not type-check', why: 'Postconditions are rows over the old state (x) and the new state (x\'): `x\' = value` assigns, later rows may read earlier new values, a new value may only be read after the row that assigns it, and every variable is assigned once.', fix: 'Fix the row, or reorder the rows so each new value is assigned before it is used.' },
  'trace-no-instances': { title: 'Quantifier over instances the trace does not name', why: 'A condition such as "no door is open" or "all doors are closed" ranges over every instance, so with no instance named in the trace it can neither be shown nor refuted.', fix: 'Name the instances in the trace (set a value on an instance lane such as Position@d1) or declare them with the trace\'s instances.' },
  'trace-instance': { title: 'Trace row names an instance that is not declared for its entity', why: 'A row such as Position@d1 is about one instance of an entity; the trace declares which instances of each entity exist (they are what "all" and "none" range over), and the name must be one of the entity at that end of the variable.', fix: 'Declare the instance for the right entity in the trace, or rename the row.' },
  'trace-unexplained': { title: 'Change in a trace that no operation explains', why: 'In a trace with operations, a world variable should only change through an operation that occurs (a control action\'s, or an environment event such as a person stepping into the doorway). Otherwise the change has no cause in the model.', fix: 'Add the operation (spontaneous for events outside the controller\'s control) and let it occur at that step, or cover the variable in an existing operation\'s postcondition.' },
  'trace-post': { title: 'Trace disagrees with an operation\'s postcondition', why: 'When an operation occurs, its postcondition says what it changes: variables of its instances that no row assigns stay unchanged, and constraint rows must hold afterwards.', fix: 'Remove the conflicting value from the trace, or add a row to the operation (or `UNCHANGED x`) if the change is intended.' },
  'trace-symbol-property': { title: 'Trace breaks a property of a symbolic type', why: 'Unique values must not repeat, monotonic ones must not decrease and sequential ones must advance one step at a time. A violation is either a mistake in the trace or exactly the scenario to analyse (replay, stale data, lost message).', fix: 'Correct the value in the trace, or keep it if the violation is what the scenario describes.' },
  'trace-no-witness': { title: 'Trace does not exhibit the UCA', why: 'A scenario trace should show the unsafe control action: the UCA context holds at the step where the action is sent (or not sent).', fix: 'Adjust the values at the action step, or add / fix the control action event.' },
  'trace-cause-mismatch': { title: 'Trace points at a different causal factor', why: 'Comparing world, signal and belief at the action step suggests another cause than the one chosen: signal ≠ world → feedback; signal = world but belief ≠ signal → process model; belief = world → control algorithm.', fix: 'Change the causal factor, or adjust the trace.' },
  'uca-no-hazard': { title: 'UCA not linked to a hazard', why: 'An unsafe control action is only unsafe because it can lead to a hazard. The link is the definition of "unsafe".', fix: 'Link the UCA to the hazard(s) it can cause. If there is none, the context is probably not unsafe.' },
  'uca-no-constraint': { title: 'UCA without controller constraint', why: 'Each UCA yields a controller constraint, the inverse of the UCA, from which requirements are derived.', fix: 'State what the controller must (not) do in that context.' },
  'uca-no-context': { title: 'UCA without context', why: 'A control action is unsafe only in a context (a state of the system or its environment). Without it the UCA says nothing about when the action is hazardous, and cannot be told apart from the other UCAs of the same control action.', fix: 'State the context: a condition on the variables the controller knows about, or at least a sentence in the context field.' },
  'uca-no-scenario': { title: 'UCA without loss scenarios', why: 'Loss scenarios explain how each UCA could occur; they are where mitigations come from.', fix: 'Add scenarios explaining why the controller could provide or withhold the action in this context.' },
  'req-no-source': { title: 'Requirement not derived from anything', why: 'Requirements should trace to a constraint or scenario so that each one has a justification.', fix: 'Link the constraint(s) or scenario(s) this requirement addresses.' },
  'scenario-no-target': { title: 'Scenario not linked to its UCA / control action', why: 'A scenario explains one UCA or one control action; without that link its context is lost.', fix: 'Choose the UCA or control action this scenario belongs to.' },
  'scenario-no-hazard': { title: 'Scenario not linked to a hazard', why: 'Scenarios about improper execution have no UCA to inherit hazards from, so they need their own hazard links.', fix: 'Link the hazard(s) that can result from this scenario.' },
  'scenario-no-stride': { title: 'Adversarial scenario without STRIDE category', why: 'STPA-Sec classifies adversarial scenarios by STRIDE category (STRIDE is switched on for this project).', fix: 'Select at least one STRIDE category or mark the scenario non-adversarial.' },
} satisfies Record<string, Rule>
export type RuleId = keyof typeof RULES

/** Check completeness and consistency of the analysis. */
/** Findings of the rules, computed once per project value (the UI asks from several places on every edit). */
const memo = new WeakMap<Project, Issue[]>()
export function validate(p: Project): Issue[] {
  let r = memo.get(p)
  if (!r) { r = validateNow(p); memo.set(p, r) }
  return r
}
function validateNow(p: Project): Issue[] {
  const L = computeLabels(p)
  const out: Issue[] = []
  const add = (severity: Severity, item: Item | null, rule: RuleId, message: string, related?: Id[]) =>
    out.push({ severity, item: item?.id ?? null, message, rule, related })
  const nm = (i: Item) => `${L[i.id]} ${i.title}`.trim()

  // dangling references / mentions
  for (const it of Object.values(p.items)) {
    for (const r of refsOf(it)) if (!p.items[r]) add('error', it, 'dangling-ref', `${nm(it)}: refers to a deleted item`)
    for (const f of [it.description, it.notes])
      for (const id of mentions(f)) if (!p.items[id]) add('error', it, 'dangling-mention', `${nm(it)}: dangling @-reference`)
    if (!it.title.trim() && it.kind !== 'uca' && it.kind !== 'scenario' && !(it.kind === 'variable' && isPredicate(p, it))) add('warning', it, 'no-title', `${L[it.id]}: has no title`)
  }

  const hazards = itemsOfKind(p, 'hazard')
  const losses = itemsOfKind(p, 'loss')
  const constraints = itemsOfKind(p, 'constraint')
  const ucas = itemsOfKind(p, 'uca')

  for (const h of hazards) {
    if (isLeaf(p, h.id)) {
      if (effectiveLosses(p, h.id).length === 0) add('warning', h, 'hazard-no-loss', `${nm(h)}: not linked to any loss`)
      if (!constraints.some((c) => c.hazards.includes(h.id))) add('warning', h, 'hazard-no-constraint', `${nm(h)}: no system constraint`)
    }
  }
  for (const l of losses)
    if (isLeaf(p, l.id) && !hazards.some((h) => effectiveLosses(p, h.id).includes(l.id)))
      add('info', l, 'loss-no-hazard', `${nm(l)}: no hazard leads to this loss`)

  const nonLeafTargets = (it: Item, ids: Id[]) => {
    for (const id of ids)
      if (p.items[id] && !isLeaf(p, id)) add('warning', it, 'non-leaf-target', `${nm(it)}: linked to ${L[id]}, which has sub-hazards – reassign to a leaf`, [id])
  }
  for (const c of constraints) {
    if (c.hazards.length === 0) add('warning', c, 'constraint-no-hazard', `${nm(c)}: not linked to a hazard`)
    nonLeafTargets(c, c.hazards)
  }

  for (const d of itemsOfKind(p, 'definition')) {
    const names = d.params.map((x) => x.name.trim())
    if (d.params.some((x, i) => !x.name.trim() || names.indexOf(x.name.trim()) !== i || p.items[x.entity]?.kind !== 'entity')) add('warning', d, 'def-params', `${nm(d)}: each parameter needs a distinct name and an entity`)
    const reach = (id: Id, seen: Id[]): boolean => { const b = (p.items[id] as { body?: Expr | null }).body; return !!b && refsOf2(b).some((c) => c === d.id || (!seen.includes(c) && p.items[c]?.kind === 'definition' && reach(c, [...seen, c]))) }
    if (reach(d.id, [d.id])) add('error', d, 'def-cycle', `${nm(d)}: calls itself`)
    else if (d.body) {
      const scope = Object.fromEntries(d.params.filter((x) => x.name.trim() && p.items[x.entity]?.kind === 'entity').map((x) => [x.name.trim(), x.entity]))
      for (const m of check({ p, scope }, d.body)) add(m.level, d, 'def-body', `${nm(d)}: ${m.msg}`)
    }
  }
  for (const o of itemsOfKind(p, 'operation')) for (const d of preDiags(p, o)) add(d.level, o, 'op-pre', `${nm(o)}: precondition: ${d.msg}`)
  for (const o of itemsOfKind(p, 'operation')) for (const d of postDiags(p, o)) add(d.level, o, 'op-post', `${nm(o)}: row ${d.row + 1}: ${d.msg}`)
  for (const o of itemsOfKind(p, 'operation')) {
    for (const d of postDiags(p, o, o.interrupt)) add(d.level, o, 'op-post', `${nm(o)}: interrupted outcome, row ${d.row + 1}: ${d.msg}`)
    if (!o.spontaneous && itemsOfKind(p, 'ca').length && !itemsOfKind(p, 'ca').some((c) => c.operation === o.id)) add('info', o, 'op-unrealized', `${nm(o)}: not spontaneous, but no control action realizes it`)
    if (o.duration.trim() && !parseTime(o.duration)) add('warning', o, 'op-duration', `${nm(o)}: duration "${o.duration}" is not a positive time`)
  }

  // control structure
  for (const ca of itemsOfKind(p, 'ca')) {
    if (!guideApplies(ca, 'stopped-too-soon') && ucas.some((u) => u.ca === ca.id && u.guide === 'stopped-too-soon')) add('warning', ca, 'ca-instantaneous-stsoon', `${L[ca.id]} ${ca.title}: instantaneous control action has "stopped too soon / applied too long" UCAs`)
    if (ca.latency.trim() && !parseTime(ca.latency)) add('warning', ca, 'ca-latency', `${L[ca.id]} ${ca.title}: latency "${ca.latency}" is not a positive time`)
    for (const n of ca.notApplicable)
      if (ucas.some((u) => u.ca === ca.id && u.guide === n.guide)) add('warning', ca, 'ca-na-conflict', `${L[ca.id]} ${ca.title}: guide word "${n.guide}" is marked not applicable but has UCAs`)
    for (const id of ca.affects) {
      const w = p.items[id]
      if (w?.kind === 'variable' && w.layer !== 'domain' && !affectable(p, ca.to).some((x) => x.id === id)) add('warning', ca, 'ca-affects-invalid', `${L[ca.id]} ${ca.title}: affects ${w.title || L[id]}, which is neither a world variable nor internal to the receiving controller`)
    }
    if (!itemsOfKind(p, 'scenario').some((s) => s.scenarioType === 'ca' && s.ca === ca.id))
      add('info', ca, 'ca-no-scenarios', `${L[ca.id]} ${ca.title}: no scenarios for improper execution of the control action`)
  }
  // Formal checks apply only once the project uses variables at all (text-only analyses are not nagged).
  const formal = itemsOfKind(p, 'variable').length > 0
  for (const n of itemsOfKind(p, 'node')) {
    if (formal && n.role === 'controller' && beliefsOf(p, n.id).length === 0 && children(p, n.id, 'node').length === 0)
      add('info', n, 'controller-no-pm', `${nm(n)}: controller has no beliefs (process model)`)
  }
  for (const r of itemsOfKind(p, 'relationship').filter((x) => !x.part)) {
    const names = r.ends.map((e) => endName(p, e))
    if (new Set(names).size < names.length) add('warning', r, 'relationship-ends', `${nm(r)}: two ends are both called “${names.find((n, i) => names.indexOf(n) !== i)}”`)
  }
  for (const r of itemsOfKind(p, 'relationship').filter((x) => !x.part)) if (r.reading.trim() && !readingValid(r)) add('warning', r, 'relationship-reading', `${nm(r)}: the reading does not place every end ({1} … {${r.ends.length}})`)
  for (const v of itemsOfKind(p, 'variable')) {
    const owner = v.parent ? p.items[v.parent] : null
    if (owner && !VARIABLE_OWNER[v.layer].includes(owner.kind)) add('error', v, 'variable-owner', `${nm(v)}: a ${LAYER_SHORT[v.layer].toLowerCase()} variable cannot belong to a ${owner.kind}`)
    if (v.layer === 'belief' && !v.about && !v.definition.trim()) add('info', v, 'belief-no-about', `${nm(v)}: not linked to the world variable it stands for`)
    if (v.layer === 'belief' && v.about && !updatedBy(p, v).length && !v.definition.trim()) add('info', v, 'belief-no-source', `${nm(v)}: no feedback updates this belief`, [v.about])
    if (partsOf(p, v.id).includes(v.id)) add('error', v, 'refinement-cycle', `${nm(v)}: computed from itself`)
    const vals = valuesOf(v)
    if (otherwiseOf(v) && vals && !vals.includes(otherwiseOf(v))) add('warning', v, 'refinement-invalid', `${nm(v)}: "${otherwiseOf(v)}" is not a value`)
    for (const r of rulesOf(v)) {
      const bad = !r.state ? 'a rule has no value' : vals && !vals.includes(r.state) ? `"${r.state}" is not a value` : !vals && v.type !== 'symbolic' && !Number.isFinite(Number(r.state)) ? `"${r.state}" is not a number`
        : varsOf(r.when, p).map((id) => p.items[id]).flatMap((w) => (w?.kind === 'variable' && w.layer !== 'domain' ? [`condition on ${w.layer} ${w.title}`] : [])).find(Boolean)
      if (bad) add('warning', v, 'refinement-invalid', `${nm(v)}: ${bad}`)
    }
    if (v.layer === 'signal' && v.about && (owner?.kind === 'feedback' || owner?.kind === 'information')) {
      const to = p.items[owner.to]
      if (to?.kind === 'node' && to.role === 'controller' && !updates(p, v).length) add('info', v, 'signal-unused', `${nm(v)}: the receiving controller has no belief about it`, [v.about])
    }
  }

  // a defined value must have the variable's type and use only world variables
  for (const v of itemsOfKind(p, 'variable')) {
    const c = computedOf(v)
    if (!c) continue
    for (const d of check({ p }, eq(variable(v.id), c))) add(d.level, v, 'expr-type', `${nm(v)}: defined value: ${d.msg}`)
    for (const id of varsOf(c, p)) { const w = p.items[id]; if (w?.kind === 'variable' && w.layer !== 'domain') add('warning', v, 'refinement-invalid', `${nm(v)}: defined from ${w.layer} variable ${w.title}`) }
  }
  // typed check of every condition: hazard states, UCA contexts, refinement rules
  for (const it of [...itemsOfKind(p, 'hazard'), ...ucas, ...itemsOfKind(p, 'assumption'), ...itemsOfKind(p, 'variable')])
    for (const e of it.kind === 'variable' ? rulesOf(it).map((r) => r.when) : [it.when]) if (e) for (const d of check({ p }, e)) add(d.msg.startsWith('incomplete') ? 'info' : d.level, it, 'expr-type', `${nm(it)}: ${d.msg}`)
  for (const ca of itemsOfKind(p, 'ca')) {
    const names = ca.params.map((x) => x.name.trim())
    if (names.some((n, i) => !n || names.indexOf(n) !== i)) add('warning', ca, 'param-name', `${nm(ca)}: a parameter has no name or the same name as another`)
    const bad = ca.params.find(untyped)
    if (bad) add('warning', ca, 'param-type', `${nm(ca)}: parameter ${bad.name || '(unnamed)'} has no named type`)
  }
  for (const op of itemsOfKind(p, 'operation')) {
    for (const x of allParams(op)) {
      if (!x.via) continue
      const err = viaError(p, op, x)
      if (err) add('warning', op, 'op-via', `${nm(op)}: parameter ${x.name || '(unnamed)'}: ${err}`)
    }
    const bad = op.params.find((x) => x.data && untyped(x.data))
    if (bad) add('warning', op, 'param-type', `${nm(op)}: parameter ${bad.name || '(unnamed)'} has no named type`)
  }
  for (const u of ucas) {
    const ca = p.items[u.ca]
    for (const a of u.args) { const e = ca?.kind === 'ca' ? argError(p, ca, a) : null; if (e) add('warning', u, 'arg-invalid', `${L[u.id]}: ${e}`) }
    for (const id of varsOf(u.when, p)) {
      const v = p.items[id]
      if (v?.kind !== 'variable') continue
      if (v.layer === 'belief' || v.layer === 'signal') add('warning', u, 'context-not-world', `${L[u.id]}: context uses ${v.layer} ${v.title}`, [v.id])
      else if (v.layer === 'domain' && ca?.kind === 'ca' && p.items[ca.from]?.kind === 'node' && !beliefsAbout(p, ca.from, v.id).length && !partsOf(p, v.id).some((w) => beliefsAbout(p, ca.from, w).length))
        add('warning', u, 'context-unrepresented', `${L[u.id]}: ${p.items[ca.from].title} has no belief about ${v.title}`, [v.id])
    }
    const imp = ucaImpossible(p, u)
    if (imp) add('warning', u, 'uca-impossible', `${L[u.id]}: ${imp.title || 'the operation'} is impossible in this context (its precondition contradicts it), so the action cannot be provided there`)
    if (!u.when && !u.context.trim() && u.args.length === 0) add('warning', u, 'uca-no-context', `${L[u.id]}: no context`)
    if (u.hazards.length === 0) add('warning', u, 'uca-no-hazard', `${L[u.id]}: no hazard linked`)
    nonLeafTargets(u, u.hazards)
    if (!u.constraint.trim()) add('info', u, 'uca-no-constraint', `${L[u.id]}: no controller constraint`)
    if (!itemsOfKind(p, 'scenario').some((s) => s.scenarioType === 'uca' && s.uca === u.id)) add('warning', u, 'uca-no-scenario', `${L[u.id]}: no loss scenarios`)
  }
  for (const r of itemsOfKind(p, 'requirement'))
    if (r.sources.length === 0) add('info', r, 'req-no-source', `${nm(r)}: not derived from any constraint or scenario`)
  for (const s of itemsOfKind(p, 'scenario')) {
    if (!scenarioTarget(s)) add('warning', s, 'scenario-no-target', `${L[s.id]}: not linked to a ${s.scenarioType === 'uca' ? 'UCA' : 'control action'}`)
    if (s.scenarioType === 'ca') {
      if (s.hazards.length === 0) add('warning', s, 'scenario-no-hazard', `${L[s.id]}: no hazard linked`)
      nonLeafTargets(s, s.hazards)
    }
    if (s.trace.steps.length) {
      const c = s.trace.steps.map((_, i) => ruleConflicts(p, s.trace, i)).find((x) => x.length)?.[0]
      if (c) add('warning', s, 'trace-rule-conflict', `${L[s.id]}: ${p.items[c[0]]?.title || L[c[0]]} is set to ${c[1]}, but its rules or definition give ${c[2]}`, [c[0]])
      const pi = postIssues(p, s.trace)[0]
      if (pi) add('warning', s, pi.pre ? 'trace-pre' : 'trace-post', `${L[s.id]}: step ${pi.step + 1}: ${pi.msg}`, [pi.op])
      const conds = [ucaItem(p, s)?.when ?? null, ...s.trace.steps.flatMap((st) => st.events.map((e) => operationOf(p, e.on)?.pre ?? null))]
      const eu = emptyUniverses(p, s.trace, conds)[0]
      if (eu) add('info', s, 'trace-no-instances', `${L[s.id]}: a condition says "no" or "all" over ${p.items[eu]?.title || 'an entity'}, but the trace names no instance of it, so it stays undecided`, [eu])
      const li0 = laneInstanceIssues(p, s.trace)[0]
      if (li0) add('warning', s, 'trace-instance', `${L[s.id]}: ${li0.why === 'bad' ? `${p.items[(varOf(li0.lane.key)?.id ?? '') as Id]?.title || 'a variable'} names ${li0.name}, but it has no such instance end` : `${li0.name} (a row of ${p.items[(varOf(li0.lane.key)?.id ?? '') as Id]?.title || 'a variable'}) is ${li0.why === 'other' ? 'declared as an instance of another entity, not' : 'not declared as an instance of'} ${p.items[li0.entity]?.title || 'its entity'}`}`, [(varOf(li0.lane.key)?.id ?? '') as Id])
      const un = unexplained(p, s.trace)[0]
      if (un) add('info', s, 'trace-unexplained', `${L[s.id]}: step ${un.step + 1}: ${p.items[(varOf(un.lane)?.id ?? '') as Id]?.title || 'a variable'} changes, but no operation that occurs explains it`, [(varOf(un.lane)?.id ?? '') as Id])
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
  return out
}
