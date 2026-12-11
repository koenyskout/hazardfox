import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { eq, ge, is, lt, num, primed, val, variable } from '../expr/build'
import { reach } from './reach'
import { smtIssues } from '../solver/issues'
import { and } from '../expr/build'
import { analyzeTrace } from './analysis'
import { validate } from '../validation/validate'
import { Lane } from '../trace/lane'
import type { Trace } from '../trace/types'

/** A tank: the controller opens the inlet when it believes the level is low; a feedback senses the level. */
const tank = () => {
  const b = projectBuilder()
  const e = b.entity('Tank')
  const level = b.range(e, 'Level', 'm', { min: 0, max: 10 })
  const inflow = b.boolean(e, 'Inflow')
  const ctrl = b.node('Controller', 'controller'), proc = b.node('Tank', 'process')
  const fb = b.feedback('Level reading', proc, ctrl)
  const sig = b.signal(fb, level), bel = b.belief(ctrl, level)
  const sense = b.operation('Sense level', { post: [eq(primed(sig), variable(level)), eq(primed(bel), primed(sig))] })
  b.update((p) => ({ ...p, items: { ...p.items, [fb]: { ...p.items[fb], operation: sense } } } as typeof p))
  const open = b.operation('Open inlet', { post: [eq(primed(inflow), val('true'))] })
  const ca = b.ca('Open inlet', ctrl, proc, { operation: open, algorithm: lt(variable(bel), num(3)) })
  return { b, level, inflow, sig, bel, fb, ca, open, sense }
}

describe('the control loop as operations', () => {
  it('reachability sends a command only where its control algorithm holds, and senses first when the belief is stale', () => {
    const { b, level, inflow, sig, bel, fb, ca } = tank(), p = b.project
    const start = (belief: string) => new Map([[Lane.variable(level), '0'], [Lane.variable(inflow), 'false'], [Lane.variable(sig), belief], [Lane.variable(bel), belief]])
    const fresh = reach(p, start('0'), is(inflow, 'true'))
    expect(fresh.found && fresh.path.map((e) => e.on)).toEqual([ca])
    const stale = reach(p, start('5'), is(inflow, 'true'))
    expect(stale.found && stale.path.map((e) => e.on)).toEqual([fb, ca])
  })
  it('a trace that sends the command against the algorithm is flagged, and the algorithm may read only what the controller knows', () => {
    const { b, level, bel, ca } = tank(), p = b.project
    const t: Trace = { lanes: [Lane.variable(bel)], steps: [{ t: '', values: new Map([[Lane.variable(bel), '5']]), events: [{ on: ca, what: 'occurs' }], note: '' }] }
    expect(analyzeTrace(p, t).filter((f) => f.type === 'algorithm').length).toBe(1)
    expect(validate(p).filter((i) => i.rule === 'ca-algorithm')).toEqual([])
    b.update((q) => ({ ...q, items: { ...q.items, [ca]: { ...q.items[ca], algorithm: ge(variable(level), num(3)) } } } as typeof q))
    expect(validate(b.project).filter((i) => i.rule === 'ca-algorithm').length).toBe(1)
  })
  it('the solver\'s search for a hazard path keeps the control algorithm too', async () => {
    const { b, level, inflow, sig, bel, open, sense } = tank()
    b.assumption('Start', { role: 'initial', when: and(eq(variable(level), num(0)), is(inflow, 'false'), eq(variable(sig), num(5)), eq(variable(bel), num(5))) })
    b.hazard('Inlet open', [], { when: is(inflow, 'true') })
    const path = (await smtIssues(b.project)).filter((i) => i.rule === 'hazard-path')
    expect(path.map((i) => i.related)).toEqual([[sense, open]])
  })
})
