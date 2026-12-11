import { LAYER_SHORT, otherwiseOf, rulesOf, VARIABLE_OWNER } from '../domain/variable'
import { endName } from '../domain/names'
import { readingValid } from '../domain/relationship'
import { updatedBy, updates } from '../stpa/processModel'
import { partsOf } from '../domain/refinement'
import { itemsOfKind } from '../project/tree'
import { varsOf } from '../lang/literals'
import { valuesOf } from '../types/typeSpec'
import { defineCheck, defineRules } from './rules'

const rules = defineRules({
  'relationship-reading': { title: 'Relationship reading misses an end', why: 'The reading is the sentence that conditions use for this relationship; it must mention every end, as {1}, {2}, ….', fix: 'Add the missing placeholders, or clear the reading to use the default.' },
  'relationship-ends': { title: 'Relationship ends are not distinct', why: 'Instances of a relationship are told apart by the name of the end they play (its role, by default the entity title). Two ends with the same name cannot be distinguished.', fix: 'Give the ends different roles.' },
  'variable-owner': { title: 'Variable has an owner of the wrong kind', why: 'World variables belong to a domain entity, signals to the feedback that carries them, beliefs and internal state to a controller. Otherwise it is unclear whose state the variable is.', fix: 'Open the variable and choose an owner of the right kind, or change its layer.' },
  'belief-no-about': { title: 'Belief not linked to a world variable', why: 'A belief only has meaning if it is clear which world state it stands for; otherwise "the belief is wrong" cannot be judged.', fix: 'Choose the world variable it is about, or describe the world predicate in its definition.' },
  'belief-no-source': { title: 'Belief not updated by any feedback', why: 'A belief that no feedback updates can only be inferred (from own commands or a model) and may become outdated – a typical causal factor.', fix: 'Add a signal about this world variable to a feedback into the controller, or describe in the definition how the belief is inferred.' },
  'signal-unused': { title: 'Signal not used by the controller', why: 'The feedback reports something the receiving controller has no belief about, so it cannot influence its decisions.', fix: 'Add a belief about it to the receiving controller, or remove the signal.' },
  'refinement-cycle': { title: 'Variable refined into itself', why: 'A variable can be computed from more detailed ones. If one of those is in turn computed from the first, the value can never be determined.', fix: 'Remove the variable from the rules of the variables that are computed from it.' },
  'ref-entity': { title: 'Reference without an entity', why: 'A reference holds an instance of an entity (the section a train is on); without the entity, its values and comparisons have no type.', fix: 'Choose the entity whose instances it refers to.' },
  'period-type': { title: 'Period without an ordered timestamp type', why: 'A period runs from one timestamp to another, so "contains", "overlaps" and "before" need its ends to be values of a named, ordered symbolic type.', fix: 'Choose a named symbolic type with the ordered property (for example Timestamp) as the period\'s timestamp type.' },
  'refinement-invalid': { title: 'Invalid refinement rule', why: 'Each rule gives one value of the variable under a condition on world variables; a value it cannot take or an incomplete condition makes the rule meaningless.', fix: 'Pick one of the variable\'s values and fix the condition (world variables only).' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

defineCheck(({ p, add, nm }) => {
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
    if (v.type === 'instance' && p.items[v.instanceOf ?? '']?.kind !== 'entity') add('warning', v, 'ref-entity', `${nm(v)}: a reference needs the entity whose instances it holds`)
    if (v.type === 'period' && !(p.symbolicTypes?.[v.symbolicType]?.ordered)) add('warning', v, 'period-type', `${nm(v)}: ${v.symbolicType ? `${v.symbolicType} is not an ordered symbolic type` : 'no timestamp type chosen'}`)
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

})
