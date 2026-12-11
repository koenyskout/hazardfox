import { affectable, beliefsOf } from '../stpa/processModel'
import { children, itemsOfKind } from '../project/tree'
import { guideApplies } from '../uca/ucaText'
import { parseTime } from '../expr/time'
import { unnamedType } from '../types/typeSpec'
import { allParams, operationOfCa } from '../operation/operations'
import { defineCheck, defineRules } from './rules'
import { check } from '../lang/typing'
import { varsOf } from '../lang/literals'

const rules = defineRules({
  'ca-algorithm': { title: 'Control algorithm reads what the controller cannot know', why: 'A control algorithm decides from the controller\'s beliefs and internal state. A world variable in it pretends the controller knows the truth, which hides exactly the scenarios where its beliefs are wrong.', fix: 'Use the controller\'s belief about the world variable (add one if missing), or fix the condition.' },
  'ca-instantaneous-stsoon': { title: 'Instantaneous control action with "stopped too soon / applied too long" UCA', why: 'This guide word only applies to continuous control actions; an instantaneous one cannot be stopped or applied for too long.', fix: 'Delete the UCA, or change the duration of the control action to continuous if that is wrong.' },
  'ca-na-conflict': { title: 'Guide word marked not applicable but has UCAs', why: 'The control action says a guide word cannot apply, yet UCAs exist for it. One of the two is wrong.', fix: 'Remove the "not applicable" mark, or delete the UCAs.' },
  'ca-no-scenarios': { title: 'No scenarios for improper execution of the control action', why: 'Besides why a UCA happens, STPA asks why a control action is not executed properly (actuator, delay, controlled process).', fix: 'Add scenarios of type "control action not executed properly" for this control action, or declare in its Details that none are needed.' },
  'ca-affects-invalid': { title: 'Control action affects an unrelated variable', why: 'A control action changes world variables, or the internal state and beliefs of the controller it is sent to; other variables are not under its control.', fix: 'Remove the variable, or point the action at the node that owns it.' },
  'ca-latency': { title: 'Control action latency is not a time', why: 'A latency is a positive number with a time unit: the longest time from command to effect.', fix: 'Write the latency as a number and a unit, or clear it.' },
  'controller-no-pm': { title: 'Controller without process model', why: 'A controller decides on what it believes about the process (its process model). UCA contexts and scenarios about flawed beliefs need these beliefs.', fix: 'Add beliefs to the controller: in the Variable map, use "+ belief" next to the world variables it must know about.' },
  'param-name': { title: 'Parameter without a unique name', why: 'UCAs refer to a control action parameter by its name.', fix: 'Give each parameter of the control action its own name.' },
  'param-clash': { title: 'Parameter and operation parameter share a name but not a type', why: 'In a trace, one argument value is given per name: it feeds the operation\'s postcondition and the UCA conditions on the control action\'s parameter alike, so the two must mean the same kind of value.', fix: 'Give the operation parameter the same type as the control action parameter, or rename one of them.' },
  'param-type': { title: 'Parameter without a named type', why: 'Range, enumeration and symbolic parameters take their bounds, states or properties from a named type of the project, so they are defined once and reused.', fix: 'Pick a named type for the parameter, or create one from the type picker (Boolean parameters need none).' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

defineCheck(({ p, L, add, nm }) => {
  for (const ca of itemsOfKind(p, 'ca')) {
    if (!ca.algorithm) continue
    for (const d of check({ p }, ca.algorithm)) add(d.level, ca, 'expr-type', `${nm(ca)}: control algorithm: ${d.msg}`)
    const own = new Set(affectable(p, ca.from).map((v) => v.id))
    const foreign = varsOf(ca.algorithm, p).filter((v) => !own.has(v))
    if (foreign.length) add('warning', ca, 'ca-algorithm', `${nm(ca)}: the control algorithm reads ${foreign.map((v) => L[v] ?? v).join(', ')}, which is not a belief or internal variable of the controller`, foreign)
  }
  const ucas = itemsOfKind(p, 'uca')
  for (const ca of itemsOfKind(p, 'ca')) {
    if (!guideApplies(ca, 'stopped-too-soon') && ucas.some((u) => u.ca === ca.id && u.guide === 'stopped-too-soon')) add('warning', ca, 'ca-instantaneous-stsoon', `${L[ca.id]} ${ca.title}: instantaneous control action has "stopped too soon / applied too long" UCAs`)
    if (ca.latency.trim() && !parseTime(ca.latency)) add('warning', ca, 'ca-latency', `${L[ca.id]} ${ca.title}: latency "${ca.latency}" is not a positive time`)
    for (const n of ca.notApplicable)
      if (ucas.some((u) => u.ca === ca.id && u.guide === n.guide)) add('warning', ca, 'ca-na-conflict', `${L[ca.id]} ${ca.title}: guide word "${n.guide}" is marked not applicable but has UCAs`)
    for (const id of ca.affects) {
      const w = p.items[id]
      if (w?.kind === 'variable' && w.layer !== 'domain' && !affectable(p, ca.to).some((x) => x.id === id)) add('warning', ca, 'ca-affects-invalid', `${L[ca.id]} ${ca.title}: affects ${w.title || L[id]}, which is neither a world variable nor internal to the receiving controller`)
    }
    if (!ca.noScenarios && !itemsOfKind(p, 'scenario').some((s) => s.scenarioType === 'ca' && s.ca === ca.id))
      add('info', ca, 'ca-no-scenarios', `${L[ca.id]} ${ca.title}: no scenarios for improper execution of the control action`)
  }
  // Formal checks apply only once the project uses variables at all (text-only analyses are not nagged).
  const formal = itemsOfKind(p, 'variable').length > 0
  for (const n of itemsOfKind(p, 'node')) {
    if (formal && n.role === 'controller' && beliefsOf(p, n.id).length === 0 && children(p, n.id, 'node').length === 0)
      add('info', n, 'controller-no-pm', `${nm(n)}: controller has no beliefs (process model)`)
  }
  for (const ca of itemsOfKind(p, 'ca')) {
    const names = ca.params.map((x) => x.name.trim())
    if (names.some((n, i) => !n || names.indexOf(n) !== i)) add('warning', ca, 'param-name', `${nm(ca)}: a parameter has no name or the same name as another`)
    const op = ca.operation ? operationOfCa(p, ca.id) : null
    const clash = op && ca.params.find((x) => allParams(op).some((q) => q.name === x.name && (!q.data || q.data.type !== x.type)))
    if (clash) add('warning', ca, 'param-clash', `${nm(ca)}: parameter ${clash.name} has another type in the operation ${op!.title || ''}`)
    const bad = ca.params.find(unnamedType)
    if (bad) add('warning', ca, 'param-type', `${nm(ca)}: parameter ${bad.name || '(unnamed)'} has no named type`)
  }
})
