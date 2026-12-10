import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { and, div, gt, ite, num, variable, isNot } from '../expr/build'
import { check } from './typing'

describe('division by zero', () => {
  const b = projectBuilder()
  const e = b.entity('Car')
  const d = b.variable(e, 'distance', { layer: 'domain', type: 'range', min: 0, max: 100, unit: 'm' })
  const s = b.variable(e, 'speed', { layer: 'domain', type: 'range', min: 1, max: 50, unit: 'm' })
  const msgs = (x: Parameters<typeof check>[1]) => check({ p: b.project }, x).map((m) => m.level)
  it('is reported where the divisor can be 0, and not where a guard or the range rules it out', () => {
    expect(msgs(gt(div(variable(s), variable(d)), num(2)))).toEqual(['warning'])
    expect(msgs(gt(div(variable(d), variable(s)), num(2)))).toEqual([])
    expect(check({ p: b.project }, gt(div(variable(d), num(0)), num(2))).map((m) => m.msg)).toEqual(['division by 0'])
    expect(msgs(and(gt(variable(d), num(0)), gt(div(variable(s), variable(d)), num(2))))).toEqual([])
    expect(msgs(gt(ite(isNot(d, '0'), div(variable(s), variable(d)), num(0)), num(2)))).toEqual([])
  })
})
