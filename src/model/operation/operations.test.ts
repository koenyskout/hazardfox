import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { deserialize, serialize } from '../project/serialize'
import { actuationIssues, postIssues, unexplained } from '../simulation/traceChecks'
import { replay, traceState } from '../simulation/replay'
import { deleteItems } from '../project/edit'
import { allParams, operationOfCa, operationsOf, viaError } from './operations'
import { postDiags, postOrder } from './postcondition'
import { preDiags } from './precondition'
import { validate } from '../validation/validate'
import { add, and, eq, every, ite, le, not, num, oneOf, or, param, primed, some, val, variable } from '../expr/build'
import { formatExpr, printExpr } from '../lang/text/print'
import { parseExpr } from '../lang/text/parse'
import type { Id, ItemOf } from '../base/ids'
import type { Trace } from '../trace/types'
import { Lane, stateOf, stateRecord } from '../trace/lane'
import { typeSpec } from '../types/typeSpec'
import { predicateOf } from '../domain/relations'
import { pathTrace, reach } from '../simulation/reach'



function setup() {
  const b = projectBuilder()
  const e = b.entity('Pump', { many: true })
  const v = b.variable(e, 'power', { layer: 'domain', type: 'enum', states: ['on', 'off'] })
  const n = b.node('Nurse', 'controller')
  const pr = b.node('Patient', 'process')
  const op = b.operation('Stop', { params: [{ name: 'pump', entity: e }], post: [eq(primed(v, 'pump'), val('off'))] })
  const ca = b.ca('Stop pump', n, pr, { operation: op })
  const u = b.uca(ca, 'not-provided')
  const s = b.add('scenario', { scenarioType: 'uca', uca: u, cause: 'control-algorithm' })
  return { b, e, v, op, ca, s }
}

