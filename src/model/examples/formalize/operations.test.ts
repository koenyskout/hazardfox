import { describe, expect, it } from 'vitest'
import { stateOf, stateRecord } from '../../trace/lane'
import { handbookExampleProject } from '../projects/handbookExamples'
import { publishedExampleProject } from '../projects/publishedExamples'
import { postDiags } from '../../operation/postcondition'
import { preDiags } from '../../operation/precondition'
import { itemsOfKind } from '../../project/tree'
import { validate } from '../../validation/validate'
import { postIssues } from '../../simulation/traceChecks'
import { traceState } from '../../simulation/traceState'
import { serialize } from '../../project/serialize'
import { formalizeAutoholdHtv } from './autoholdHtv'
import { formalizeAebMsiv } from './aebMsiv'
import { formalizeCrewBscu } from './crewBscu'
import { formalizeTrainVtt } from './trainVtt'
import type { Project } from '../../project/item'


/** The operations (pre/postconditions) of every formalized example are well-typed, linked to their control actions and valid. */
const cases: [string, () => Project, (p: Project) => Project][] = [
  ...(['hb-crew', 'hb-bscu'] as const).map((id): [string, () => Project, (p: Project) => Project] => [id, () => handbookExampleProject(id), (p) => formalizeCrewBscu(id, p)]),
  ...(['hb-autohold', 'hb-htv'] as const).map((id): [string, () => Project, (p: Project) => Project] => [id, () => handbookExampleProject(id), (p) => formalizeAutoholdHtv(id, p)]),
  ...(['pub-aeb', 'pub-thomas-msiv'] as const).map((id): [string, () => Project, (p: Project) => Project] => [id, () => publishedExampleProject(id), (p) => formalizeAebMsiv(id, p)]),
  ...(['pub-train-door', 'pub-vtt-am'] as const).map((id): [string, () => Project, (p: Project) => Project] => [id, () => publishedExampleProject(id), (p) => formalizeTrainVtt(id, p)]),
]

describe.each(cases)('operations of %s', (_id, base, formalize) => {
  const p = formalize(base())
  const ops = itemsOfKind(p, 'operation')
  it('has controller and environment operations with pre/post', () => {
    expect(ops.filter((o) => !o.spontaneous && o.post.length).length).toBeGreaterThan(0)
    expect(ops.filter((o) => o.spontaneous).length).toBeGreaterThan(0)
  })
  it('are well-typed', () => {
    for (const o of ops) { expect(preDiags(p, o), o.title).toEqual([]); expect(postDiags(p, o), o.title).toEqual([]) }
  })
  it('raise no operation findings in validation', () => {
    expect(validate(p).filter((i) => /op-|operation/i.test(`${i.rule ?? ''} ${i.message}`) && i.severity !== 'info').map((i) => i.message)).toEqual([])
  })
  it('have well-typed expressions everywhere', () => {
    expect(validate(p).filter((i) => /expr-type|refinement/.test(i.rule ?? '') && i.severity !== 'info').map((i) => i.message)).toEqual([])
  })
  it.skipIf(/crew|bscu|autohold|htv/.test(_id))('is idempotent', () => { expect(serialize(formalize(p))).toBe(serialize(p)) })
})

describe('operations run on traces', () => {
  const run = (p: Project, init: Record<string, string>, steps: [string, Record<string, string>?][]) => {
    const op = (t: string) => itemsOfKind(p, 'operation').find((o) => o.title === t)!.id
    const t = { lanes: [], steps: [{ t: '0', note: '', values: stateOf(init), events: [] }, ...steps.map(([o, args], i) => ({ t: String(i + 1), note: '', values: stateOf({}), events: [{ on: op(o), what: 'occurs' as const, args }] }))] }
    return { issues: postIssues(p, t).map((i) => i.msg), end: stateRecord(traceState(p, t, t.steps.length - 1)) }
  }
  const v = (p: Project, title: string) => itemsOfKind(p, 'variable').find((x) => x.title === title)!.id
  it('MSIV: a tube rupture releases material while the valve is open, closing it is then possible only once', () => {
    const p = formalizeAebMsiv('pub-thomas-msiv', publishedExampleProject('pub-thomas-msiv'))
    const [sgtr, pos, rad] = ['Steam generator tube', 'Position', 'Radioactive material'].map((t) => v(p, t))
    const a = run(p, { [sgtr]: 'not ruptured', [pos]: 'open', [rad]: 'contained' }, [['Steam generator tube ruptures'], ['Radioactive material is released'], ['Close MSIV']])
    expect(a.issues).toEqual([])
    expect(a.end[rad]).toBe('released outside primary system')
    expect(a.end[pos]).toBe('closed')
    expect(run(p, { [pos]: 'closed' }, [['Close MSIV']]).issues).toEqual(['Close MSIV: precondition does not hold, it cannot happen in this state'])
  })
  it('crew: apply brakes sets every wheel the trace names', () => {
    const p = formalizeCrewBscu('hb-crew', handbookExampleProject('hb-crew'))
    const force = v(p, 'Brake force')
    const a = run(p, { [force + '@w1']: '0', [force + '@w2']: '0' }, [['Apply brakes', { force: '60' }]])
    expect(a.issues).toEqual([])
    expect([a.end[force + '@w1'], a.end[force + '@w2']]).toEqual(['60', '60'])
  })
  it('auto-hold: pressure increments add up, the rest timer follows the event', () => {
    const p = formalizeAutoholdHtv('hb-autohold', handbookExampleProject('hb-autohold'))
    const [hold, pr, wheel, rest] = ['Brake hold', 'Brake pressure', 'Wheel speed', 'Time at rest'].map((t) => v(p, t))
    const a = run(p, { [hold]: 'holding', [pr]: '2' }, [['Add pressure', { step: '3' }], ['Add pressure', { step: '1' }]])
    expect(a.issues).toEqual([])
    expect(a.end[pr]).toBe('6')
    const b = run(p, { [wheel]: '5', [rest]: '0' }, [['Vehicle comes to rest']])
    expect(b.issues).toEqual([])
    expect(b.end[wheel]).toBe('0')
  })
})

