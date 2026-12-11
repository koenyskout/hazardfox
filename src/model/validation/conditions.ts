import { selfBindings, selfNames, withSelf } from '../lang/instances'
import { computedOf, rulesOf } from '../domain/variable'
import { itemsOfKind } from '../project/tree'
import type { Id } from '../base/ids'
import { varsOf } from '../lang/literals'
import { check, checkTerm } from '../lang/typing'
import type { Expr } from '../expr/ast'
import { eq, variable } from '../expr/build'
import { refsOf as refsOf2 } from '../expr/walk'
import { defineCheck, defineRules } from './rules'

const rules = defineRules({
  'def-body': { title: 'Definition does not type-check', why: 'A definition names a condition (true / false) or a value (a number, a state, …) over its parameters and the world variables, and must type-check like any expression.', fix: 'Fix the condition, or remove it.' },
  'def-params': { title: 'Definition parameters are unclear', why: 'Each parameter needs its own name and the entity it stands for, so calls can say which instances they apply to.', fix: 'Name each parameter once and give it an entity.' },
  'def-cycle': { title: 'Definition calls itself', why: 'A named condition that calls itself, directly or not, has no meaning.', fix: 'Remove the call that closes the cycle.' },
  'expr-type': { title: 'Condition does not type-check', why: 'Variables, values, units and instance names in a condition must fit together.', fix: 'Edit the condition at the indicated spot so both sides have the same type, or remove the instance name.' },
})
declare module './rules' { interface Rules extends Record<keyof typeof rules, Rule> {} }

defineCheck(({ p, add, nm }) => {
  const ucas = itemsOfKind(p, 'uca')
  for (const d of itemsOfKind(p, 'definition')) {
    const names = d.params.map((x) => x.name.trim())
    if (d.params.some((x, i) => !x.name.trim() || names.indexOf(x.name.trim()) !== i || p.items[x.entity]?.kind !== 'entity')) add('warning', d, 'def-params', `${nm(d)}: each parameter needs a distinct name and an entity`)
    const reach = (id: Id, seen: Id[]): boolean => { const b = (p.items[id] as { body?: Expr | null }).body; return !!b && refsOf2(b).some((c) => c === d.id || (!seen.includes(c) && p.items[c]?.kind === 'definition' && reach(c, [...seen, c]))) }
    if (reach(d.id, [d.id])) add('error', d, 'def-cycle', `${nm(d)}: calls itself`)
    else if (d.body) {
      const bindings = Object.fromEntries(d.params.filter((x) => x.name.trim() && p.items[x.entity]?.kind === 'entity').map((x) => [x.name.trim(), x.entity]))
      for (const m of checkTerm({ p, bindings }, d.body)) add(m.level, d, 'def-body', `${nm(d)}: ${m.msg}`)
    }
  }
  for (const v of itemsOfKind(p, 'variable')) {
    const c = computedOf(v)
    if (!c) continue
    for (const d of check({ p, bindings: selfBindings(p, v) }, eq(variable(v.id, ...selfNames(p, v).reduce<string[]>((at, x) => { at[x.end] = x.name; return at }, [])), withSelf(p, v, c)))) add(d.level, v, 'expr-type', `${nm(v)}: defined value: ${d.msg}`)
    for (const id of varsOf(c, p)) { const w = p.items[id]; if (w?.kind === 'variable' && w.layer !== 'domain') add('warning', v, 'refinement-invalid', `${nm(v)}: defined from ${w.layer} variable ${w.title}`) }
  }
  for (const it of [...itemsOfKind(p, 'hazard'), ...ucas, ...itemsOfKind(p, 'assumption'), ...itemsOfKind(p, 'variable')])
    for (const e of it.kind === 'variable' ? rulesOf(it).map((r) => withSelf(p, it, r.when)) : [it.when]) if (e) for (const d of check(it.kind === 'variable' ? { p, bindings: selfBindings(p, it) } : { p }, e)) add(d.msg.startsWith('incomplete') ? 'info' : d.level, it, 'expr-type', `${nm(it)}: ${d.msg}`)
  for (const c of itemsOfKind(p, 'constraint')) if (c.invariant) for (const d of check({ p }, c.invariant)) add(d.msg.startsWith('incomplete') ? 'info' : d.level, c, 'expr-type', `${nm(c)}: formal constraint: ${d.msg}`)
})
