import { describe, expect, it } from 'vitest'
import { stateOf, stateRecord } from '../trace/lane'
import { crossingExampleProject } from '../examples/projects/crossingExample'
import { exampleProject } from '../examples/projects/pumpExample'
import { formalizeTrainVtt } from '../examples/formalize/trainVtt'
import { postDiags } from './postcondition'
import { reach } from '../simulation/reach'
import { publishedExampleProject } from '../examples/projects/publishedExamples'
import { postIssues } from '../simulation/traceChecks'
import { traceState } from '../simulation/traceState'
import { itemsOfKind } from '../project/tree'
import type { Project } from '../project/item'
import type { Trace } from '../trace/types'



/** Worked-out operations (pre/postconditions) of three examples, run on traces. Findings: docs/operations-examples.md. */
const op = (p: Project, title: string) => itemsOfKind(p, 'operation').find((o) => o.title === title)!.id
const vr = (p: Project, title: string) => itemsOfKind(p, 'variable').find((v) => v.title === title)!.id
const trace = (p: Project, init: Record<string, string>, steps: [string, Record<string, string>?][]): Trace => ({
  lanes: [],
  steps: [{ t: '0', note: '', values: stateOf(init), events: [] }, ...steps.map(([o, args], i) => ({ t: String(i + 1), note: '', values: stateOf({}), events: [{ on: op(p, o), what: 'occurs' as const, args }] }))],
})
const end = (p: Project, t: Trace) => stateRecord(traceState(p, t, t.steps.length - 1))
const noDiags = (p: Project) => { for (const o of itemsOfKind(p, 'operation')) expect(postDiags(p, o), o.title).toEqual([]) }

describe('crossing operations', () => {
  const p = crossingExampleProject()
  const gate = vr(p, 'Gate position'), pos = vr(p, 'Position'), near = itemsOfKind(p, 'variable').find((v) => p.items[v.parent!]?.kind === 'relationship')!.id
  it('are well-formed', () => noDiags(p))
  it('a train passes: gate lowered, then raised', () => {
    const t = trace(p, { [gate]: 'open', [pos + '@t1']: 'far', [near + '@t1']: 'false' }, [['Train approaches', { train: 't1' }], ['Lower'], ['Train enters crossing', { train: 't1' }], ['Train leaves crossing', { train: 't1' }], ['Raise']])
    expect(postIssues(p, t)).toEqual([])
    expect(end(p, t)[gate]).toBe('open')
  })
  it('Raise is possible while a train is near (H-1 is then reachable), but not when the gate is already open', () => {
    const near2 = trace(p, { [gate]: 'closed', [near + '@t1']: 'true', [pos + '@t1']: 'approaching' }, [['Raise']])
    expect(postIssues(p, near2)).toEqual([])
    expect(end(p, near2)[gate]).toBe('open')
    expect(postIssues(p, trace(p, { [gate]: 'open' }, [['Raise']])).map((i) => i.msg)).toEqual(['Raise: precondition does not hold, it cannot happen in this state'])
  })
})

describe('infusion pump operations', () => {
  const p = exampleProject()
  const [run, occ, flow, cmd, rx, al] = ['Infusion state', 'Line occlusion', 'Flow', 'Commanded rate', 'Prescribed rate', 'Alarm'].map((t) => vr(p, t))
  it('are well-formed', () => noDiags(p))
  it('an occlusion stops the flow; a rate above the prescription is possible and gives an overdose', () => {
    const init = { [run]: 'stopped', [occ]: 'clear', [al]: 'none', [flow]: '0', [rx]: '100', [cmd]: '0', [vr(p, 'Container volume')]: '500' }
    const t = trace(p, init, [['Set rate'], ['Start infusion'], ['Line becomes occluded'], ['Raise occlusion alarm']])
    t.steps[1].events[0].args = { rate: '80' }
    // flow is not derived from the command (the drive may deviate), so the trace states it in steps of its own
    const at = (tr: typeof t, i: number, v: string) => tr.steps.splice(i, 0, { t: '', note: '', values: stateOf({ [flow]: v }), events: [] })
    at(t, 3, '80'); at(t, 5, '0')
    expect(postIssues(p, t)).toEqual([])
    expect(stateRecord(traceState(p, t, 3))[flow]).toBe('80')
    const s = end(p, t)
    expect([s[flow], s[run], s[al]]).toEqual(['0', 'paused', 'active'])
    const over = trace(p, init, [['Set rate']])
    over.steps[1].events[0].args = { rate: '150' }
    expect(postIssues(p, over)).toEqual([])
    over.steps.push({ t: '2', note: '', values: stateOf({}), events: [{ on: op(p, 'Start infusion'), what: 'occurs' }] })
    at(over, 3, '150')
    expect(end(p, over)[flow]).toBe('150')
  })
})

describe('train-door operations', () => {
  const p = formalizeTrainVtt('pub-train-door', publishedExampleProject('pub-train-door'))
  const [mot, pos, em, dp, way] = ['Train motion', 'Train position', 'Emergency', 'Door position', 'Door state'].map((t) => vr(p, t))
  it('are well-formed and realized by the control actions', () => {
    noDiags(p)
    expect(itemsOfKind(p, 'ca').filter((c) => c.operation).map((c) => c.title).sort()).toEqual(['Close door', 'Open door'])
  })
  it('closing on a person leaves the door partly open, and the train can still depart', () => {
    const init = { [mot]: 'stopped', [pos]: 'aligned with platform', [em]: 'no emergency', [dp + '@a']: 'fully closed', [way + '@a']: 'person not in doorway', [dp + '@b']: 'fully closed' }
    const t = trace(p, init, [['Open', { door: 'a' }], ['Person steps into doorway', { door: 'a' }], ['Close', { door: 'a' }]])
    t.steps.push({ t: '10', note: '', values: stateOf({}), events: [] })
    expect(postIssues(p, t)).toEqual([])
    expect(end(p, t)[dp + '@a']).toBe('partially open')
    t.steps.push({ t: '11', note: '', values: stateOf({}), events: [{ on: op(p, 'Train departs'), what: 'occurs' }] })
    expect(postIssues(p, t)).toEqual([])
    expect(end(p, t)[mot]).toBe('moving')
  })
})

describe('reachability in the crossing example', () => {
  const p = crossingExampleProject()
  it('a hazard condition is reachable from the initial state by operations', () => {
    const gate = vr(p, 'Gate position'), pos = vr(p, 'Position'), near = itemsOfKind(p, 'variable').find((v) => p.items[v.parent!]?.kind === 'relationship')!.id
    const hz = itemsOfKind(p, 'hazard').filter((h) => h.when)
    expect(hz.length).toBeGreaterThan(0)
    const start = { [gate]: 'open', [pos + '@t1']: 'far', [near + '@t1']: 'false' }
    const rs = hz.map((h) => ({ h: h.title, r: reach(p, stateOf(start), h.when!) }))
    console.log(rs.map((x) => `${x.h}: ${x.r.found} ${x.r.path.map((e) => p.items[e.on].title).join(' > ')} (${x.r.explored})`).join('\n'))
    expect(rs.some((x) => x.r.found)).toBe(true)
  })
})


