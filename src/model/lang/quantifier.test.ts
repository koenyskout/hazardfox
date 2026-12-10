import { describe, expect, it } from 'vitest'
import { emptyProject } from '../project/create'
import { relEnds } from '../domain/relationship'
import { createItem, deleteItems, updateItem } from '../project/edit'
import { and, every, gt, inWords, is, nameRef, ne, none, some, val, variable } from '../expr/build'
import { printExpr } from './text/print'
import { parseExpr } from './text/parse'
import type { Expr } from '../expr/ast'
import { addSignal, beliefsAbout, signalsOf, updatedBy, updates } from '../stpa/processModel'
import { isMany } from '../domain/relations'
import { say } from './text/sentence'
import { varsOf } from './literals'
import { deserialize, serialize } from '../project/serialize'
import { diagnose } from '../simulation/diagnosis'
import { replay } from '../simulation/replay'
import { draftTrace } from '../simulation/traceDraft'
import { emptyUniverses } from '../simulation/traceChecks'
import { laneInstanceIssues } from '../simulation/lanes'
import { instanceSorts, stateEnv, whenHolds } from '../simulation/env'
import { generateUcaText } from '../uca/ucaText'
import { computeLabels } from '../project/labels'
import { validate } from '../validation/validate'
import { Lane, stateOf } from '../trace/lane'
import { mention } from '../base/mention'
import { refsOf } from '../project/refs'
import type { Id } from '../base/ids'
import type { Project } from '../project/item'
import type { Scenario } from '../stpa/scenario'



function setup() {
  let p = emptyProject()
  const add = <K extends 'hazard' | 'entity' | 'feedback' | 'relationship' | 'variable' | 'node' | 'ca' | 'uca'>(k: K, patch: object) => { const r = createItem(p, k, patch as never); p = r.project; return r.id }
  const train = add('entity', { title: 'Train' })
  const station = add('entity', { title: 'Station' })
  const speed = add('variable', { layer: 'domain', parent: train, title: 'speed', type: 'range', min: 0, max: 100 })
  const rel = add('relationship', { title: 'at', ends: relEnds(train, station, '*', '1') })
  return { get p() { return p }, set p(x: Project) { p = x }, add, train, station, speed, rel }
}

const zero = (v: Id<'variable'>, ...at: string[]) => is(v, '0', ...at)
const txt = (p: Project, e: Expr) => say(p, e)
const predOf = (s: ReturnType<typeof setup>, rel: Id) => Object.values(s.p.items).find((i) => i.kind === 'variable' && i.parent === rel)!.id as Id<'variable'>

