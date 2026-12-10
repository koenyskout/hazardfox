import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { eq, ge, gt, heldFor, lt, num, primed, val, is } from '../expr/build'
import { Lane, stateOf } from '../trace/lane'
import { UNKNOWN, type Trace } from '../trace/types'
import { replay } from './replay'
import { analyzeTrace } from './analysis'

describe('an explicit unknown in a trace', () => {
  it('stops a value from carrying forward, and is no change', () => {
    const b = projectBuilder()
    const e = b.entity('Pump')
    const v = b.variable(e, 'power', { layer: 'domain', type: 'enum', states: ['on', 'off'] })
    const op = b.operation('Stop', { post: [eq(primed(v), val('off'))] })
    const t: Trace = { lanes: [], steps: [
      { t: '0', note: '', values: stateOf({ [v]: 'on' }), events: [] },
      { t: '1', note: '', values: stateOf({ [v]: UNKNOWN }), events: [] },
      { t: '2', note: '', values: stateOf({}), events: [] },
      { t: '3', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs' }] },
    ] }
    const r = replay(b.project, t)
    expect(r.step(0).holds(is(v, 'on'))).toBe(true)
    expect(r.step(1).holds(is(v, 'on'))).toBeNull()
    expect(r.step(2).holds(is(v, 'on'))).toBeNull()
    expect(r.step(2).valueAt(Lane.variable(v)).value).toBe(UNKNOWN)
    expect(r.step(3).holds(is(v, 'off'))).toBe(true)
    expect(analyzeTrace(b.project, t)).toEqual([])
  })
  it('heldFor is exact or unknown, and "held for at least" decides as soon as enough is known', () => {
    const b = projectBuilder()
    const e = b.entity('Pump')
    const v = b.variable(e, 'power', { layer: 'domain', type: 'enum', states: ['on', 'off'] })
    const t: Trace = { lanes: [Lane.variable(v)], steps: [
      { t: '0', note: '', values: stateOf({}), events: [] },
      { t: '5', note: '', values: stateOf({ [v]: 'on' }), events: [] },
      { t: '10', note: '', values: stateOf({}), events: [] },
    ] }
    const s2 = replay(b.project, t).step(2), on = is(v, 'on')
    expect(s2.holds(gt(heldFor(on), num(1, 's')))).toBeNull()
    expect(s2.holds(ge(heldFor(on), num(5, 's')))).toBe(true)
    expect(s2.holds(ge(heldFor(on), num(8, 's')))).toBeNull()
    expect(s2.holds(ge(heldFor(on), num(20, 's')))).toBe(false)
    expect(s2.holds(lt(heldFor(on), num(20, 's')))).toBe(true)
    const full: Trace = { ...t, steps: t.steps.map((x, i) => (i === 0 ? { ...x, values: stateOf({ [v]: 'off' }) } : x)) }
    expect(replay(b.project, full).step(2).holds(gt(heldFor(on), num(1, 's')))).toBe(true)
    expect(replay(b.project, full).step(2).holds(ge(heldFor(on), num(8, 's')))).toBe(false)
  })
})
