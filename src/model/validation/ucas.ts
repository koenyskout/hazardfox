import { argError } from '../stpa/actionParams'
import { beliefsAbout } from '../stpa/processModel'
import { partsOf } from '../domain/refinement'
import { ucaImpossible } from '../uca/ucaImpossible'
import { itemsOfKind } from '../project/tree'
import { varsOf } from '../lang/literals'
import { defineCheck, defineRules } from './rules'

const rules = defineRules({
  'arg-invalid': { title: 'Condition on a parameter is invalid', why: 'The condition on parameters of a UCA mentions something that is not a parameter of its control action, or compares a parameter with a value that does not fit its type.', fix: 'Use only the control action’s parameters and values of their types (or remove the condition).' },
  'uca-args-not-provided': { title: 'Parameter condition on an action that is not provided', why: 'A UCA about not providing the action has no event whose parameters could be checked.', fix: 'Remove the condition on parameters, or turn the UCA into one about providing the action.' },
  'context-not-world': { title: 'UCA context uses a belief or signal', why: 'The context of a UCA states what is actually true in the world (or the controller\'s own mode). What the controller believes or observes is a cause and belongs in a loss scenario.', fix: 'Use the world variable this belief / signal is about, and explain the wrong belief in a scenario.' },
  'context-unrepresented': { title: 'Controller cannot know the UCA context', why: 'The controller can only tell apart situations it has beliefs about, so every world variable in a UCA context needs a belief.', fix: 'Add a belief about this variable to the controller and a feedback that reports it.' },
  'uca-impossible': { title: 'UCA context contradicts the operation\'s precondition', why: 'The UCA says the action is provided in a context, but the operation it carries out is not possible there according to its precondition. Either the UCA cannot happen as written, or the precondition is stricter than the real system.', fix: 'Check the context and the precondition: weaken the precondition if the action can in fact be provided there, or reconsider the UCA.' },
  'uca-no-hazard': { title: 'UCA not linked to a hazard', why: 'An unsafe control action is only unsafe because it can lead to a hazard. The link is the definition of "unsafe".', fix: 'Link the UCA to the hazard(s) it can cause. If there is none, the context is probably not unsafe.' },
  'uca-no-constraint': { title: 'UCA without controller constraint', why: 'Each UCA yields a controller constraint, the inverse of the UCA, from which requirements are derived.', fix: 'State what the controller must (not) do in that context.' },
  'uca-no-context': { title: 'UCA without context', why: 'A control action is unsafe only in a context (a state of the system or its environment). Without it the UCA says nothing about when the action is hazardous, and cannot be told apart from the other UCAs of the same control action.', fix: 'State the context: a condition on the variables the controller knows about, or at least a sentence in the context field.' },
  'uca-no-scenario': { title: 'UCA without loss scenarios', why: 'Loss scenarios explain how each UCA could occur; they are where mitigations come from.', fix: 'Add scenarios explaining why the controller could provide or withhold the action in this context.' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

defineCheck(({ p, L, add, nonLeaf }) => {
  const ucas = itemsOfKind(p, 'uca')
  for (const u of ucas) {
    const ca = p.items[u.ca]
    if (u.argsWhen && u.guide === 'not-provided') add('info', u, 'uca-args-not-provided', `${L[u.id]}: a condition on parameters of an action that is not provided`)
    const argErr = argError(p, u)
    if (argErr) add('warning', u, 'arg-invalid', `${L[u.id]}: ${argErr}`)
    for (const id of varsOf(u.when, p)) {
      const v = p.items[id]
      if (v?.kind !== 'variable') continue
      if (v.layer === 'belief' || v.layer === 'signal') add('warning', u, 'context-not-world', `${L[u.id]}: context uses ${v.layer} ${v.title}`, [v.id])
      else if (v.layer === 'domain' && ca?.kind === 'ca' && p.items[ca.from]?.kind === 'node' && !beliefsAbout(p, ca.from, v.id).length && !partsOf(p, v.id).some((w) => beliefsAbout(p, ca.from, w).length))
        add('warning', u, 'context-unrepresented', `${L[u.id]}: ${p.items[ca.from].title} has no belief about ${v.title}`, [v.id])
    }
    const imp = ucaImpossible(p, u)
    if (imp) add('warning', u, 'uca-impossible', `${L[u.id]}: ${imp.title || 'the operation'} is impossible in this context (its precondition contradicts it), so the action cannot be provided there`)
    if (!u.when && !u.context.trim() && !u.argsWhen) add('warning', u, 'uca-no-context', `${L[u.id]}: no context`)
    if (u.hazards.length === 0) add('warning', u, 'uca-no-hazard', `${L[u.id]}: no hazard linked`)
    nonLeaf(u, u.hazards)
    if (!u.constraint.trim()) add('info', u, 'uca-no-constraint', `${L[u.id]}: no controller constraint`)
    if (!itemsOfKind(p, 'scenario').some((s) => s.scenarioType === 'uca' && s.uca === u.id)) add('warning', u, 'uca-no-scenario', `${L[u.id]}: no loss scenarios`)
  }
})
