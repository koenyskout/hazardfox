import { describe, expect, it } from 'vitest'
import { loadExample } from './load'
import { HANDBOOK_EXAMPLES } from './projects/handbookExamples'
import { PUBLISHED_EXAMPLES } from './projects/publishedExamples'
import { deserialize, serialize } from '../project/serialize'
import { validate } from '../validation/validate'

const ids = ['pump', 'medication', 'crossing', 'eshop', 'alarm', 'monitoring', 'boom', ...HANDBOOK_EXAMPLES.map((e) => e.id), ...PUBLISHED_EXAMPLES.map((e) => e.id)]

describe.each(ids)('example %s', (id) => {
  const p = loadExample(id)
  it('loads, round-trips through the file format', () => {
    expect(serialize(deserialize(serialize(p)))).toBe(serialize(p))
  })
  it('has no validation errors', () => {
    expect(validate(p).filter((i) => i.severity === 'error').map((i) => i.message)).toEqual([])
  })
})