describe('instance quantification', () => {
  it('defaults to a single instance: nothing changes', () => {
    const s = setup()
    expect(isMany(s.p, s.p.items[s.speed] as never)).toBe(false)
    expect(txt(s.p, zero(s.speed))).toBe('speed is 0')
  })
  it('reads quantified conditions as sentences', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    expect(txt(s.p, every('t1', s.train, zero(s.speed, 't1')))).toBe('every Train t1: speed of t1 is 0')
    expect(txt(s.p, none('t1', s.train, zero(s.speed, 't1')))).toBe('no Train t1: speed of t1 is 0')
    expect(txt(s.p, some('t1', s.train, zero(s.speed, 't1')))).toBe('some Train t1: speed of t1 is 0')
    const pred = predOf(s, s.rel)
    expect(txt(s.p, none('t1', s.train, is(pred, 'true', 't1')))).toBe('no Train t1: t1 at Station')
    const uca = s.add('uca', { when: every('t1', s.train, zero(s.speed, 't1')) })
    expect(generateUcaText(s.p, computeLabels(s.p), s.p.items[uca] as never)).toContain('when every Train t1: speed of t1 is 0')
  })
  it('none flips a trace value', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    const get = stateEnv(s.p, stateOf({ [`${s.speed}@a`]: '0' }))
    const w = (q: 'some' | 'none') => (q === 'some' ? some : none)('t1', s.train, zero(s.speed, 't1'))
    expect(whenHolds(s.p, w('some'), get)).toBe(true)
    expect(whenHolds(s.p, w('none'), get)).toBe(false)
    expect(whenHolds(s.p, w('none'), stateEnv(s.p, stateOf({})))).toBe(true)
  })
  it('round-trips and plain projects carry no quantifier data', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    const u = s.add('uca', { when: every('t1', s.train, zero(s.speed, 't1')) })
    const q = deserialize(serialize(s.p))
    expect((q.items[s.train] as { many?: boolean }).many).toBe(true)
    expect((q.items[u] as { when: unknown }).when).toEqual((s.p.items[u] as { when: unknown }).when)
    const plain = setup()
    expect(serialize(plain.p)).not.toContain('"many": true')
    expect(serialize(plain.p)).not.toContain('quant')
  })
  it('evaluates every-train / some-crossing by nesting the quantifiers', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    const crossing = s.add('entity', { title: 'Crossing', many: true })
    const appr = s.add('relationship', { title: 'approaches', ends: relEnds(s.train, crossing, '*', '*') })
    const pred = predOf(s, appr)
    const open = s.add('variable', { layer: 'domain', parent: crossing, title: 'open', type: 'boolean' })
    const w = every('t1', s.train, some('c1', crossing, and(is(pred, 'true', 't1', 'c1'), is(open, 'true', 'c1'))))
    const lane = (t: string, c: string) => `${pred}@${t}|${c}`
    const holds = (v: Record<string, string>) => whenHolds(s.p, w, stateEnv(s.p, stateOf(v)))
    expect(holds({ [lane('t1', 'c1')]: 'true', [lane('t2', 'c1')]: 'true', [`${open}@c1`]: 'true' })).toBe(true)
    expect(holds({ [lane('t1', 'c1')]: 'true', [lane('t1', 'c2')]: 'false', [lane('t2', 'c1')]: 'false', [lane('t2', 'c2')]: 'true', [`${open}@c1`]: 'true', [`${open}@c2`]: 'false' })).toBe(false)
    expect(holds({ [lane('t1', 'c1')]: 'true', [lane('t1', 'c2')]: 'false', [lane('t2', 'c2')]: 'true', [`${open}@c1`]: 'true', [`${open}@c2`]: 'true' })).toBe(true)
  })
  it('two bound names may stand for the same instance, unless the condition says they differ', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    const w = some('t1', s.train, some('t2', s.train, and(zero(s.speed, 't1'), zero(s.speed, 't2'))))
    const two = some('t1', s.train, some('t2', s.train, and(ne(nameRef('t1'), nameRef('t2')), zero(s.speed, 't1'), zero(s.speed, 't2'))))
    expect(whenHolds(s.p, w, stateEnv(s.p, stateOf({})))).toBe(false)
    expect(whenHolds(s.p, w, stateEnv(s.p, stateOf({ [`${s.speed}@a`]: '0' })))).toBe(true)
    expect(whenHolds(s.p, two, stateEnv(s.p, stateOf({ [`${s.speed}@a`]: '0' })))).toBe(false)
    expect(whenHolds(s.p, two, stateEnv(s.p, stateOf({ [`${s.speed}@a`]: '0', [`${s.speed}@b`]: '0' })))).toBe(true)
    // parse: "distinct" is shorthand for the inequalities
    expect(printExpr(two)).toMatch(/^some distinct t1, t2 in /)
    expect(parseExpr(s.p, printExpr(two))).toEqual(two)
  })
  it('a named instance can be used again, in a comparison with another variable', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    const crossing = s.add('entity', { title: 'Crossing' })
    const min = s.add('variable', { layer: 'domain', parent: crossing, title: 'minimum speed', type: 'range', min: 0, max: 100 })
    const appr = s.add('relationship', { title: 'approaches', ends: relEnds(s.train, crossing, '*', '1') })
    const pred = predOf(s, appr)
    const w = some('t1', s.train, and(is(pred, 'true', 't1'), gt(variable(s.speed, 't1'), variable(min))))
    const uca = s.add('uca', { when: w })
    expect(txt(s.p, w)).toBe('some Train t1: t1 approaches Crossing and speed of t1 is greater than minimum speed')
    expect(validate(s.p).filter((i) => i.rule === 'expr-type' && i.item === uca)).toEqual([])
    const get = stateEnv(s.p, stateOf({ [`${pred}@t1`]: 'true', [`${s.speed}@t1`]: '60', [min]: '40' }))
    expect(whenHolds(s.p, (s.p.items[uca] as unknown as { when: never }).when, get)).toBe(true)
  })
})

