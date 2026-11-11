import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/build'
import { deserialize, serialize } from '../core/serialize'
import { contextHolds, draftTrace } from '../formal/traces'
import { generateUcaText } from '../analysis/uca'
import { computeLabels } from '../core/labels'
import { refsOf } from '../core/refs'
import { deleteItems } from '../core/ops'
import { say } from './say'
import { varsOf } from './atoms'
import type { Scenario, Uca } from '../core/types'
import { Lane, stateOf } from '../core/lane'
import { and, gt, is, lt, or, val, variable } from '../core/expr'

function setup() {
  const b = projectBuilder()
  const e = b.add('entity', { title: 'Pump' })
  const a = b.add('variable', { layer: 'domain', parent: e, title: 'power', type: 'enum', states: ['on', 'off'] })
  const c = b.add('variable', { layer: 'domain', parent: e, title: 'flow', type: 'range', min: 0, max: 10 })
  const n = b.add('node', { title: 'Nurse', role: 'controller' })
  const pr = b.add('node', { title: 'Patient', role: 'process' })
  const ca = b.add('ca', { from: n, to: pr, title: 'Stop' })
  const u = b.add('uca', { ca, guide: 'not-provided', when: and(gt(variable(c), val('5')), or(is(a, 'on'), is(a, 'off'))) })
  return { b, a, c, u, ca }
}

describe('any-of conditions', () => {
  it('reads as text with the group in parentheses', () => {
    const { b, u } = setup()
    const p = b.project
    expect(say(p, (p.items[u] as Uca).when)).toBe('flow is greater than 5 and (power is on or power is off)')
    expect(generateUcaText(p, computeLabels(p), p.items[u] as Uca)).toContain('flow is greater than 5 and (power is on or power is off)')
  })
  it('holds when one branch holds', () => {
    const { b, a, c, u } = setup()
    const p = b.project, uca = p.items[u] as Uca
    expect(contextHolds(p, uca, stateOf({ [c]: '7', [a]: 'off' }))).toBe(true)
    expect(contextHolds(p, { ...uca, when: or(is(a, 'on'), lt(variable(c), val('3'))) }, stateOf({ [c]: '7', [a]: 'off' }))).toBe(false)
    expect(contextHolds(p, uca, stateOf({ [c]: '2', [a]: 'on' }))).toBe(false)
    expect(contextHolds(p, uca, stateOf({ [c]: '7' }))).toBeNull()
  })
  it('keeps groups through save / load and finds the variables inside', () => {
    const { b, a, u } = setup()
    const q = deserialize(serialize(b.project))
    const uca = q.items[u] as Uca
    expect(uca.when).toEqual((b.project.items[u] as Uca).when)
    expect(refsOf(uca)).toContain(a)
    expect(varsOf(uca.when)).toHaveLength(2)
  })
  it('drops a deleted variable from inside a group', () => {
    const { b, a, u } = setup()
    const q = deleteItems(b.project, [a])
    const uca = q.items[u] as Uca
    expect(varsOf(uca.when)).not.toContain(a)
  })
  it('drafts a trace that satisfies the first branch', () => {
    const { b, a, u } = setup()
    const s = { scenarioType: 'uca', uca: u, cause: 'control-algorithm', trace: { lanes: [], steps: [] } } as unknown as Scenario
    const t = draftTrace(b.project, s)
    expect(t.lanes).toContain(Lane.variable(a))
    expect(t.steps[1].values.get(Lane.variable(a))).toBe('on')
  })
})
