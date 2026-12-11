import { expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { updateItem } from '../project/edit'
import { validate } from './validate'

it('declaring that a control action needs no scenarios silences the finding', () => {
  const b = projectBuilder()
  const c = b.node('Controller', { role: 'controller' }), pr = b.node('Process', { role: 'process' })
  const ca = b.ca('Start', c, pr)
  const found = (p = b.project) => validate(p).filter((i) => i.rule === 'ca-no-scenarios')
  expect(found()).toHaveLength(1)
  expect(found(updateItem(b.project, ca, { noScenarios: true }))).toHaveLength(0)
})