describe('level crossing example', () => {
  it('is valid, uses quantifiers and survives a file round trip', async () => {
    const { crossingExampleProject } = await import('../examples/projects/crossingExample')
    const p = crossingExampleProject()
    expect(validate(p).filter((i) => i.severity === 'error')).toEqual([])
    const ucas = Object.values(p.items).flatMap((i) => (i.kind === 'uca' ? [say(p, i.when)] : []))
    expect(ucas.some((t) => t.startsWith('some Train tr1'))).toBe(true)
    expect(ucas.some((t) => t.startsWith('every Train t1'))).toBe(true)
    expect(ucas.some((t) => t.startsWith('no Train t1'))).toBe(true)
    expect(serialize(deserialize(serialize(p)))).toBe(serialize(p))
  })
})

describe('relationship reading', () => {
  it('phrases conditions by the template, falls back when an end is missing', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    const pred = Object.values(s.p.items).find((i) => i.kind === 'variable' && i.parent === s.rel)!.id as Id<'variable'>
    const c = some('t1', s.train, is(pred, 'true', 't1'))
    expect(txt(s.p, c)).toBe('some Train t1: t1 at Station')
    s.p = updateItem(s.p, s.rel, { reading: '{2} is where {1} stops' })
    expect(txt(s.p, c)).toBe('some Train t1: Station is where t1 stops')
    s.p = updateItem(s.p, s.rel, { reading: '{1} stops' })
    expect(txt(s.p, c)).toBe('some Train t1: t1 at Station')
    expect(validate(s.p).some((i) => i.rule === 'relationship-reading')).toBe(true)
  })
})

describe('per-instance signals and beliefs', () => {
  function world() {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    const ctrl = s.add('node', { title: 'Ctrl', role: 'controller' })
    const proc = s.add('node', { title: 'Plant', role: 'process' })
    const ca = s.add('ca', { title: 'Brake', from: ctrl, to: proc, affects: [s.speed] })
    const fb = s.add('feedback', { title: 'Speed reading', from: proc, to: ctrl })
    s.p = addSignal(s.p, fb, s.speed).project
    const uca = s.add('uca', { ca, guide: 'provided', when: some('t1', s.train, gt(variable(s.speed, 't1'), val('10'))) })
    return { ...s, ctrl, ca, fb, uca }
  }
  it('drafts signal and belief lanes for the named instance and diagnoses them', () => {
    const w = world()
    const sig = signalsOf(w.p, w.fb)[0].id, bel = beliefsAbout(w.p, w.ctrl, w.speed)[0].id
    for (const cause of ['feedback', 'process-model'] as const) {
      const r = createItem(w.p, 'scenario', { uca: w.uca, cause })
      const sc = r.project.items[r.id] as Scenario
      const t = draftTrace(r.project, sc)
      expect(t.lanes.map((l) => l.key)).toEqual(expect.arrayContaining([`${w.speed}@t1`, `${sig}@t1`, `${bel}@t1`]))
      expect(t.lanes).not.toContain(Lane.variable(sig))
      const withTrace = updateItem(r.project, r.id, { trace: t }) as Project
      const sc2 = withTrace.items[r.id] as Scenario
      expect(replay(withTrace, t).step(1).mismatches().map((m) => m.lane.key)).toContain(cause === 'feedback' ? `${sig}@t1` : `${bel}@t1`)
      expect(diagnose(withTrace, sc2)?.cause).toBe(cause)
    }
  })
  it('other information carries signals that update beliefs and are diagnosed like feedback', () => {
    const w = world()
    const peer = createItem(w.p, 'node', { title: 'Peer', role: 'controller' })
    const inf = createItem(peer.project, 'information', { title: 'Peer report', from: peer.id, to: w.ctrl })
    // only information (no feedback) reports the speed now
    const p0 = deleteItems(inf.project, [w.fb])
    const r0 = addSignal(p0, inf.id, w.speed)
    expect(r0.id).not.toBe('')
    const sig = signalsOf(r0.project, inf.id)[0].id, bel = beliefsAbout(r0.project, w.ctrl, w.speed)[0]
    expect(updatedBy(r0.project, bel).map((x) => x.id)).toEqual([sig])
    expect(updates(r0.project, r0.project.items[sig] as never).map((x) => x.id)).toEqual([bel.id])
    expect(validate(r0.project).some((i) => i.rule === 'signal-unused')).toBe(false)
    const uca = createItem(r0.project, 'uca', { ca: w.ca, guide: 'provided', when: some('t1', Object.keys(r0.project.items).find((k) => r0.project.items[k].kind === 'entity')!, gt(variable(w.speed, 't1'), val('10'))) })
    const r = createItem(uca.project, 'scenario', { uca: uca.id, cause: 'feedback' })
    const t = draftTrace(r.project, r.project.items[r.id] as Scenario)
    expect(t.lanes).toContain(Lane.variable(sig, ['t1']))
    expect(t.steps.some((x) => x.events.some((e) => e.on === inf.id))).toBe(true)
    const withTrace = updateItem(r.project, r.id, { trace: t }) as Project
    expect(diagnose(withTrace, withTrace.items[r.id] as Scenario)?.cause).toBe('feedback')
    expect(validate(withTrace).filter((i) => i.severity === 'error')).toEqual([])
  })
  it('instance lanes follow the variable when it is deleted', () => {
    const w = world()
    const r = createItem(w.p, 'scenario', { uca: w.uca, cause: 'feedback' })
    const p = deleteItems(updateItem(r.project, r.id, { trace: draftTrace(r.project, r.project.items[r.id] as Scenario) }), [w.speed])
    const t = (p.items[r.id] as Scenario).trace
    expect(t.lanes.some((k) => k.key.startsWith(w.speed))).toBe(false)
    expect(t.steps.every((x) => Object.keys(x.values).every((k) => !k.startsWith(w.speed)))).toBe(true)
  })
})