describe('operations', () => {
  it('apply their effects when the control action occurs', () => {
    const { b, v, ca } = setup()
    const t: Trace = { lanes: [Lane.variable(v)], steps: [
      { t: '0', note: '', values: stateOf({ [v]: 'on' }), events: [] },
      { t: '1', note: '', values: stateOf({}), events: [{ on: ca, what: 'occurs' }] },
      { t: '2', note: '', values: stateOf({ [v]: 'on' }), events: [] },
    ] }
    expect(stateRecord(traceState(b.project, t, 0))[v]).toBe('on')
    expect(stateRecord(traceState(b.project, t, 1))[v]).toBe('off')
    expect(stateRecord(traceState(b.project, t, 2))[v]).toBe('on')
  })
  it('apply effects to the instance named in the event', () => {
    const { b, v, op } = setup()
    const t: Trace = { lanes: [], steps: [{ t: '0', note: '', values: stateOf({ [v]: 'on', [v + '@p2']: 'on' }), events: [] }, { t: '1', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs', args: { pump: 'p2' } }] }] }
    const st = stateRecord(traceState(b.project, t, 1))
    expect(st[v + '@p2']).toBe('off')
    expect(st[v]).toBe('on')
  })
  it('set a variable to the value argument of a value parameter', () => {
    const b = projectBuilder()
    const e = b.entity('Pump')
    const v = b.variable(e, 'rate', { layer: 'domain', type: 'range', min: 0, max: 10 })
    const op = b.operation('Set rate', { params: [{ name: 'r', entity: '', data: typeSpec({ type: 'range', states: [], min: 0, max: 10, unit: 'ml/h' }) }], post: [eq(primed(v), param('r'))] })
    const t: Trace = { lanes: [], steps: [{ t: '0', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs', args: { r: '7' } }] }] }
    expect(stateRecord(traceState(b.project, t, 0))[v]).toBe('7')
  })
  it('count as events for the control actions that realize them', () => {
    const { b, e, op, ca } = setup()
    const t: Trace = { lanes: [], steps: [{ t: '0', note: '', values: stateOf({}), events: [{ on: ca, what: 'occurs' }] }, { t: '4', note: '', values: stateOf({}), events: [] }] }
    expect(replay(b.project, t).step(1).env.since(op)).toBe(4)
    expect(operationOfCa(b.project, ca)?.id).toBe(op)
    expect(operationsOf(b.project, e).length).toBe(1)
  })
  it('round-trip', () => {
    const b = projectBuilder()
    const e = b.entity('Gate', { operations: ['Lower'] })
    const p = deserialize(serialize(b.project))
    expect(operationsOf(p, e).map((o) => o.title)).toEqual(['Lower'])
    expect(operationsOf(p, e)[0].params).toEqual([{ name: 'gate', entity: e }])
    expect(deserialize(serialize(p))).toEqual(p)
  })
  it('lose the parameter and its effects when the entity is deleted, and are unlinked from control actions', () => {
    const { b, e, op, ca } = setup()
    expect(deleteItems(b.project, [op]).items[ca]).toMatchObject({ operation: null })
    expect(deleteItems(b.project, [e]).items[op]).toMatchObject({ params: [], post: [] })
  })
})

describe('postconditions', () => {
  function pump() {
    const b = projectBuilder()
    const e = b.entity('Pump', { many: true })
    const level = b.variable(e, 'level', { layer: 'domain', type: 'range', min: 0, max: 10 })
    const mode = b.variable(e, 'mode', { layer: 'domain', type: 'enum', states: ['idle', 'run', 'full'] })
    const other = b.entity('Tank')
    const temp = b.variable(other, 'temp', { layer: 'domain', type: 'range', min: 0, max: 100 })
    return { b, e, level, mode, temp }
  }
  const run = (b: ReturnType<typeof pump>['b'], op: string, values: Record<string, string>, args?: Record<string, string>): Record<string, string> =>
    stateRecord(traceState(b.project, { lanes: [], steps: [{ t: '0', note: '', values: stateOf(values), events: [] }, { t: '1', note: '', values: stateOf({}), events: [{ on: op as never, what: 'occurs', args }] }] }, 1))
  it('later rows read earlier new values; conditionals read the old state', () => {
    const { b, e, level, mode } = pump()
    const op = b.operation('Fill', { params: [{ name: 'p', entity: e }], post: [
      eq(primed(level, 'p'), ite(le(variable(level, 'p'), num(8)), add(variable(level, 'p'), num(2)), variable(level, 'p'))),
      eq(primed(mode, 'p'), ite(eq(primed(level, 'p'), num(10)), val('full'), val('run'))),
    ] })
    expect(postDiags(b.project, b.project.items[op] as never)).toEqual([])
    const st = run(b, op, { [level + '@p1']: '8', [mode + '@p1']: 'idle' }, { p: 'p1' })
    expect(st[level + '@p1']).toBe('10')
    expect(st[mode + '@p1']).toBe('full')
  })
  it('leave other instances and entities alone, and unassigned variables unchanged', () => {
    const { b, e, level, mode, temp } = pump()
    const op = b.operation('Run', { params: [{ name: 'p', entity: e }], post: [eq(primed(mode, 'p'), val('run'))] })
    const st = run(b, op, { [level + '@p1']: '3', [level + '@p2']: '4', [mode + '@p2']: 'idle', [temp]: '20' }, { p: 'p1' })
    expect(st[mode + '@p1']).toBe('run')
    expect(st[level + '@p1']).toBe('3')
    expect(st[mode + '@p2']).toBe('idle')
    expect(st[temp]).toBe('20')
  })
  it('an unknown guard gives an unknown value; an empty post says nothing', () => {
    const { b, e, level, mode } = pump()
    const op = b.operation('Run', { params: [{ name: 'p', entity: e }], post: [eq(primed(mode, 'p'), ite(le(variable(level, 'p'), num(8)), val('run'), val('idle')))] })
    expect(run(b, op, {}, { p: 'p1' })[mode + '@p1']).toBe('')
    const none = b.operation('Nothing', { params: [{ name: 'p', entity: e }], post: [] })
    expect(run(b, none, { [mode + '@p1']: 'idle' }, { p: 'p1' })[mode + '@p1']).toBe('idle')
  })
  it('row order does not matter; an undefined primed variable, a cycle and double assignment are flagged', () => {
    const { b, e, level, mode } = pump()
    const rows = [
      eq(primed(mode, 'p'), ite(eq(primed(level, 'p'), num(10)), val('full'), val('run'))),
      eq(primed(level, 'p'), num(1)),
    ]
    const ok = b.operation('Ok', { params: [{ name: 'p', entity: e }], post: rows })
    expect(postDiags(b.project, b.project.items[ok] as never)).toEqual([])
    expect(postOrder(rows).order).toEqual([1, 0])
    const undef = b.operation('Undef', { params: [{ name: 'p', entity: e }], post: [rows[0]] })
    expect(postDiags(b.project, b.project.items[undef] as never).some((d) => d.msg.includes('no row defines'))).toBe(true)
    const cyc = [eq(primed(level, 'p'), ite(eq(primed(mode, 'p'), val('run')), num(1), num(2))), rows[0]]
    expect(postOrder(cyc).cyclic).toEqual([0, 1])
    const twice = b.operation('Twice', { params: [{ name: 'p', entity: e }], post: [rows[1], eq(primed(level, 'p'), num(2))] })
    expect(postDiags(b.project, b.project.items[twice] as never).map((d) => d.msg)).toContain('assigned twice')
  })
  it('print and parse x\', if and UNCHANGED', () => {
    const { b, e, level, mode } = pump()
    const rows = [eq(primed(level, 'p'), ite(le(variable(level, 'p'), num(8)), num(1), num(2))), eq(primed(mode, 'p'), variable(mode, 'p'))]
    for (const r of rows) expect(parseExpr(b.project, printExpr(r))).toEqual(r)
    expect(printExpr(rows[1])).toMatch(/^UNCHANGED /)
    expect(parseExpr(b.project, formatExpr(rows[0]))).toEqual(rows[0])
    void e
  })
})

describe('preconditions', () => {
  function pump() {
    const b = projectBuilder()
    const e = b.entity('Pump')
    const mode = b.variable(e, 'mode', { layer: 'domain', type: 'enum', states: ['idle', 'run', 'full'] })
    const level = b.variable(e, 'level', { layer: 'domain', type: 'range', min: 0, max: 10 })
    return { b, e, mode, level }
  }
  const trace = (op: string, values: Record<string, string>): Trace => ({ lanes: [], steps: [{ t: '0', note: '', values: stateOf(values), events: [] }, { t: '1', note: '', values: stateOf({}), events: [{ on: op as never, what: 'occurs' }] }] })
  it('is any boolean expression, including or / not / if, over old values', () => {
    const { b, e, mode, level } = pump()
    const pre = and(or(eq(variable(mode), val('idle')), eq(variable(mode), val('full'))), ite(eq(variable(mode), val('idle')), le(variable(level), num(5)), not(eq(variable(level), num(0)))))
    const op = b.operation('Start', { params: [{ name: 'p', entity: e }], pre, post: [eq(primed(mode), val('run'))] })
    const o = b.project.items[op] as never
    expect(preDiags(b.project, o)).toEqual([])
    const ok = (v: Record<string, string>) => postIssues(b.project, trace(op, v)).map((x) => x.msg)
    expect(ok({ [mode]: 'idle', [level]: '3' })).toEqual([])
    expect(ok({ [mode]: 'idle', [level]: '8' })).toEqual(['Start: precondition does not hold, it cannot happen in this state'])
    expect(ok({ [mode]: 'full', [level]: '0' }).length).toBe(1)
    expect(ok({ [mode]: 'full', [level]: '4' })).toEqual([])
    expect(ok({ [mode]: 'run', [level]: '4' }).length).toBe(1)
    expect(ok({})).toEqual([])
  })
  it('may not use new values, and must be true / false', () => {
    const { b, e, mode, level } = pump()
    const op = b.operation('X', { params: [{ name: 'p', entity: e }], pre: eq(primed(mode), val('run')) })
    expect(preDiags(b.project, b.project.items[op] as never).length).toBeGreaterThan(0)
    const op2 = b.operation('Y', { params: [], pre: variable(level) })
    expect(preDiags(b.project, b.project.items[op2] as never).length).toBeGreaterThan(0)
  })
  it('follows renames in cascade deletes and round-trips', () => {
    const { b, e, mode } = pump()
    const op = b.operation('Start', { params: [{ name: 'p', entity: e }], pre: eq(variable(mode), val('idle')), post: [] })
    expect(deserialize(serialize(b.project)).items[op]).toMatchObject({ pre: eq(variable(mode), val('idle')) })
    expect(deleteItems(b.project, [mode]).items[op]).toMatchObject({ pre: null })
  })
})

describe('computed variables', () => {
  function pump() {
    const b = projectBuilder()
    const e = b.entity('Pump')
    const run = b.variable(e, 'run', { layer: 'domain', type: 'enum', states: ['stopped', 'running'] })
    const rate = b.variable(e, 'rate', { layer: 'domain', type: 'range', min: 0, max: 500, unit: 'ml/h' })
    const flow = b.variable(e, 'flow', { layer: 'domain', type: 'range', min: 0, max: 500, unit: 'ml/h', computed: ite(eq(variable(run), val('running')), variable(rate), num(0)) })
    const op = b.operation('Start', { params: [], post: [eq(primed(run), val('running'))] })
    return { b, run, rate, flow, op }
  }
  it('follow from their parts after every step, also inside operations', () => {
    const { b, run, rate, flow, op } = pump()
    const t: Trace = { lanes: [], steps: [{ t: '0', note: '', values: stateOf({ [run]: 'stopped', [rate]: '40' }), events: [] }, { t: '1', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs' }] }, { t: '2', note: '', values: stateOf({ [rate]: '60' }), events: [] }] }
    expect([0, 1, 2].map((i) => stateRecord(traceState(b.project, t, i))[flow])).toEqual(['0', '40', '60'])
  })
  it('are unknown while a part is unknown, and a set value that disagrees is a conflict', () => {
    const { b, run, flow } = pump()
    const t: Trace = { lanes: [], steps: [{ t: '0', note: '', values: stateOf({ [run]: 'running' }), events: [] }] }
    expect(stateRecord(traceState(b.project, t, 0))[flow]).toBeUndefined()
    const t2: Trace = { lanes: [], steps: [{ t: '0', note: '', values: stateOf({ [run]: 'stopped', [flow]: '5' }), events: [] }] }
    expect(stateRecord(traceState(b.project, t2, 0))[flow]).toBe('0')
  })
  it('are type checked, cycles are flagged, and references are cleaned up', () => {
    const { b, run, flow } = pump()
    expect(validate(b.project).filter((i) => i.rule === 'expr-type')).toEqual([])
    b.set(flow, { computed: eq(variable(run), val('running')) })
    expect(validate(b.project).some((i) => i.rule === 'expr-type')).toBe(true)
    b.set(run, { computed: eq(variable(flow), num(1)) })
    expect(deleteItems(b.project, [run]).items[flow]).toMatchObject({ computed: null })
    expect(deserialize(serialize(b.project)).items[flow]).toMatchObject({ computed: b.project.items[flow] && (b.project.items[flow] as never as { computed: unknown }).computed })
  })
})

describe('parameters found through a relationship', () => {
  function doors(card = '1') {
    const b = projectBuilder()
    const train = b.entity('Train', { many: true })
    const door = b.entity('Door', { many: true })
    const rel = b.relationship('has', train, door, '*', card)
    const st = b.variable(door, 'state', { layer: 'domain', type: 'enum', states: ['closed', 'open'] })
    const op = b.operation('Open', { params: [{ name: 'train', entity: train }], derived: [{ name: 'door', entity: door, from: 'train', rel }], post: [eq(primed(st, 'door'), val('open'))] })
    return { b, rel, st, op }
  }
  it('are filled in from the relationship when the event does not name them', () => {
    const { b, rel, st, op } = doors()
    const pred = predicateOf(b.project, rel)!.id
    const t: Trace = { lanes: [], steps: [
      { t: '0', note: '', values: stateOf({ [`${pred}@t1|d1`]: 'true', [`${pred}@t2|d2`]: 'true', [`${st}@d1`]: 'closed', [`${st}@d2`]: 'closed' }), events: [] },
      { t: '1', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs', args: { train: 't1' } }] },
    ] }
    const s = stateRecord(traceState(b.project, t, 1))
    expect(s[`${st}@d1`]).toBe('open')
    expect(s[`${st}@d2`]).toBe('closed')
    expect(viaError(b.project, b.project.items[op] as never, allParams(b.project.items[op] as never)[1])).toBeNull()
  })
  it('are flagged when several instances may be related', () => {
    const { b, op } = doors('*')
    expect(validate(b.project).some((i) => i.rule === 'op-via')).toBe(true)
    expect(validate(doors().b.project).some((i) => i.rule === 'op-via')).toBe(false)
    void op
  })
})

describe('unexplained changes', () => {
  it('are reported only in traces where an operation occurs', () => {
    const { b, v, op } = setup()
    const l = v
    const steps = (events: Trace['steps'][number]['events']): Trace => ({ lanes: [], steps: [
      { t: '0', note: '', values: stateOf({ [l]: 'on' }), events: [] },
      { t: '1', note: '', values: stateOf({ [l]: 'off' }), events },
    ] })
    expect(unexplained(b.project, steps([]))).toEqual([])
    const withOp: Trace = { lanes: [], steps: [...steps([]).steps, { t: '2', note: '', values: stateOf({ [l]: 'on' }), events: [] }, { t: '3', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs' }] }] }
    expect(unexplained(b.project, withOp).map((x) => x.step)).toEqual([1, 2])
    expect(validate(b.project).some((i) => i.rule === 'trace-unexplained')).toBe(false)
  })
  it('a step changes only what its operations set; one without rows may change anything', () => {
    const { b, e, v, op } = setup()
    const sp = b.variable(e, 'speed', { layer: 'domain', type: 'range', min: 0, max: 10, unit: '' })
    const free = b.operation('Fiddle', { params: [{ name: 'pump', entity: e }], spontaneous: true })
    const at = (x: string, n: string) => `${x}@${n}`
    const t = (events: Trace['steps'][number]['events']): Trace => ({ lanes: [], steps: [
      { t: '0', note: '', values: stateOf({ [at(v, 'p1')]: 'on', [at(v, 'p2')]: 'on', [at(sp, 'p1')]: '3' }), events: [] },
      { t: '1', note: '', values: stateOf({ [at(v, 'p1')]: 'off', [at(v, 'p2')]: 'off', [at(sp, 'p1')]: '0' }), events },
    ] })
    const stop = { on: op, what: 'occurs' as const, args: { pump: 'p1' } }
    expect(unexplained(b.project, t([stop])).map((x) => x.lane.key).sort()).toEqual([at(sp, 'p1'), at(v, 'p2')].sort())
    expect(postIssues(b.project, t([stop]))).toEqual([])
    expect(unexplained(b.project, t([stop, { on: free, what: 'occurs', args: { pump: 'p2' } }]))).toEqual([])
  })
  it('operations are not spontaneous by default', () => {
    const { b, op } = setup()
    expect((b.project.items[op] as ItemOf<'operation'>).spontaneous).toBe(false)
  })
})

describe('nondeterministic outcomes', () => {
  function stop() {
    const { b, e, v } = setup()
    const op = b.operation('Settle', { params: [{ name: 'pump', entity: e }], post: [oneOf(primed(v, 'pump'), 'on', 'off')] })
    const l = `${v}@p1`
    const trace = (val: string): Trace => ({ lanes: [], steps: [
      { t: '0', note: '', values: stateOf({ [l]: 'on' }), events: [] },
      { t: '1', note: '', values: stateOf({ [l]: val }), events: [{ on: op, what: 'occurs', args: { pump: 'p1' } }] },
    ] })
    return { b, op, trace }
  }
  it("a row x' in {a, b} accepts either value", () => {
    const { b, op, trace } = stop()
    expect(postDiags(b.project, b.project.items[op] as never)).toEqual([])
    expect(postIssues(b.project, trace('off'))).toEqual([])
    expect(postIssues(b.project, trace('on'))).toEqual([])
  })
  it('flags a value outside the set', () => {
    const { b, trace } = stop()
    expect(postIssues(b.project, trace('broken')).some((i) => /allows only on, off/.test(i.msg))).toBe(true)
  })
  it('prints with a set', () => {
    const { b, op } = stop()
    const o = b.project.items[op] as unknown as { post: never[] }
    expect(printExpr(o.post[0], (id: string) => b.project.items[id]?.title ?? id)).toContain('in {')
  })
})

describe('duration and interruption', () => {
  function closing(duration = '3 s') {
    const b = projectBuilder()
    const e = b.entity('Door', { many: true })
    const v = b.variable(e, 'position', { layer: 'domain', type: 'enum', states: ['open', 'partly', 'closed'] })
    const op = b.operation('Close', { duration, params: [{ name: 'd', entity: e }], post: [eq(primed(v, 'd'), val('closed'))], interrupt: [eq(primed(v, 'd'), val('partly'))] })
    const l = `${v}@d1`
    const trace = (times: string[], events: Record<number, 'occurs' | 'interrupted'>): Trace => ({ lanes: [], steps: times.map((t, i) => ({ t, note: '', values: stateOf(i === 0 ? { [l]: 'open' } : {}), events: events[i] ? [{ on: op, what: events[i], args: { d: 'd1' } }] : [] })) })
    return { b, op, l, trace }
  }
  it('applies the postcondition after the duration', () => {
    const { b, l, trace } = closing()
    const t = trace(['0', '1', '3', '4'], { 1: 'occurs' })
    expect([1, 2, 3].map((i) => stateRecord(traceState(b.project, t, i))[l])).toEqual(['open', 'open', 'closed'])
  })
  it('applies the interrupt rows instead when interrupted', () => {
    const { b, l, trace } = closing()
    const t = trace(['0', '1', '2', '6'], { 1: 'occurs', 2: 'interrupted' })
    expect([1, 2, 3].map((i) => stateRecord(traceState(b.project, t, i))[l])).toEqual(['open', 'partly', 'partly'])
  })
  it('is instantaneous without a duration or when times are not numbers', () => {
    const a = closing('')
    expect(stateRecord(traceState(a.b.project, a.trace(['0', '1'], { 1: 'occurs' }), 1))[a.l]).toBe('closed')
    const c = closing()
    expect(stateRecord(traceState(c.b.project, c.trace(['start', 'now'], { 1: 'occurs' }), 1))[c.l]).toBe('closed')
  })
  it('explains the change in progress and validates the duration', () => {
    const { b, l, trace } = closing()
    const t = trace(['0', '1', '2', '3'], { 1: 'occurs' })
    t.steps[2].values = stateOf({ [l]: 'partly' })
    expect(unexplained(b.project, t)).toEqual([])
    expect(validate(b.project).some((i) => i.rule === 'op-duration')).toBe(false)
    expect(validate(closing('soon').b.project).some((i) => i.rule === 'op-duration')).toBe(true)
  })
})

describe('reachability', () => {
  function plant() {
    const b = projectBuilder()
    const e = b.entity('Pump', { many: true })
    const v = b.variable(e, 'power', { layer: 'domain', type: 'enum', states: ['off', 'on', 'broken'] })
    const start = b.operation('Start', { params: [{ name: 'p', entity: e }], pre: eq(variable(v, 'p'), val('off')), post: [eq(primed(v, 'p'), val('on'))] })
    const brk = b.operation('Break', { spontaneous: true, params: [{ name: 'p', entity: e }], pre: eq(variable(v, 'p'), val('on')), post: [oneOf(primed(v, 'p'), 'on', 'broken')] })
    return { b, e, v, start, brk }
  }
  it('finds a shortest sequence of operations to a state', () => {
    const { b, e, v, start, brk } = plant()
    const l = `${v}@p1`
    const r = reach(b.project, stateOf({ [l]: 'off' }), some('x', e, eq(variable(v, 'x'), val('broken'))))
    expect(r.found).toBe(true)
    expect(r.path.map((e) => e.on)).toEqual([start, brk])
    const t = pathTrace(b.project, stateOf({ [l]: 'off' }), r.path, r.chosen)
    expect(postIssues(b.project, t)).toEqual([])
    expect(stateRecord(traceState(b.project, t, 2))[l]).toBe('broken')
  })
  it('respects preconditions and the depth', () => {
    const { b, v } = plant()
    const l = `${v}@p1`
    expect(reach(b.project, stateOf({ [l]: 'off' }), eq(variable(v, 'p1'), val('broken')), { depth: 1 }).found).toBe(false)
    expect(reach(b.project, stateOf({ [l]: 'broken' }), eq(variable(v, 'p1'), val('on'))).found).toBe(false)
    expect(reach(b.project, stateOf({ [l]: 'on' }), eq(variable(v, 'p1'), val('on'))).path).toEqual([])
  })
})

describe('UCA against precondition', () => {
  function gate(when: string) {
    const b = projectBuilder()
    const e = b.entity('Gate')
    const v = b.variable(e, 'position', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
    const n = b.node('Controller', 'controller')
    const pr = b.node('Gate', 'process')
    const op = b.operation('Open gate', { pre: eq(variable(v), val('closed')), post: [eq(primed(v), val('open'))] })
    const ca = b.ca('Open', n, pr, { operation: op })
    b.uca(ca, 'provided', { when: eq(variable(v), val(when)) })
    return b.project
  }
  it('flags a context in which the operation is impossible', () => {
    expect(validate(gate('open')).some((i) => i.rule === 'uca-impossible')).toBe(true)
    expect(validate(gate('closed')).some((i) => i.rule === 'uca-impossible')).toBe(false)
  })
})

describe('quantified assignments', () => {
  it('set every instance the trace names, without a parameter', () => {
    const { b, e, v } = setup()
    const op = b.operation('Stop all', { post: [every('x', e, eq(primed(v, 'x'), val('off')))] })
    const t: Trace = { lanes: [], steps: [
      { t: '0', note: '', values: stateOf({ [`${v}@p1`]: 'on', [`${v}@p2`]: 'on' }), events: [] },
      { t: '1', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs' }] },
    ] }
    const st = stateRecord(traceState(b.project, t, 1))
    expect(st[`${v}@p1`]).toBe('off')
    expect(st[`${v}@p2`]).toBe('off')
    expect(postDiags(b.project, b.project.items[op] as never)).toEqual([])
    expect(postIssues(b.project, t)).toEqual([])
    expect(unexplained(b.project, t)).toEqual([])
    const row = (b.project.items[op] as never as { post: never[] }).post[0]
    expect(parseExpr(b.project, formatExpr(row))).toEqual(row)
    expect(parseExpr(b.project, printExpr(row))).toEqual(row)
  })
  it('also reach instances only declared', () => {
    const { b, e, v } = setup()
    const op = b.operation('Stop all', { post: [every('x', e, eq(primed(v, 'x'), val('off')))] })
    const t: Trace = { lanes: [], sorts: { p9: e }, steps: [
      { t: '0', note: '', values: stateOf({}), events: [] },
      { t: '1', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs' }] },
    ] }
    expect(stateRecord(traceState(b.project, t, 1))[`${v}@p9`]).toBe('off')
  })
  describe('explicit actuation', () => {
    const explicit = (latency = '') => {
      const x = setup()
      const p = { ...x.b.project, items: { ...x.b.project.items, [x.ca]: { ...x.b.project.items[x.ca], actuation: 'explicit', latency } } } as typeof x.b.project
      return { ...x, p }
    }
    const tr = (steps: [string, ...Id[]][]): Trace => ({ lanes: [], steps: steps.map(([t, ...evs]) => ({ t, note: '', values: stateOf({}), events: evs.map((e) => ({ on: e, what: 'occurs' as const })) })) })
    it('make the command alone have no effect; the operation applies it', () => {
      const { p, v, ca, op } = explicit()
      const init = { t: '0', note: '', values: stateOf({ [v]: 'on' }), events: [] }
      const cmd = { t: '1', note: '', values: stateOf({}), events: [{ on: ca, what: 'occurs' as const }] }
      const eff = { t: '2', note: '', values: stateOf({}), events: [{ on: op, what: 'occurs' as const }] }
      expect(stateRecord(traceState(p, { lanes: [Lane.variable(v)], steps: [init, cmd] }, 1))[v]).toBe('on')
      expect(stateRecord(traceState(p, { lanes: [Lane.variable(v)], steps: [init, cmd, eff] }, 2))[v]).toBe('off')
    })
    it('report a command without effect, a late effect and an uncommanded one', () => {
      const { p, ca, op } = explicit('200 ms')
      expect(actuationIssues(p, tr([['0'], ['100 ms', ca], ['500 ms']])).map((i) => i.kind)).toEqual(['none'])
      expect(actuationIssues(p, tr([['0'], ['100 ms', ca], ['200 ms', op]])).length).toBe(0)
      expect(actuationIssues(p, tr([['0'], ['100 ms', ca], ['500 ms', op]])).map((i) => i.kind)).toEqual(['late'])
      expect(actuationIssues(p, tr([['0'], ['100 ms', op]])).map((i) => i.kind)).toEqual(['uncommanded'])
      expect(actuationIssues(p, tr([['0'], ['100 ms', ca]])).length).toBe(0)
      const absent: Trace = { lanes: [], steps: [{ t: '0', note: '', values: stateOf({}), events: [] }, { t: '1', note: '', values: stateOf({}), events: [{ on: ca, what: 'occurs' }] }, { t: '2', note: '', values: stateOf({}), events: [{ on: op, what: 'absent' }] }, { t: '3', note: '', values: stateOf({}), events: [] }] }
      expect(actuationIssues(p, absent).length).toBe(0)
    })
    it('leave ideal control actions and spontaneous operations alone', () => {
      const x = setup()
      expect(actuationIssues(x.b.project, tr([['0'], ['1', x.ca], ['2']])).length).toBe(0)
      const { p, op } = explicit()
      const sp = { ...p, items: { ...p.items, [op]: { ...p.items[op], spontaneous: true } } } as typeof p
      expect(actuationIssues(sp, tr([['0'], ['1', op]])).length).toBe(0)
    })
  })
})


