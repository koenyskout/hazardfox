import { checks, type Issue, type Severity } from './rules'
import './traceability'
import './conditions'
import './operations'
import './controlStructure'
import './domain'
import './ucas'
import './scenarios'
import { computeLabels } from '../project/labels'
import { isLeaf } from '../project/tree'
import type { Id, Item } from '../base/ids'
import type { Project } from '../project/item'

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
  const add = (severity: Severity, item: Item | null, rule: Issue['rule'] & string, message: string, related?: Id[], extra?: Pick<Issue, 'param'>) =>
    out.push({ severity, item: item?.id ?? null, message, rule, related, ...extra })
  const nm = (i: Item) => `${L[i.id]} ${i.title}`.trim()
  const nonLeaf = (it: Item, ids: Id[]) => {
    for (const id of ids)
      if (p.items[id] && !isLeaf(p, id)) add('warning', it, 'non-leaf-target', `${nm(it)}: linked to ${L[id]}, which has sub-hazards – reassign to a leaf`, [id])
  }
  for (const c of checks()) c({ p, L, add, nm, nonLeaf })
  return out
}
