import { describe, expect, it } from 'vitest'
import { boomExampleProject } from './boomExample'
import { validate } from '../../validation/validate'
import { itemsOfKind } from '../../project/tree'
import { computeLabels } from '../../project/labels'

describe('boom example', () => {
  const p = boomExampleProject()
  it('prints issues', () => {
    const L = computeLabels(p)
    for (const i of validate(p)) console.log(i.severity, i.rule, i.message)
    expect(itemsOfKind(p, 'uca').length).toBeGreaterThan(0)
    void L
  })
})
