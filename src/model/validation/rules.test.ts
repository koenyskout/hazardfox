import { expect, it } from 'vitest'
import '../solver/issues'
import { RULES } from './rules'
import './validate'

it('every finding type explains itself (the checks and the solver register their own)', () => {
  const ids = Object.keys(RULES)
  expect(ids.length).toBeGreaterThan(60)
  for (const id of ids) expect(Object.values(RULES[id as keyof typeof RULES]).every((t) => t.trim().length > 0), id).toBe(true)
  expect(ids).toContain('dangling-ref')
  expect(ids).toContain('cond-unsat')
})
