import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/build'
import { and, eq, every, ge, is, isNot, le, num, or, some, val, variable, inWords, not, between, gt, lt, cmp, add } from '../core/expr'
import { satisfiable } from './smtSolve'
import { lower } from './smt'

function setup() {
  const b = projectBuilder()
  const door = b.add('entity', { title: 'Door', many: true })
  const train = b.add('entity', { title: 'Train' })
  const pos = b.add('variable', { layer: 'domain', parent: door, title: 'position', type: 'enum', states: ['open', 'closed'] })
  const moving = b.add('variable', { layer: 'domain', parent: train, title: 'moving', type: 'boolean' })
  const speed = b.add('variable', { layer: 'domain', parent: train, title: 'speed', type: 'range', min: 0, max: 100, unit: 'km/h' })
  const size = b.add('variable', { layer: 'domain', parent: train, title: 'size', type: 'enum', states: ['s', 'm', 'l'], ordered: true })
  return { b, door, train, pos, moving, speed, size }
}
const sat = (s: Awaited<ReturnType<typeof satisfiable>>) => s.status

describe('SMT lowering and solving', () => {
  it('finds contradictions and models', async () => {
    const { b, moving, speed, size, pos, door } = setup()
    const p = b.project
    const ctx = { p }
    const run = (e: Parameters<typeof satisfiable>[1][0]['expr']) => satisfiable(p, [{ expr: e, ctx }])
    expect(sat(await run(and(is(moving, 'true'), is(moving, 'false'))))).toBe('unsat')
    expect(sat(await run(and(gt(variable(speed), num(120)))))).toBe('unsat') // outside the range
    const r = await run(and(is(moving, 'true'), ge(variable(speed), num(50))))
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.witness.find((w) => w.label === 'moving')?.value).toBe('true')
    expect(sat(await run(and(gt(variable(size), val('m')), lt(variable(size), val('l')))))).toBe('unsat') // ordered enum
    expect(sat(await run(and(gt(variable(size), val('s')), lt(variable(size), val('l')))))).toBe('sat')
    expect(sat(await run(between(variable(speed), num(10), num(5))))).toBe('unsat')
    // instances: one door open, none open
    const someOpen = some('d', door, is(pos, 'open', 'd')), noneOpen = every('d', door, is(pos, 'closed', 'd'))
    expect(sat(await run(and(someOpen, noneOpen)))).toBe('unsat')
    expect(sat(await run(or(someOpen, noneOpen)))).toBe('sat')
    expect(sat(await run(not(or(someOpen, noneOpen))))).toBe('unsat')
  })
  it('keeps the domain rules: computed and refined variables', async () => {
    const { b, moving, speed } = setup()
    const train = b.project.items[moving].parent as never
    const stopped = b.add('variable', { layer: 'domain', parent: train, title: 'stopped', type: 'boolean', computed: eq(variable(speed), num(0)) })
    const state = b.add('variable', { layer: 'domain', parent: train, title: 'state', type: 'enum', states: ['fast', 'slow', 'still'], rules: [{ state: 'fast', when: ge(variable(speed), num(60)) }, { state: 'still', when: eq(variable(speed), num(0)) }], otherwise: 'slow' })
    const p = b.project, ctx = { p }
    const run = (e: Parameters<typeof satisfiable>[1][0]['expr']) => satisfiable(p, [{ expr: e, ctx }])
    expect(sat(await run(and(is(stopped, 'true'), ge(variable(speed), num(1)))))).toBe('unsat')
    expect(sat(await run(and(is(state, 'slow'), ge(variable(speed), num(60)))))).toBe('unsat')
    expect(sat(await run(and(is(state, 'slow'), ge(variable(speed), num(10)), le(variable(speed), num(20)))))).toBe('sat')
    expect(sat(await run(and(is(state, 'still'), isNot(stopped, 'true'))))).toBe('unsat')
  })
  it('reports what it cannot lower, and words are free booleans', async () => {
    const { b } = setup()
    const p = b.project
    const r = await satisfiable(p, [{ expr: { k: 'hole' }, ctx: { p } }])
    expect(r.status).toBe('unknown')
    expect(sat(await satisfiable(p, [{ expr: and(inWords('door jammed'), not(inWords('door jammed'))), ctx: { p } }]))).toBe('unsat')
    expect(sat(await satisfiable(p, [{ expr: inWords('door jammed'), ctx: { p } }]))).toBe('sat')
    expect(lower(p, [{ expr: cmp('<', add(num(1), num(2)), num(2)), ctx: { p } }]).smt).toContain('assert')
  })
})

