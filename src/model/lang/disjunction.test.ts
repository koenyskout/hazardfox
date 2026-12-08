import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { deserialize, serialize } from '../project/serialize'
import { contextHolds } from '../simulation/diagnosis'
import { stateEnv } from '../simulation/env'
import { draftTrace } from '../simulation/traceDraft'
import { generateUcaText } from '../uca/ucaText'
import { computeLabels } from '../project/labels'
import { refsOf } from '../project/refs'
import { deleteItems } from '../project/edit'
import { say } from './text/sentence'
import { varsOf } from './literals'
import type { Scenario } from '../stpa/scenario'
import type { Uca } from '../stpa/uca'
import { Lane, stateOf } from '../trace/lane'
import { and, gt, is, lt, or, val, variable } from '../expr/build'



function setup() {
  const b = projectBuilder()
  const e = b.entity('Pump')
  const a = b.variable(e, 'power', { layer: 'domain', type: 'enum', states: ['on', 'off'] })
  const c = b.variable(e, 'flow', { layer: 'domain', type: 'range', min: 0, max: 10 })
  const n = b.node('Nurse', 'controller')
  const pr = b.node('Patient', 'process')
  const ca = b.ca('Stop', n, pr)
  const u = b.uca(ca, 'not-provided', { when: and(gt(variable(c), val('5')), or(is(a, 'on'), is(a, 'off'))) })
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
    expect(contextHolds(p, uca, stateEnv(p, stateOf({ [c]: '7', [a]: 'off' })))).toBe(true)
    expect(contextHolds(p, { ...uca, when: or(is(a, 'on'), lt(variable(c), val('3'))) }, stateEnv(p, stateOf({ [c]: '7', [a]: 'off' })))).toBe(false)
    expect(contextHolds(p, uca, stateEnv(p, stateOf({ [c]: '2', [a]: 'on' })))).toBe(false)
    expect(contextHolds(p, uca, stateEnv(p, stateOf({ [c]: '7' })))).toBeNull()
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


