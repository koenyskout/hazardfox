import { expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { eq, primed, val } from '../expr/build'
import { validate } from './validate'

it('a parameter of an entity with one instance that nothing mentions is reported, with its name', () => {
  const b = projectBuilder()
  const gate = b.entity('Gate'), car = b.entity('Car', { many: true })
  const v = b.variable(gate, 'state', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
  b.operation('Close', { params: [{ name: 'gate', entity: gate }, { name: 'car', entity: car }], post: [eq(primed(v), val('closed'))] })
  const found = validate(b.project).filter((i) => i.rule === 'op-param-redundant')
  expect(found.map((i) => i.param)).toEqual(['gate'])
})
