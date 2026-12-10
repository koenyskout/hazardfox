import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { applying } from '../trace/applying'
import { Lane, stateOf, stateRecord } from '../trace/lane'
import { analyzeScenario } from './analysis'
import { witness } from './diagnosis'
import { draftTrace } from './traceDraft'
import { traceState } from './replay'
import { stopIssues } from './traceChecks'
import { validate } from '../validation/validate'
import { eq, is, primed, val } from '../expr/build'
import type { Scenario } from '../stpa/scenario'
import type { Trace, TraceEvent } from '../trace/types'

const tr = (events: Record<number, TraceEvent[]>, n = 4, lanes: Lane[] = [], values: Record<number, Record<string, string>> = {}): Trace =>
  ({ lanes, steps: Array.from({ length: n }, (_, i) => ({ t: String(i * 2), note: '', values: stateOf(values[i] ?? {}), events: events[i] ?? [] })) })

describe('stopping a continuous control action', () => {
  function setup(duration: 'continuous' | 'instantaneous' = 'continuous') {
    const b = projectBuilder()
    const e = b.entity('Pump')
    const v = b.variable(e, 'level', { layer: 'domain', type: 'enum', states: ['low', 'high'] })
    const n = b.node('Nurse', 'controller')
    const pr = b.node('Patient', 'process')
    const ca = b.ca('Infuse', n, pr, { duration })
    const u = b.uca(ca, 'stopped-too-soon', { when: is(v, 'low') })
    const s = b.add('scenario', { scenarioType: 'uca', uca: u, cause: 'control-algorithm' })
    return { b, e, v, n, pr, ca, u, s: b.project.items[s] as Scenario }
  }
  const with_ = (s: Scenario, trace: Trace): Scenario => ({ ...s, trace })

  it('applies from the step it occurs until it is stopped, absent or lost', () => {
    const { ca } = setup()
    const on = (what: TraceEvent['what']) => applying(tr({ 1: [{ on: ca, what: 'occurs' }], 3: [{ on: ca, what }] }, 5), ca)
    expect(applying(tr({ 1: [{ on: ca, what: 'occurs' }] }), ca)).toEqual([false, true, true, true])
    expect(on('stopped')).toEqual([false, true, true, false, false])
    expect(on('absent')).toEqual([false, true, true, false, false])
    expect(on('lost')).toEqual([false, true, true, false, false])
  })

  it('witnesses "stopped too soon" at the step where the action is stopped while the context holds', () => {
    const { b, v, ca, s } = setup()
    const lanes = [Lane.variable(v)]
    const ok = witness(b.project, with_(s, tr({ 0: [{ on: ca, what: 'occurs' }], 2: [{ on: ca, what: 'stopped' }] }, 3, lanes, { 0: { [v]: 'high' }, 1: { [v]: 'low' } })))
    expect(ok).toMatchObject({ ok: true })
    expect(ok!.step).toBe(1)
    // the same trace with the context false throughout does not witness it
    const no = witness(b.project, with_(s, tr({ 0: [{ on: ca, what: 'occurs' }], 2: [{ on: ca, what: 'stopped' }] }, 3, lanes, { 0: { [v]: 'high' } })))
    expect(no?.ok).toBe(false)
    // an action that is neither applied nor stopped shows nothing
    expect(witness(b.project, with_(s, tr({}, 3, lanes, { 0: { [v]: 'low' } })))).toMatchObject({ ok: false, why: expect.stringContaining('applied or stopped') })
  })

  it('witnesses "applied too long" while the action is still applied and the context holds', () => {
    const { b, v, ca, s } = setup()
    const w = witness(b.project, with_(s, tr({ 0: [{ on: ca, what: 'occurs' }] }, 3, [Lane.variable(v)], { 0: { [v]: 'high' }, 2: { [v]: 'low' } })))
    expect(w).toMatchObject({ ok: true, step: 2 })
    expect(w!.why).toContain('applied')
  })

  it('flags a stop that makes no sense', () => {
    const { b, ca } = setup()
    expect(stopIssues(b.project, tr({ 1: [{ on: ca, what: 'occurs' }], 2: [{ on: ca, what: 'stopped' }] }))).toEqual([])
    expect(stopIssues(b.project, tr({ 2: [{ on: ca, what: 'stopped' }] }))).toEqual([{ step: 2, on: ca, kind: 'not-applied' }])
    expect(stopIssues(b.project, tr({ 1: [{ on: ca, what: 'occurs' }], 2: [{ on: ca, what: 'stopped' }], 3: [{ on: ca, what: 'stopped' }] }))).toEqual([{ step: 3, on: ca, kind: 'not-applied' }])
    const i = setup('instantaneous')
    expect(stopIssues(i.b.project, tr({ 1: [{ on: i.ca, what: 'occurs' }], 2: [{ on: i.ca, what: 'stopped' }] }))).toEqual([{ step: 2, on: i.ca, kind: 'instantaneous' }])
    const { b: b2, n, pr } = setup()
    const fb = b2.feedback('Level', pr, n)
    expect(stopIssues(b2.project, tr({ 1: [{ on: fb, what: 'stopped' }] }))).toEqual([{ step: 1, on: fb, kind: 'not-action' }])
  })

  it('reports the misuse as a validation finding', () => {
    const { b, ca, s } = setup('instantaneous')
    const sc = with_(s, tr({ 1: [{ on: ca, what: 'occurs' }], 2: [{ on: ca, what: 'stopped' }] }))
    expect(analyzeScenario(b.project, sc).some((f) => f.type === 'stop')).toBe(true)
    b.update((p) => ({ ...p, items: { ...p.items, [s.id]: sc } }))
    expect(validate(b.project).some((i) => i.rule === 'trace-stop')).toBe(true)
  })

  it('ends the effect of an ideal command: stopping interrupts the operation under way', () => {
    const b = projectBuilder()
    const e = b.entity('Door', { many: true })
    const v = b.variable(e, 'position', { layer: 'domain', type: 'enum', states: ['open', 'partly', 'closed'] })
    const op = b.operation('Close', { duration: '3 s', params: [{ name: 'd', entity: e }], post: [eq(primed(v, 'd'), val('closed'))], interrupt: [eq(primed(v, 'd'), val('partly'))] })
    const n = b.node('Controller', 'controller')
    const pr = b.node('Door', 'process')
    const ca = b.ca('Close door', n, pr, { operation: op })
    const l = `${v}@d1`
    const at = (what: TraceEvent['what']) => ({ on: ca, what, args: { d: 'd1' } })
    const t = (events: Record<number, TraceEvent[]>): Trace => ({ lanes: [], steps: ['0', '1', '2', '6'].map((x, i) => ({ t: x, note: '', values: stateOf(i === 0 ? { [l]: 'open' } : {}), events: events[i] ?? [] })) })
    const run = (trace: Trace) => [1, 2, 3].map((i) => stateRecord(traceState(b.project, trace, i))[l])
    expect(run(t({ 1: [at('occurs')], 2: [at('stopped')] }))).toEqual(['open', 'partly', 'partly'])
    expect(run(t({ 1: [at('occurs')] }))).toEqual(['open', 'open', 'closed'])
  })

  it('drafts a trace that applies the action and stops it, and witnesses the UCA', () => {
    const { b, s } = setup()
    const d = draftTrace(b.project, s)
    expect(d.steps.some((x) => x.events.some((e) => e.what === 'stopped'))).toBe(true)
    const w = witness(b.project, with_(s, d))
    expect(w?.ok).toBe(true)
    expect(stopIssues(b.project, d)).toEqual([])
  })
})
