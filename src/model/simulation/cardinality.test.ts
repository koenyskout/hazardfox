import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { and, eq, is, nameRef, ne, primed } from '../expr/build'
import { cardBounds } from '../domain/stepProperties'
import { analyzeTrace } from './analysis'
import { smtIssues } from '../solver/issues'
import { Lane } from '../trace/lane'
import type { Trace } from '../trace/types'

/** Every train is on exactly one section: card 1 at the Section end. */
const track = () => {
  const b = projectBuilder()
  const train = b.entity('Train', { many: true }), section = b.entity('Section', { many: true })
  const on = b.relationship('is on', train, section, '*', '1')
  return { b, train, section, on, R: b.predicate(on) }
}

describe('cardinalities are checked', () => {
  it('reads the usual cardinality strings', () => {
    expect(cardBounds('1')).toEqual({ lo: 1, hi: 1 })
    expect(cardBounds('0..1')).toEqual({ lo: 0, hi: 1 })
    expect(cardBounds('1..*')).toEqual({ lo: 1, hi: null })
    expect(cardBounds('2..3')).toEqual({ lo: 2, hi: 3 })
    expect(cardBounds('*')).toBeNull()
  })
  it('on traces: a train on two sections, or on none, is flagged; unknown is not', () => {
    const { b, R } = track(), p = b.project
    const l = (t: string, s: string) => Lane.variable(R, [t, s])
    const trace = (values: [Lane, string][]): Trace => ({ lanes: values.map(([x]) => x), steps: [{ t: '', values: new Map(values), events: [], note: '' }] })
    const cards = (t: Trace) => analyzeTrace(p, t).filter((f) => f.type === 'property' && f.why === 'cardinality')
    expect(cards(trace([[l('t1', 's1'), 'true'], [l('t1', 's2'), 'false']]))).toEqual([])
    expect(cards(trace([[l('t1', 's1'), 'true'], [l('t1', 's2'), '?']]))).toEqual([])
    expect(cards(trace([[l('t1', 's1'), 'true'], [l('t1', 's2'), 'true']])).map((f) => f.type === 'property' && f.bind)).toEqual([{ e1: 't1' }])
    expect(cards(trace([[l('t1', 's1'), 'false'], [l('t1', 's2'), 'false']])).length).toBe(1)
  })
  it('against operations: entering a section without leaving the old one breaks it, moving keeps it', async () => {
    const { b, train, section, R } = track()
    const enter = b.operation('Enter', { params: [{ name: 't', entity: train }, { name: 's', entity: section }], post: [eq(primed(R, 't', 's'), { k: 'const', v: 'true' })] })
    b.operation('Move', { params: [{ name: 't', entity: train }, { name: 'from', entity: section }, { name: 'to', entity: section }], pre: and(is(R, 'true', 't', 'from'), ne(nameRef('from'), nameRef('to'))),
      post: [eq(primed(R, 't', 'from'), { k: 'const', v: 'false' }), eq(primed(R, 't', 'to'), { k: 'const', v: 'true' })] })
    const f = (await smtIssues(b.project)).filter((i) => i.rule === 'rel-cardinality')
    expect(f.map((i) => i.item)).toEqual([enter])
  })
})
