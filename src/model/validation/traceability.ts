import { effectiveLosses } from '../stpa/hazards'
import { mentions } from '../base/mention'
import { refsOf } from '../project/refs'
import { isPredicate } from '../domain/relations'
import { isLeaf, itemsOfKind } from '../project/tree'
import { defineCheck, defineRules } from './rules'

const rules = defineRules({
  'dangling-ref': { title: 'Link to a deleted item', why: 'A link field points at an item that no longer exists, so traceability is broken.', fix: 'Open the item and choose a new target, or clear the link.' },
  'dangling-mention': { title: 'Reference to a deleted item in the text', why: 'The text contains an @-reference to an item that no longer exists, so it cannot be shown as a label.', fix: 'Edit the description or notes and remove or replace the reference.' },
  'no-title': { title: 'Item has no title', why: 'Items without a title cannot be recognised in lists, the diagram or the exported report.', fix: 'Give the item a short, concrete title.' },
  'hazard-no-loss': { title: 'Hazard not linked to a loss', why: 'A hazard is a system state that can lead to a loss. Without the link it is unclear why the hazard matters, and the trace to stakeholders is lost.', fix: 'Link the hazard (or one of its parents) to every loss it can lead to. If none applies, it may not be a hazard.' },
  'hazard-no-constraint': { title: 'Hazard without system-level constraint', why: 'Every hazard needs a system-level constraint stating what must hold to prevent it; this is what later steps and requirements refine.', fix: 'Add a constraint that inverts the hazard ("<System> must …") and link it to the hazard.' },
  'loss-no-hazard': { title: 'No hazard leads to this loss', why: 'Each loss should be reachable from at least one hazard, otherwise the analysis does not address it.', fix: 'Link the hazards that can lead to this loss, or add them. If nothing can lead to the loss, reconsider whether it belongs in the analysis.' },
  'non-leaf-target': { title: 'Linked to a hazard that has sub-hazards', why: 'Constraints, UCAs and scenarios must link to the most specific hazards (those without sub-hazards) so that coverage can be judged per hazard.', fix: 'Replace the link by the relevant sub-hazard(s).' },
  'constraint-no-hazard': { title: 'Constraint not linked to a hazard', why: 'A system-level constraint exists to prevent hazards; without a link it cannot be traced or checked.', fix: 'Link the constraint to the hazard(s) it prevents.' },
  'req-no-source': { title: 'Requirement not derived from anything', why: 'Requirements should trace to a constraint or scenario so that each one has a justification.', fix: 'Link the constraint(s) or scenario(s) this requirement addresses.' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

defineCheck(({ p, L, add, nm, nonLeaf }) => {
  const hazards = itemsOfKind(p, 'hazard')
  const losses = itemsOfKind(p, 'loss')
  const constraints = itemsOfKind(p, 'constraint')
  for (const it of Object.values(p.items)) {
    for (const r of refsOf(it)) if (!p.items[r]) add('error', it, 'dangling-ref', `${nm(it)}: refers to a deleted item`)
    for (const f of [it.description, it.notes])
      for (const id of mentions(f)) if (!p.items[id]) add('error', it, 'dangling-mention', `${nm(it)}: dangling @-reference`)
    if (!it.title.trim() && it.kind !== 'uca' && it.kind !== 'scenario' && !(it.kind === 'variable' && isPredicate(p, it))) add('warning', it, 'no-title', `${L[it.id]}: has no title`)
  }
  for (const h of hazards) {
    if (isLeaf(p, h.id)) {
      if (effectiveLosses(p, h.id).length === 0) add('warning', h, 'hazard-no-loss', `${nm(h)}: not linked to any loss`)
      if (!constraints.some((c) => c.hazards.includes(h.id))) add('warning', h, 'hazard-no-constraint', `${nm(h)}: no system constraint`)
    }
  }
  for (const l of losses)
    if (isLeaf(p, l.id) && !hazards.some((h) => effectiveLosses(p, h.id).includes(l.id)))
      add('info', l, 'loss-no-hazard', `${nm(l)}: no hazard leads to this loss`)
  for (const c of constraints) {
    if (c.hazards.length === 0) add('warning', c, 'constraint-no-hazard', `${nm(c)}: not linked to a hazard`)
    nonLeaf(c, c.hazards)
  }
  for (const r of itemsOfKind(p, 'requirement'))
    if (r.sources.length === 0) add('info', r, 'req-no-source', `${nm(r)}: not derived from any constraint or scenario`)
})
