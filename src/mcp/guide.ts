/** Method guidance for agents, condensed from the STPA Handbook and the conventions of the tool. */
export const GUIDE = `# Performing an STPA / STPA-Sec analysis with HazardFox

The analysis is stored in one project file; every write tool saves immediately. Items are addressed by derived labels
(L-1, H-1.2, SC-3, E-1, V-2, CS-1, CA-1, FB-1, UCA-4, LS-4.1, LS-CA-1.1, R-1, A-1) that follow position and may change after
inserts/moves/deletes: always use labels from the latest result, or "$alias" inside one create_items call.
Aliases only live inside one create_items call; across calls refer to items by label, id or exact unique title (create_items returns the new labels and ids).
UCA labels are numbered globally in control-action order (then creation order within a control action), so create the UCAs of one control action together; inserting shifts later labels.
Free text may mention items as @[H-1]. Create items as status "draft"; leave approval to humans.

Workflow: project_summary -> update_project_meta (system description!) -> steps 1-4 below -> validate -> export_report.
Formalism is optional: everything can be done in plain text (titles, descriptions, free-text UCA context). Add variables, conditions, beliefs/signals and traces only when the user wants that precision, or when they are already in use in the project; never force them.
Ask the user for missing system knowledge instead of inventing it; mark assumptions with kind "assumption". Optionally give one role "invariant" (a domain law, formal when-condition) or "initial" (initial state): only laws the world guarantees, never goals or safety conditions (same for operation preconditions); the solver then assumes them.

## Step 1 - Purpose of the analysis
- loss: something of value to stakeholders that is lost ("Loss of life or injury to people", "Loss of sensitive information").
  Not a component, failure or cause.
- hazard: a system-level STATE that, with worst-case environment, leads to a loss ("Aircraft violate minimum separation").
  Not a cause or component failure; no consequence ("leading to ..."); no vague words (unsafe, unintended). Link with lossLinks.
  Optional when: logical definition over world variables, as a condition string (same language as UCA contexts). Optional variables: world (domain) variables describing the system/environment state that makes it hazardous (e.g. flow).
  Nest sub-hazards with parent; they inherit the losses. Set security=true for STPA-Sec hazards (adversary-related).
- constraint: invert a hazard: "<System> must <condition>". One+ hazards in hazards; link LEAF hazards only; no design solutions.

## Step 2 - Control structure
- domain model (optional but needed for context-aware UCAs): entity (its attributes are its world variables; nested entities may set relation = specialisation (is-a: inherits attributes and operations, and many) or part (part-of); default specialisation), operation (params [{name, entity}] typed by entity/relationship, or a value parameter [{name, entity: '', data: {type, states, min, max, unit, rangeType, enumType}}]; pre (null or a condition string like when: when the operation is possible at all, old values only; not when it is safe); post [rows as strings, TLA+ style: \"@[V-1]' = closed\" assigns the new value (x = old, x' = new; later rows read earlier new values; if c then a else b; UNCHANGED x; constraints like x' <= 10); parameters are instance names or $value; unassigned variables of the parameters' instances stay unchanged]; a control action realizes one via its operation field, and a trace applies the post rows when it occurs, to the instances named in the event args; spontaneous = it may occur without a command (environment events, faults), otherwise only a control action causes it; the control action's actuation is ideal (sending it is the operation) or explicit (only the command: the operation is a separate event the actuator should cause within its latency)), definition (a named condition, label DEF-n: params [{name, entity}] and body, a true/false condition over the instance names and world variables; call it from any condition as \"@[DEF-1](o)\" with instance names in scope; it is inlined wherever conditions are evaluated or solved, so use it to avoid repeating a condition), relationship (ends: at least two {entity, role?, card}; a time-varying predicate R(end1, end2, …): creating one also creates its untitled boolean world variable, usable in UCA contexts and traces), variable
  (type enum with states[] (ordered: true makes the list order the ranking, e.g. s < m < l, so conditions may use < ≤ > ≥), boolean, range with min/max/unit, or symbolic = opaque values compared with = ≠ and also < ≤ > ≥ (ordered); further properties unique, monotonic, sequential are checked on scenario traces; time: values are points in time (600, 10:05, 2026-12-10T10:05) and b − a is a duration in seconds, the predefined Timestamp type has it), period (start..end of a timestamp type) or set (of the states of an enumType; value {a, b}, {} empty; contains(s, x), size(s), including(s, x), excluding(s, x)). Keep the layers apart (layer field):
  domain = actual world state (parent = entity); signal = what a feedback or an information arrow carries (parent = feedback or information, about = the world variable it observes);
  belief = the controller's process model (parent = controller node, about = the world variable it stands for); internal = controller mode/timer (parent = node).
  definition (rich text) states the meaning: the abstraction for derived world variables (moving := |speed| > 0), the interface semantics of a signal, the
  world predicate a belief designates. A belief is updated by signals about the same world variable (or one of its parts) on feedback or information into its controller.
  Hierarchical (refined) world variables: rules [{state, when: "condition string over lower-level world variables"}] tried in order, otherwise = the value when none holds
  (Emergency = evacuation required when Fire = true; … otherwise no emergency). Traces compute such variables (and controller beliefs about them) from their parts;
  A UCA refined by substituting such rules into its context links its higher-level UCA in refines.
- node: controller | process | external (sensors and actuators are NOT nodes); nest with parent (subsystems). entities optionally links the domain entities it represents (a process may comprise several).
- ca (control action): from controller node to node; named as a verb phrase ("Set rate"); optional "actuator" names the actuator that
  carries it out; affects lists the variables it changes (world variables, or internal/belief variables of the receiving controller). information: other information passed between two nodes (usually controllers, at the same or different levels) (kind "information", from/to nodes; Handbook Fig. 2.13; drawn sideways at the box sides, not part of the vertical hierarchy). feedback: from node to node; its signals are variables with parent = the feedback; optional "sensor" names the sensor producing it.

## Step 3 - Unsafe control actions
For every control action consider all four guide words: not-provided, provided, too-early-late, stopped-too-soon (see uca_coverage). stopped-too-soon / applied-too-long only applies to continuous control actions (those with a duration); for instantaneous/discrete ones (e.g. separate Start and Stop commands, a toggle) set duration "instantaneous" and it is skipped automatically; not every combination needs a UCA: mark one that makes no sense with the control action field notApplicable ([{guide, reason}]).
A UCA = controller + guide + control action + CONTEXT that makes it unsafe + hazards. Express the context as a condition string in the field "when" over domain (world) or controller-internal variables, and/or free text in "context"; every world variable in a context needs a belief in the controller (otherwise it cannot tell the contexts apart). Language (items are written as @[V-3], variables with @name for instances; shown here without the @[ ] for brevity): V-3 = open, V-4 ≠ stopped, V-5 < 5, V-5 between 1 and 5, V-3 in {open, closed}, a boolean variable alone (V-6), combined with and / or / not and parentheses; a state must be a state of an enum variable, true/false for boolean, a number (with a unit when the variable has one) for range; conditions are type-checked and ill-typed ones rejected. A many-instance entity needs named instances: some t1 in E-2: V-5@t1 = stopped (quantifiers some / all / no, variable@name for the instance; for relationship predicates one name per end, V-7@t1|c1). Something not modelled as a variable can be in words: text(\"the doors are stuck\") (in traces a true/false lane \"text:<text>\"). Durations: heldFor(<condition>) ≥ 5 s (held continuously for at least that long), since(<ca or feedback ref>) < 200 ms (time since the event occurred); traces need numeric step times (\"0\", \"2.5 s\") for these to be checked. Arithmetic over range variables: V-4 + 2 < V-8 (+ − × ÷ min max abs prev); count(t in E-2: V-5@t = stopped) is the number of instances satisfying a condition (compare it: count(…) ≥ 2). Conditions and context are combined in the generated sentence. One control action and one type per UCA. A control action may carry typed parameters (params: [{name, type, ...}], e.g. a dose; range, enum and symbolic ones must reference a named type of the project via rangeType / enumType / symbolicType, otherwise validation warns); a UCA can constrain them with argsWhen, a condition string over the parameters only (\"$dose > 5\"; and / or / not allowed; plain numbers in the parameter's own unit), which reads as \"... Set dose (dose is greater than 5 mg) ...\" in the statement.
The context is a real world state, not the controller's belief ("when it incorrectly believes ..." is a cause -> scenario).
Link leaf hazards in hazards; write the controller constraint in "constraint" ("Controller must not ..."). The UCA sentence is generated.
A guide word that cannot be unsafe needs no UCA; set notApplicable on the control action via update_items ([{guide, reason}]) or note why in an assumption. UCAs are listed by list_items with the generated sentence as title; every UCA needs its own constraint text.

## Step 4 - Loss scenarios (causes)
- scenarioType "uca": why the UCA occurs (cause: controller-failure | control-algorithm | process-model | feedback | other-controller).
  Hazards come from the UCA.
- scenarioType "ca": why a control action is not executed properly (cause: actuator | controlled-process | delivery | receiver |
  environment); needs ca and own hazards.
- trace (optional): a finite run that exhibits the scenario: lanes (variables shown), steps with values set at that step (carried forward) and events
  on control actions / feedback / information. The UCA context must hold at the step where the action is (not) sent. Event "what": occurs (sent), absent, lost, interrupted (an operation under way), stopped (ends a continuous control action that an earlier "occurs" started: it is applied from the step it occurs until it is stopped; a "stopped too soon / applied too long" UCA is shown where it is stopped or still applied). Diagnosis: signal ≠ world → feedback;
  signal = world but belief ≠ signal → process-model; belief = world and still unsafe → control-algorithm.
- Write a scenario as a story (factors combined), not a list of single faults. Optional element = control structure node of the cause.
- STPA-Sec: adversarial=true, stride (Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of
  privilege) and threat describing the attacker action. severity/likelihood integers 0-5 (0 = unrated).
- requirement (type requirement|mitigation): verifiable, one thing, derived from constraints / UCAs / scenarios via sources.

## Conventions
- UCAs and constraints link only leaf hazards; scenarios of type uca inherit hazards.
- Deleting a control action deletes its UCAs and scenarios; use delete_items dry_run first.
- Prefer batch calls (create_items with aliases). After writing, read the returned issues and fix warnings.
`