describe('variable mentions in free-text conditions', () => {
  it('count as references, survive a round trip', () => {
    const s = setup()
    const v2 = s.add('variable', { layer: 'domain', parent: s.train, title: 'brake', type: 'boolean' })
    const hz = s.add('hazard', {})
    s.p = updateItem(s.p, hz, { when: inWords(`alert while ${mention(s.speed)} is high`) }) as Project
    expect(refsOf(s.p.items[hz])).toContain(s.speed)
    expect(refsOf(s.p.items[v2])).not.toContain(s.speed)
    const rt = deserialize(serialize(s.p))
    expect(varsOf(null)).toEqual([])
    expect(say(rt, (rt.items[hz] as unknown as { when: never }).when)).toContain(mention(s.speed))
  })
})

describe('closed-world instances of a trace', () => {
  it('the instances of a trace are the names it uses, and a quantifier over none is reported', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    const w = none('t1', s.train, zero(s.speed, 't1'))
    const step = (values: Record<string, string>) => ({ t: '0', note: '', values: stateOf(values), events: [] })
    expect(emptyUniverses(s.p, { lanes: [], steps: [step({})] }, [w])).toEqual([s.train])
    expect(emptyUniverses(s.p, { lanes: [], steps: [step({ [`${s.speed}@a`]: '3' })] }, [w])).toEqual([])
    expect(emptyUniverses(s.p, { lanes: [], steps: [step({})], sorts: { a: s.train } }, [w])).toEqual([])
    expect(emptyUniverses(s.p, { lanes: [], steps: [step({})] }, [some('t1', s.train, zero(s.speed, 't1'))])).toEqual([])
    // an instance without a value: still undecided, not true
    const ab = () => ['a', 'b']
    expect(whenHolds(s.p, w, stateEnv(s.p, stateOf({}), { instances: () => ['a'] }))).toBeNull()
    expect(whenHolds(s.p, w, stateEnv(s.p, stateOf({ [`${s.speed}@a`]: '5' }), { instances: ab }))).toBeNull()
    expect(whenHolds(s.p, w, stateEnv(s.p, stateOf({ [`${s.speed}@a`]: '5', [`${s.speed}@b`]: '6' }), { instances: ab }))).toBe(true)

    // one set of instances for the whole trace: b, named only in step 1, already counts in step 0
    const t = { lanes: [], steps: [step({ [`${s.speed}@a`]: '5' }), step({ [`${s.speed}@b`]: '0' })] }
    const r = replay(s.p, t)
    expect(r.step(0).env.instances(s.train).sort()).toEqual(['a', 'b'])
    expect(r.step(0).holds(w)).toBeNull()
    expect(r.step(1).holds(w)).toBe(false)
  })
})

