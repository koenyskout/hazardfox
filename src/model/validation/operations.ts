import { allParams, viaError } from '../operation/operations'
import { postDiags } from '../operation/postcondition'
import { preDiags } from '../operation/precondition'
import { itemsOfKind } from '../project/tree'
import { parseTime } from '../expr/time'
import { unnamedType } from '../types/typeSpec'
import { defineCheck, defineRules } from './rules'

const rules = defineRules({
  'op-pre': { title: 'Operation precondition does not type-check', why: 'A precondition is a true / false condition over the state before the operation and its parameters. It says when the operation is possible, not when it is safe.', fix: 'Fix the condition, or remove it.' },
  'op-post': { title: 'Operation postcondition does not type-check', why: 'Each row sets one variable (`x\' = value`); a new value can be read only after the row that sets it, and a variable is set once.', fix: 'Fix the row, or reorder the rows so each new value is assigned before it is used.' },
  'op-unrealized': { title: 'No control action performs this operation', why: 'An operation that is not spontaneous happens only as the effect of a control action realizing it, so as modelled nothing can ever cause it.', fix: 'Set the operation on the control action that carries it out, or mark the operation spontaneous (an event in the environment, or a fault).' },
  'op-duration': { title: 'Operation duration is not a time', why: 'A duration is a positive number with a time unit; it decides when the postcondition applies in a trace with step times.', fix: 'Write the duration as a number and a unit, or clear it for an instantaneous operation.' },
  'op-via': { title: 'Parameter found through a relationship is not well defined', why: 'A parameter not named in a trace event is found by following a relationship from another parameter. This needs a relationship between the two entities that leads to a single instance.', fix: 'Pick a relationship that connects the parameter\'s entity with the other parameter\'s, with a single instance at the found end, or name the parameter in the event.' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

defineCheck(({ p, add, nm }) => {
  for (const o of itemsOfKind(p, 'operation')) for (const d of preDiags(p, o)) add(d.level, o, 'op-pre', `${nm(o)}: precondition: ${d.msg}`)
  for (const o of itemsOfKind(p, 'operation')) for (const d of postDiags(p, o)) add(d.level, o, 'op-post', `${nm(o)}: row ${d.row + 1}: ${d.msg}`)
  for (const o of itemsOfKind(p, 'operation')) {
    for (const d of postDiags(p, o, o.interrupt)) add(d.level, o, 'op-post', `${nm(o)}: interrupted outcome, row ${d.row + 1}: ${d.msg}`)
    if (!o.spontaneous && itemsOfKind(p, 'ca').length && !itemsOfKind(p, 'ca').some((c) => c.operation === o.id)) add('info', o, 'op-unrealized', `${nm(o)}: not spontaneous, but no control action realizes it`)
    if (o.duration.trim() && !parseTime(o.duration)) add('warning', o, 'op-duration', `${nm(o)}: duration "${o.duration}" is not a positive time`)
  }
  for (const op of itemsOfKind(p, 'operation')) {
    for (const x of allParams(op)) {
      if (!x.via) continue
      const err = viaError(p, op, x)
      if (err) add('warning', op, 'op-via', `${nm(op)}: parameter ${x.name || '(unnamed)'}: ${err}`)
    }
    const bad = op.params.find((x) => x.data && unnamedType(x.data))
    if (bad) add('warning', op, 'param-type', `${nm(op)}: parameter ${bad.name || '(unnamed)'} has no named type`)
  }
})