import { smtIssues } from './smtIssues'
import { loadExample } from '../examples/examples'
import { itemsOfKind } from '../core/tree'
import { varsOf } from '../lang/atoms'
import { updateItem } from '../core/ops'

describe('SMT on the examples', () => {
  it.each(['pub-train-door', 'pub-aeb', 'hb-autohold', 'crossing'])('%s: every formal condition is lowered, none is flagged', async (id) => {
    const p = loadExample(id)
    const conds = [...itemsOfKind(p, 'uca'), ...itemsOfKind(p, 'hazard')].flatMap((i) => (i.when ? [i.when] : []))
    const st = await Promise.all(conds.map((when) => satisfiable(p, [{ expr: when, ctx: { p } }])))
    const tally = Object.fromEntries(['sat', 'unsat', 'unknown'].map((k) => [k, st.filter((x) => x.status === k).length]))
    console.log(id, conds.length, tally, st.flatMap((x) => (x.status === 'unknown' ? [x.reason] : [])).slice(0, 3))
    expect(tally.unsat).toBe(0)
    expect((await smtIssues(p)).filter((i) => !['op-hazard', 'uca-gap', 'uca-dilemma', 'uca-redundant', 'hazard-refine', 'hazard-path', 'hazard-initial', 'law-preserved', 'law-inconsistent'].includes(i.rule!))).toEqual([])
  }, 60000)
  it('flags a UCA context made contradictory', async () => {
    const p = loadExample('pub-train-door')
    const u = itemsOfKind(p, 'uca').find((x) => x.when && varsOf(x.when).length)!
    const bad = updateItem(p, u.id, { when: and(u.when!, not(u.when!)) })
    expect((await smtIssues(bad)).map((i) => i.rule)).toContain('cond-unsat')
  })
})

it('the smt-flawed example yields cond-unsat findings', async () => {
  const f = await smtIssues(loadExample('smt-flawed'))
  expect(f.filter((i) => i.rule === 'cond-unsat').length).toBeGreaterThanOrEqual(1)
}, 60000)

it('uca-gap: a provided action that can lead to a hazard in an uncovered context gets a draft UCA', async () => {
  const f = (await smtIssues(loadExample('crossing'))).filter((i) => i.rule === 'uca-gap')
  expect(f.length).toBeGreaterThan(0)
  expect(f[0].draft?.ca).toBeTruthy()
  expect(f.some((i) => JSON.stringify(i.draft?.when).includes('"k":"quant"'))).toBe(true)
}, 120000)

