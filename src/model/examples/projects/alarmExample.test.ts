import { expect, test } from 'vitest'
import { loadExample } from '../load'
import { validate } from '../../validation/validate'

test('the alarm example has no trace findings and no warnings', () => {
  const issues = validate(loadExample('alarm')).filter((i) => i.severity === 'warning' || i.rule?.startsWith('trace-'))
  expect(issues.map((i) => `${i.rule}: ${i.message}`)).toEqual([])
})
