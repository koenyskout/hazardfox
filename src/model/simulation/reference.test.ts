import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { and, eq, is, nameRef, ne, primed, some, variable } from '../expr/build'
import { check, checkError } from '../lang/typing'
import { satisfiable } from '../solver/satisfiable'
import { replay } from './replay'
import { instanceSorts } from './env'
import { analyzeTrace } from './analysis'
import { validate } from '../validation/validate'
import { Lane } from '../trace/lane'
import type { Trace } from '../trace/types'
import type { Id } from '../base/ids'

const setup = () => {
  const b = projectBuilder()
  const train = b.entity('Train', { many: true }), section = b.entity('Section', { many: true })
  const on = b.variable(train, 'Section', { type: 'instance', instanceOf: section })
  const closed = b.variable(section, 'Closed', { type: 'boolean' })
  return { b, train, section, on, closed }
}
const step = (values: [Lane, string][], events: Trace['steps'][number]['events'] = []) => ({ t: '', values: new Map(values), events, note: '' })

describe('references: variables whose value is an instance', () => {
  it('compare with instance names and with each other, and nothing else', () => {
    const { b, train, section, on, closed } = setup(), ctx = { p: b.project }
    const onClosed = some('t', train, some('s', section, and(eq(variable(on, 't'), nameRef('s')), is(closed, 'true', 's'))))
    expect(check(ctx, onClosed)).toEqual([])
    expect(check(ctx, some('t', train, some('u', train, eq(variable(on, 't'), variable(on, 'u')))))).toEqual([])
    expect(checkError(ctx, some('t', train, eq(variable(on, 't'), nameRef('t'))))).toMatch(/cannot compare/)
    expect(validate(b.project).filter((i) => i.rule === 'ref-entity')).toEqual([])
  })
  it('in a trace, a value is an instance of the entity, and conditions follow it', () => {
    const { b, train, section, on, closed } = setup(), p = b.project
    const trace: Trace = { lanes: [], steps: [step([[Lane.variable(on, ['t1']), 's2'], [Lane.variable(closed, ['s2']), 'true']])] }
    trace.lanes = [...trace.steps[0].values.keys()]
    expect(instanceSorts(p, trace).get('s2')).toBe(section)
    const onClosed = some('t', train, some('s', section, and(eq(variable(on, 't'), nameRef('s')), is(closed, 'true', 's'))))
    expect(replay(p, trace).step(0).holds(onClosed)).toBe(true)
  })
  it('the solver reads a reference as one of the instances of its entity', async () => {
    const { b, train, on } = setup(), p = b.project, ctx = { p }
    const shared = some('t', train, some('u', train, and(ne(nameRef('t'), nameRef('u')), eq(variable(on, 't'), variable(on, 'u')))))
    expect((await satisfiable(p, [{ expr: shared, ctx }], { instances: 2 })).status).toBe('sat')
    const alone = { k: 'quant' as const, q: 'all' as const, name: 't', entity: train, body: { k: 'quant' as const, q: 'all' as const, name: 'u', entity: train, body: { k: 'imp' as const, a: ne(nameRef('t'), nameRef('u')), b: ne(variable(on, 't'), variable(on, 'u')) } } }
    expect((await satisfiable(p, [{ expr: shared, ctx }, { expr: alone, ctx }], { instances: 2 })).status).toBe('unsat')
  })
  it('an operation finds a parameter through a reference and moves it', () => {
    const { b, train, section, on, closed } = setup()
    const move = b.operation('Move', { params: [{ name: 't', entity: train }, { name: 'to', entity: section }], derived: [{ name: 'from', entity: section, from: 't', rel: on as Id<'variable'> }],
      pre: is(closed, 'false', 'from'), post: [eq(primed(on, 't'), nameRef('to'))] })
    const p = b.project, l = Lane.variable(on, ['t1']), c1 = Lane.variable(closed, ['s1']), c2 = Lane.variable(closed, ['s2'])
    expect(validate(p).filter((i) => i.rule === 'op-via')).toEqual([])
    const ok: Trace = { lanes: [l, c1, c2], steps: [step([[l, 's1'], [c1, 'false'], [c2, 'false']]), step([], [{ on: move, what: 'occurs', args: { t: 't1', to: 's2' } }])] }
    expect(replay(p, ok).step(1).state.get(l)).toBe('s2')
    expect(analyzeTrace(p, ok).filter((f) => f.type === 'operation')).toEqual([])
    const blocked: Trace = { ...ok, steps: [step([[l, 's1'], [c1, 'true'], [c2, 'false']]), ok.steps[1]] }
    expect(analyzeTrace(p, blocked).filter((f) => f.type === 'operation').length).toBe(1)
  })
})