describe('nested quantifiers read as one', () => {
  it('prints and parses a, b in X and a in X, b in Y', async () => {
    const { formatExpr, printExpr } = await import('./text/print')
    const { parseExpr } = await import('./text/parse')
    const s = setup()
    const same = some('a', s.train, some('b', s.train, gt(variable(s.speed, 'a'), variable(s.speed, 'b'))))
    const mixed = some('a', s.train, some('s', s.station, is(predOf(s, s.rel), 'true', '', 'a', 's')))
    const mixedAll = some('a', s.train, every('b', s.train, gt(variable(s.speed, 'a'), variable(s.speed, 'b'))))
    for (const e of [same, mixed, mixedAll, none('a', s.train, none('b', s.train, gt(variable(s.speed, 'a'), variable(s.speed, 'b'))))]) {
      expect(parseExpr(s.p, formatExpr(e))).toEqual(e)
      expect(parseExpr(s.p, printExpr(e))).toEqual(e)
    }
    expect(printExpr(same, (id) => s.p.items[id].title)).toMatch(/^some a, b in Train: /)
    expect(formatExpr(mixed, (id) => s.p.items[id].title)).toMatch(/^some a in Train, s in Station:/)
    expect(txt(s.p, same)).toMatch(/^some Train a, b: /)
    expect(formatExpr(mixedAll, (id) => s.p.items[id].title)).toMatch(/^some a in Train: all b in Train:|^some a in Train:\n/)
  })
})

describe('simplify', () => {
  it('drops one-member and/or, flattens nesting and double negation', async () => {
    const { simplify } = await import('../expr/walk')
    const a: Expr = { k: 'text', text: 'a' }, b: Expr = { k: 'text', text: 'b' }, c: Expr = { k: 'text', text: 'c' }
    expect(simplify({ k: 'and', of: [a] })).toEqual(a)
    expect(simplify({ k: 'and', of: [{ k: 'and', of: [a, b] }, c] })).toEqual({ k: 'and', of: [a, b, c] })
    expect(simplify({ k: 'or', of: [{ k: 'and', of: [a, b] }, c] })).toEqual({ k: 'or', of: [{ k: 'and', of: [a, b] }, c] })
    expect(simplify({ k: 'not', e: { k: 'not', e: { k: 'or', of: [a] } } })).toEqual(a)
    expect(simplify({ k: 'and', of: [{ k: 'hole' }] })).toEqual({ k: 'and', of: [{ k: 'hole' }] })
  })
})

describe('binder names that are also item titles', () => {
  it('parse as plain names', async () => {
    const { printExpr } = await import('./text/print')
    const { parseExpr } = await import('./text/parse')
    const s = setup()
    const person = s.add('entity', { title: 'Person' })
    s.p = createItem(s.p, 'definition', { title: 'intruder', params: [{ name: 'p', entity: person }], body: { k: 'const', v: 'true' } } as never).project
    const e = parseExpr(s.p, 'some intruder in Person: intruder(intruder)')
    expect(e.k).toBe('quant')
    expect(parseExpr(s.p, printExpr(e))).toEqual(e)
  })
})

describe('instance names are typed by their uses', () => {
  const trace = (lane: Lane, sorts?: Record<string, Id<'entity'>>) => ({ lanes: [lane], steps: [{ t: '0', note: '', values: stateOf({ [lane.key]: '5' }), events: [] }], sorts })
  it('a name is an instance of the entity it is used at; the trace may make it more specific, not unrelated', () => {
    const s = setup()
    s.p = updateItem(s.p, s.train, { many: true })
    s.p = updateItem(s.p, s.station, { many: true })
    const ex = createItem(s.p, 'entity', { title: 'Express', parent: s.train } as never); s.p = ex.project
    const t = trace(Lane.variable(s.speed, ['a']))
    expect(laneInstanceIssues(s.p, t)).toEqual([])
    expect(instanceSorts(s.p, t).get('a')).toBe(s.train)
    expect(replay(s.p, t).step(0).env.instances(ex.id)).toEqual([])
    const narrowed = trace(Lane.variable(s.speed, ['a']), { a: ex.id as Id<'entity'> })
    expect(instanceSorts(s.p, narrowed).get('a')).toBe(ex.id)
    expect(replay(s.p, narrowed).step(0).env.instances(ex.id)).toEqual(['a'])
    expect(replay(s.p, narrowed).step(0).env.instances(s.train)).toEqual(['a'])
    expect(laneInstanceIssues(s.p, trace(Lane.variable(s.speed, ['a']), { a: s.station as Id<'entity'> }))).toMatchObject([{ why: 'sort', name: 'a' }])
    expect(laneInstanceIssues(s.p, trace(Lane.parse(`${s.speed}@a|b`)))).toMatchObject([{ why: 'bad' }])
  })
})


