import { allParams, viaError, realizers } from '../operation/operations'
import { changesOf, mentions } from '../operation/effects'
import { usesNames } from '../expr/walk'
import { createdEntity, isA, manyEntity, predicateOf } from '../domain/relations'
import { LIFETIME_TEXT } from '../domain/relationship'
import { existence, lifeOps, postDiags } from '../operation/postcondition'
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
  'rel-never-ended': { title: 'Nothing ends this relationship', why: 'A relationship that can start and end needs an operation for each. If nothing ends it, every situation that depends on it being absent is unreachable, and the ways it can break (reset, timeout, hand-over, withdrawal) are not analysed.', fix: 'Add an operation whose postcondition sets the relationship to false a change nobody commands is a spontaneous operation. Or set the relationship to "once it holds, it keeps holding" if it is a record.' },
  'rel-never-made': { title: 'Nothing makes this relationship', why: 'No operation makes the relationship true and the initial condition does not mention it, so as modelled it never holds and every condition that needs it is dead.', fix: 'Add an operation that sets it to true (or add it to the initial condition). A change nobody commands (something in the environment, a person, a failure) is a spontaneous operation. Or set it to "never changes" if it is part of the fixed structure.' },
  'rel-lifetime-undecided': { title: 'Relationship is used but never changes, and nobody said so', why: 'Conditions rely on this relationship, but no operation makes or ends it. Either it is fixed structure, or the ways it comes and goes (hand-over, reset, withdrawal, expiry) are missing from the model and so cannot be analysed.', fix: 'Set it to "never changes" if it is fixed, or add the operations that make and end it and set it to "can start and end".' },
  'rel-lifetime': { title: 'Operation contradicts the relationship\'s lifetime', why: 'The relationship is said to keep holding once made, or never to change, but an operation changes it.', fix: 'Change the relationship to "can start and end", or correct the operation.' },
  'op-new': { title: 'A new or deleted instance of an entity whose instances are not created', why: 'A new parameter creates an instance and a delete row removes one. This is only possible for an entity whose instances are created and deleted by operations.', fix: 'Set the entity\'s instances to “are created and deleted”, or make the parameter an ordinary instance parameter and remove the delete row.' },
  'entity-never-created': { title: 'Nothing creates instances of this entity', why: 'The entity\'s instances are created and deleted by operations, but no operation has a new parameter of it. So no instance is ever created: in a trace each one exists from the start, and the search for a way to a hazard never creates one.', fix: 'Add an operation with a new parameter of this entity (spontaneous if nothing commands it), or set the entity\'s instances to always exist.' },

  'op-param-redundant': { title: 'Parameter names the only instance of an entity', why: 'The entity has a single instance, so there is nothing to choose between and the parameter says nothing. Nothing in the precondition or postcondition mentions it either. It only suggests that several instances exist.', fix: 'Remove the parameter. Keep a parameter for an entity with several instances (or one created by the operation), where it says which instance the operation is about.' },
  'op-via': { title: 'Parameter found through a relationship is not well defined', why: 'A parameter not named in a trace event is found by following a relationship from another parameter. This needs a relationship between the two entities that leads to a single instance.', fix: 'Pick a relationship that connects the parameter\'s entity with the other parameter\'s, with a single instance at the found end, or name the parameter in the event.' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

defineCheck(({ p, add, nm }) => {
  for (const o of itemsOfKind(p, 'operation')) for (const d of preDiags(p, o)) add(d.level, o, 'op-pre', `${nm(o)}: precondition: ${d.msg}`)
  for (const o of itemsOfKind(p, 'operation')) for (const d of postDiags(p, o)) add(d.level, o, 'op-post', `${nm(o)}: row ${d.row + 1}: ${d.msg}`)
  for (const o of itemsOfKind(p, 'operation')) {
    for (const d of postDiags(p, o, o.interrupt)) add(d.level, o, 'op-post', `${nm(o)}: interrupted outcome, row ${d.row + 1}: ${d.msg}`)
    if (!o.spontaneous && itemsOfKind(p, 'ca').length && !realizers(p, o.id).length) add('info', o, 'op-unrealized', `${nm(o)}: not spontaneous, but no control action, feedback or information realizes it`)
    if (o.duration.trim() && !parseTime(o.duration)) add('warning', o, 'op-duration', `${nm(o)}: duration "${o.duration}" is not a positive time`)
  }
  for (const op of itemsOfKind(p, 'operation')) {
    for (const x of allParams(op)) {
      if (!x.via) continue
      const err = viaError(p, op, x)
      if (err) add('warning', op, 'op-via', `${nm(op)}: parameter ${x.name || '(unnamed)'}: ${err}`)
    }
    for (const x of op.params) if (x.new && (p.items[x.entity]?.kind !== 'entity' || !createdEntity(p, x.entity))) add('warning', op, 'op-new', `${nm(op)}: parameter ${x.name || '(unnamed)'} is new, but ${p.items[x.entity]?.title || 'its entity'} is not an entity whose instances are created`)
    for (const row of op.post) {
      const ex = existence(row), x = ex && op.params.find((q) => q.name === ex.name)
      if (x && !ex.exists && !createdEntity(p, x.entity)) add('warning', op, 'op-new', `${nm(op)}: deletes ${x.name}, but the instances of ${p.items[x.entity]?.title || 'its entity'} are not created and deleted`)
    }
    if (op.pre || op.post.length) for (const x of op.params) {
      if (!x.name || x.data || x.new || x.via || p.items[x.entity]?.kind !== 'entity' || manyEntity(p, x.entity)) continue
      const names = [x.name]
      if ([op.pre, ...op.post, ...op.interrupt].some((e) => e && usesNames(e, names)) || allParams(op).some((q) => q.via?.from === x.name)) continue
      add('info', op, 'op-param-redundant', `${nm(op)}: parameter ${x.name} is the only ${p.items[x.entity]?.title || 'instance'} and nothing mentions it`, undefined, { param: x.name })
    }
    const bad = op.params.find((x) => x.data && unnamedType(x.data))
    if (bad) add('warning', op, 'param-type', `${nm(op)}: parameter ${bad.name || '(unnamed)'} has no named type`)
  }
})

defineCheck(({ p, add, nm }) => {
  // only where operations have postconditions at all: a project that describes its operations in words is not asked what makes or ends a relationship
  if (!itemsOfKind(p, 'operation').some((o) => o.post.length)) return
  const changes = changesOf(p)
  const inits = itemsOfKind(p, 'assumption').filter((a) => a.role === 'initial')
  /** Conditions that rely on the state of the world: hazards, UCA contexts, preconditions, named conditions and domain laws. */
  const used = [...itemsOfKind(p, 'hazard').map((x) => x.when), ...itemsOfKind(p, 'uca').map((x) => x.when), ...itemsOfKind(p, 'operation').map((x) => x.pre), ...itemsOfKind(p, 'definition').map((x) => x.body), ...itemsOfKind(p, 'assumption').filter((a) => a.role === 'law').map((x) => x.when)]
  for (const r of itemsOfKind(p, 'relationship').filter((x) => !x.part)) {
    const v = predicateOf(p, r.id)
    if (!v) continue
    const cs = changes.get(v.id) ?? []
    const makes = cs.filter((c) => c.effects.has('make')), breaks = cs.filter((c) => c.effects.has('break'))
    const unsure = cs.some((c) => c.effects.has('either'))
    const started = inits.some((a) => mentions(a.when, v.id))
    const canMake = makes.length > 0 || unsure || started
    // deleting an instance at one of its ends ends the relationship for it
    const deletes = itemsOfKind(p, 'operation').filter((o) => o.post.some((row) => { const ex = existence(row), x = ex && !ex.exists && o.params.find((q) => q.name === ex.name); return !!x && r.ends.some((e) => isA(p, x.entity, e.entity) || isA(p, e.entity, x.entity)) }))
    // undecided: judged as "can start and end" once an operation touches it, silent otherwise (a text-only or structural relationship is never nagged)
    const life = r.lifetime === 'undecided' ? (cs.length ? 'comes-and-goes' : 'fixed') : r.lifetime
    const ops = (xs: typeof cs) => xs.map((c) => c.op.id)
    if (r.lifetime === 'undecided' && !cs.length && used.some((e) => mentions(e, v.id))) { add('info', r, 'rel-lifetime-undecided', `${nm(r)}: conditions use it, but no operation changes it; does it never change?`); continue }
    if (life === 'comes-and-goes') {
      if (canMake && !breaks.length && !unsure && !deletes.length) add('info', r, 'rel-never-ended', `${nm(r)}: made by ${makes.map((c) => nm(c.op)).join(', ') || 'the initial condition'}, but no operation ends it`, ops(makes))
      else if (!canMake && breaks.length) add('info', r, 'rel-never-made', `${nm(r)}: ended by ${breaks.map((c) => nm(c.op)).join(', ')}, but nothing makes it`, ops(breaks))
      else if (!canMake && !breaks.length && r.lifetime !== 'undecided') add('info', r, 'rel-never-made', `${nm(r)}: marked “${LIFETIME_TEXT[life]}”, but no operation makes or ends it`)
    } else if (life === 'stays-once-made') {
      if (!canMake) add('info', r, 'rel-never-made', `${nm(r)}: nothing makes it`)
      if (breaks.length) add('warning', r, 'rel-lifetime', `${nm(r)}: ${LIFETIME_TEXT[life]}, but ${breaks.map((c) => nm(c.op)).join(', ')} ends it`, ops(breaks))
    } else if (makes.length || breaks.length) add('warning', r, 'rel-lifetime', `${nm(r)}: ${LIFETIME_TEXT[life]}, but ${[...makes, ...breaks].map((c) => nm(c.op)).filter((x, i, a) => a.indexOf(x) === i).join(', ')} changes it`, ops([...makes, ...breaks]))
  }
})

defineCheck(({ p, add, nm }) => {
  if (!itemsOfKind(p, 'operation').some((o) => o.post.length)) return
  for (const e of itemsOfKind(p, 'entity').filter((x) => x.lifecycle === 'created')) {
    const { creates, deletes } = lifeOps(p, e.id)
    if (!creates.length) add('info', e, 'entity-never-created', `${nm(e)}: its instances are created, but no operation creates one${deletes.length ? ` (${deletes.map((o) => nm(p.items[o]!)).join(', ')} deletes them)` : ''}`, deletes)
  }
})