it('names the conflicting conjuncts of a condition that can never hold', async () => {
  const f = await smtIssues(loadExample('smt-flawed'))
  const m = f.filter((i) => i.rule === 'cond-unsat').map((i) => i.message)
  expect(m.some((x) => /cannot hold together|can never hold \(|“/.test(x))).toBe(true)
})

describe('UCA pair checks', () => {
  function pairs() {
    const b = projectBuilder()
    const e = b.add('entity', { title: 'Pump' })
    const flow = b.add('variable', { layer: 'domain', parent: e, title: 'flow', type: 'range', min: 0, max: 10 })
    const on = b.add('variable', { layer: 'domain', parent: e, title: 'power', type: 'boolean' })
    const n = b.add('node', { title: 'Nurse', role: 'controller' }), pr = b.add('node', { title: 'Patient', role: 'process' })
    const ca = b.add('ca', { from: n, to: pr, title: 'Stop' })
    return { b, ca, flow, on }
  }
  it('flags a dilemma when provided and not-provided contexts overlap', async () => {
    const { b, ca, flow, on } = pairs()
    b.add('uca', { ca, guide: 'provided', when: gt(variable(flow), num(5)) })
    b.add('uca', { ca, guide: 'not-provided', when: is(on, 'true') })
    expect((await smtIssues(b.project)).filter((i) => i.rule === 'uca-dilemma')).toHaveLength(1)
  })
  it('no dilemma when the contexts are disjoint', async () => {
    const { b, ca, flow } = pairs()
    b.add('uca', { ca, guide: 'provided', when: gt(variable(flow), num(5)) })
    b.add('uca', { ca, guide: 'not-provided', when: lt(variable(flow), num(3)) })
    expect((await smtIssues(b.project)).filter((i) => i.rule === 'uca-dilemma')).toHaveLength(0)
  })
  it('flags a context included in another of the same guide word', async () => {
    const { b, ca, flow } = pairs()
    const wide = b.add('uca', { ca, guide: 'provided', when: gt(variable(flow), num(2)) })
    const narrow = b.add('uca', { ca, guide: 'provided', when: gt(variable(flow), num(5)) })
    const f = (await smtIssues(b.project)).filter((i) => i.rule === 'uca-redundant')
    expect(f.map((i) => i.item)).toEqual([narrow])
    expect(f[0].related).toEqual([wide])
  })
})

it('hazard-refine: a sub-hazard whose condition escapes its parent is flagged', async () => {
  const b = projectBuilder()
  const e = b.add('entity', { title: 'Pump' })
  const flow = b.add('variable', { layer: 'domain', parent: e, title: 'flow', type: 'range', min: 0, max: 10 })
  const par = b.add('hazard', { title: 'Too much', when: gt(variable(flow), num(5)) })
  const ok = b.add('hazard', { title: 'Way too much', parent: par, when: gt(variable(flow), num(8)) })
  const bad = b.add('hazard', { title: 'Some', parent: par, when: gt(variable(flow), num(3)) })
  const f = (await smtIssues(b.project)).filter((i) => i.rule === 'hazard-refine')
  expect(f.map((i) => i.item)).toEqual([bad])
  expect(f.some((i) => i.item === ok)).toBe(false)
})

it('hazard-incomplete: sub-hazards that leave a state of the parent uncovered are flagged', async () => {
  const b = projectBuilder()
  const e = b.add('entity', { title: 'Pump' })
  const flow = b.add('variable', { layer: 'domain', parent: e, title: 'flow', type: 'range', min: 0, max: 10 })
  const par = b.add('hazard', { title: 'Too much', when: gt(variable(flow), num(5)) })
  b.add('hazard', { title: 'Way too much', parent: par, when: gt(variable(flow), num(8)) })
  expect((await smtIssues(b.project)).filter((i) => i.rule === 'hazard-incomplete').map((i) => i.item)).toEqual([par])
  b.add('hazard', { title: 'Somewhat too much', parent: par, when: and(gt(variable(flow), num(5)), le(variable(flow), num(8))) })
  expect((await smtIssues(b.project)).filter((i) => i.rule === 'hazard-incomplete')).toEqual([])
})

it('contextStep: a trace step in which the UCA context holds', async () => {
  const { contextStep } = await import('./smtTrace')
  const { contextHolds, traceState } = await import('../formal/traces')
  const { laneAt } = await import('../core/variables')
  const p0 = loadExample('crossing')
  const s = itemsOfKind(p0, 'scenario').find((x) => x.scenarioType === 'uca' && itemsOfKind(p0, 'uca').find((u) => u.id === x.uca)?.when)
  const u = itemsOfKind(p0, 'uca').find((x) => x.when)!
  const sc = s ?? ({ scenarioType: 'uca', uca: u.id, cause: 'control-algorithm', trace: { lanes: [], steps: [] } } as never)
  const r = await contextStep(p0, sc, { lanes: [], steps: [] })
  expect(r.status).toBe('found')
  if (r.status !== 'found') return
  const ucaItem = p0.items[(sc as { uca: string }).uca] as typeof u
  const lanes = Object.keys(r.step.values) as ReturnType<typeof laneAt>[]
  const t = { lanes, steps: [r.step] }
  expect(contextHolds(p0, ucaItem, traceState(p0, t, 0))).toBe(true)
}, 60000)

it('op-hazard suggests a guard that the solver confirms', async () => {
  const { primed } = await import('../core/expr')
  const b = projectBuilder()
  const e = b.add('entity', { title: 'Pump' })
  const on = b.add('variable', { layer: 'domain', parent: e, title: 'power', type: 'boolean' })
  const flow = b.add('variable', { layer: 'domain', parent: e, title: 'flow', type: 'range', min: 0, max: 10 })
  b.add('hazard', { title: 'Overflow', when: and(is(on, 'true'), gt(variable(flow), num(5))) })
  const op = b.add('operation', { title: 'Start', post: [eq(primed(on), val('true'))] })
  const f = (await smtIssues(b.project)).filter((i) => i.rule === 'op-hazard')
  expect(f).toHaveLength(1)
  expect(f[0].guard).toBeTruthy()
  // with the guard added to the precondition, the finding is gone
  const fixed = updateItem(b.project, op, { pre: f[0].guard! })
  expect((await smtIssues(fixed)).filter((i) => i.rule === 'op-hazard')).toHaveLength(0)
})

it('op-hazard: an operation on a named instance can break a hazard quantified over its entity', async () => {
  const { primed } = await import('../core/expr')
  const b = projectBuilder()
  const e = b.add('entity', { title: 'Order', many: true })
  const paid = b.add('variable', { layer: 'domain', parent: e, title: 'paid', type: 'boolean' })
  b.add('hazard', { title: 'Paid order', when: some('o', e, is(paid, 'true', 'o')) })
  b.add('operation', { title: 'Pay', params: [{ name: 'order', entity: e }], post: [eq(primed(paid, 'order'), val('true'))] })
  expect((await smtIssues(b.project)).filter((i) => i.rule === 'op-hazard')).toHaveLength(1)
})

it('e-shop example: the solver finds gaps, and no UCA contexts overlap', async () => {
  const f = await smtIssues(loadExample('eshop'))
  expect(f.some((i) => i.rule === 'uca-gap')).toBe(true)
  expect(f.filter((i) => i.severity === 'warning')).toEqual([])
}, 120000)

describe('domain laws and initial condition', () => {
  async function pump() {
    const { primed } = await import('../core/expr')
    const b = projectBuilder()
    const e = b.add('entity', { title: 'Pump' })
    const on = b.add('variable', { layer: 'domain', parent: e, title: 'power', type: 'boolean' })
    const flow = b.add('variable', { layer: 'domain', parent: e, title: 'flow', type: 'range', min: 0, max: 10 })
    const law = b.add('assumption', { title: 'No flow without power', role: 'invariant', when: or(le(variable(flow), num(0)), is(on, 'true')) })
    return { b, on, flow, law, primed }
  }
  it('a condition that contradicts a law can never hold, and the message cites the law', async () => {
    const { b, on, flow } = await pump()
    b.add('hazard', { title: 'Flow while off', when: and(gt(variable(flow), num(5)), is(on, 'false')) })
    const f = (await smtIssues(b.project)).filter((i) => i.rule === 'cond-unsat')
    expect(f).toHaveLength(1)
    expect(f[0].message).toMatch(/A-1/)
    expect((await smtIssues(b.project, { laws: false })).filter((i) => i.rule === 'cond-unsat')).toHaveLength(0)
  })
  it('flags laws that contradict each other', async () => {
    const { b, on } = await pump()
    b.add('assumption', { title: 'Always off', role: 'invariant', when: is(on, 'false') })
    b.add('assumption', { title: 'Always on', role: 'invariant', when: is(on, 'true') })
    expect((await smtIssues(b.project)).filter((i) => i.rule === 'law-inconsistent').length).toBeGreaterThan(0)
  })
  it('flags an operation that breaks a law', async () => {
    const { b, on, primed } = await pump()
    b.add('operation', { title: 'Stop', post: [eq(primed(on), val('false'))] })
    expect((await smtIssues(b.project)).filter((i) => i.rule === 'law-preserved')).toHaveLength(1)
  })
  it('finds a hazard path from the initial condition, shortest first', async () => {
    const { b, on, flow, primed } = await pump()
    b.add('assumption', { title: 'Starts idle', role: 'initial', when: and(is(on, 'false'), eq(variable(flow), num(0))) })
    b.add('hazard', { title: 'Too much flow', when: gt(variable(flow), num(5)) })
    const start = b.add('operation', { title: 'Start', post: [eq(primed(on), val('true'))] })
    const fill = b.add('operation', { title: 'Fill', pre: is(on, 'true'), post: [eq(primed(flow), num(8))] })
    const f = await smtIssues(b.project)
    expect(f.filter((i) => i.rule === 'hazard-initial')).toHaveLength(0)
    const path = f.filter((i) => i.rule === 'hazard-path')
    expect(path).toHaveLength(1)
    expect(path[0].related).toEqual([start, fill])
  }, 60000)
  it('flags a hazard that holds initially', async () => {
    const { b, flow } = await pump()
    b.add('assumption', { title: 'Starts full', role: 'initial', when: eq(variable(flow), num(9)) })
    b.add('hazard', { title: 'Too much flow', when: gt(variable(flow), num(5)) })
    expect((await smtIssues(b.project)).filter((i) => i.rule === 'hazard-initial')).toHaveLength(1)
  })
})
