import { describe, expect, it } from 'vitest'
import { emptyProject } from '../project/create'
import { relEnds } from '../domain/relationship'
import { exampleProject } from '../examples/projects/pumpExample'
import { publishedExampleProject } from '../examples/projects/publishedExamples'
import { addBelief, addSignal, beliefsAbout, beliefsOf, signalsOf, updatedBy } from '../stpa/processModel'
import { predicateOf } from '../domain/relations'
import { computeLabels } from '../project/labels'
import { displayLabels } from '../domain/names'
import { createItem, deleteItems, updateItem } from '../project/edit'
import { deserialize, serialize } from '../project/serialize'
import { actuationIssues, ruleConflicts } from './traceChecks'
import { diagnose, witness } from './diagnosis'
import { draftTrace, pickValue } from './traceDraft'
import { ruleValue } from './derived'
import { replay, traceState } from './replay'
import { type LitCmp } from '../lang/litCmp'
import { satisfies } from '../lang/litCmp'
import { expand, refineUca } from '../uca/ucaRefinement'
import { itemsOfKind } from '../project/tree'
import { say } from '../lang/text/sentence'
import { varsOf } from '../lang/literals'
import { and, gt, inWords, is, not, or, val, variable } from '../expr/build'
import { validate } from '../validation/validate'
import { aboutOf, rulesOf, type Variable } from '../domain/variable'
import type { Project } from '../project/item'
import type { Scenario } from '../stpa/scenario'
import type { Uca } from '../stpa/uca'
import type { Trace } from '../trace/types'
import type { Id, Kind } from '../base/ids'
import { Lane, stateOf, stateRecord } from '../trace/lane'



function base() {
  let p: Project = emptyProject()
  const mk = <K extends Kind>(r: { project: Project; id: Id<K> }) => { p = r.project; return r.id }
  const ent = mk(createItem(p, 'entity', { title: 'Tank' }))
  const level = mk(createItem(p, 'variable', { title: 'Level', parent: ent, states: ['ok', 'high'] }))
  const ctrl = mk(createItem(p, 'node', { title: 'Ctrl', role: 'controller' }))
  const proc = mk(createItem(p, 'node', { title: 'Tank', role: 'process' }))
  const ca = mk(createItem(p, 'ca', { title: 'Open inlet', from: ctrl, to: proc, affects: [level] }))
  const fb = mk(createItem(p, 'feedback', { title: 'Level reading', from: proc, to: ctrl }))
  const uca = mk(createItem(p, 'uca', { ca, guide: 'provided', when: is(level, 'high') }))
  return { p, level, ctrl, ca, fb, uca }
}

describe('formal variable layers', () => {
  it('adding a signal gives the receiving controller a belief, once', () => {
    let { p, level, ctrl, fb } = base()
    p = addSignal(p, fb, level).project
    p = addSignal(p, fb, level).project
    expect(signalsOf(p, fb)).toHaveLength(1)
    const [b] = beliefsAbout(p, ctrl, level)
    expect(b.states).toEqual(['ok', 'high'])
    expect(updatedBy(p, b).map((s) => s.id)).toEqual([signalsOf(p, fb)[0].id])
    expect(addBelief(p, ctrl, level).project).toBe(p)
  })

  it('flags unrepresented and non-world context variables', () => {
    let { p, level, ctrl, uca } = base()
    expect(validate(p).some((i) => i.rule === 'context-unrepresented')).toBe(true)
    p = addBelief(p, ctrl, level).project
    expect(validate(p).some((i) => i.rule === 'context-unrepresented')).toBe(false)
    const b = beliefsOf(p, ctrl)[0].id
    p = updateItem(p, uca, { when: is(b, 'high') })
    expect(validate(p).some((i) => i.rule === 'context-not-world')).toBe(true)
  })

  it('deleting a world variable removes its trace values and clears about', () => {
    let { p, level, ctrl, fb, uca } = base()
    p = addSignal(p, fb, level).project
    const r = createItem(p, 'scenario', { uca, cause: 'feedback' })
    p = updateItem(r.project, r.id, { trace: draftTrace(r.project, r.project.items[r.id] as Scenario) })
    p = deleteItems(p, [level])
    const s = p.items[r.id] as Scenario
    expect(s.trace.lanes).not.toContain(level)
    expect(s.trace.steps.every((x) => !(level in x.values))).toBe(true)
    expect(aboutOf(beliefsOf(p, ctrl)[0])).toBeNull()
  })
})

describe('traces', () => {
  const range: Variable = { ...(base().p.items[base().level] as Variable), type: 'range', min: 0, max: 100, unit: '', states: [] }
  it('picks values that satisfy (or violate) a condition', () => {
    const cs: LitCmp[] = [{ op: '>', state: '50' }, { op: 'between', state: '20', to: '40' }, { op: 'not between', state: '0', to: '40' }]
    for (const c of cs) {
      expect(satisfies(range, c, pickValue(range, c))).toBe(true)
      expect(satisfies(range, c, pickValue(range, c, true))).toBe(false)
    }
  })

  it('carries values forward', () => {
    const t: Trace = { lanes: [Lane.variable('a')], steps: [{ t: '0', note: '', values: stateOf({ a: '1' }), events: [] }, { t: '1', note: '', values: stateOf({}), events: [] }] }
    expect(replay({ items: {} } as never, t).step(1).valueAt(Lane.variable('a'))).toEqual({ value: '1', set: false })
  })

  it.each([['pump', exampleProject], ['train door', () => publishedExampleProject('pub-train-door')]])('drafted %s traces witness their UCA and match their cause', (_, make) => {
    const p = make()
    expect(validate(p).filter((i) => i.severity === 'error' || i.rule?.startsWith('context-'))).toEqual([])
    for (const s of itemsOfKind(p, 'scenario').filter((s) => s.trace.steps.length)) {
      if (s.scenarioType === 'uca') {
        expect(witness(p, s)?.ok).toBe(true)
        expect(diagnose(p, s)?.cause).toBe(s.cause)
      }
    }
    expect(validate(p).filter((i) => i.rule?.startsWith('trace-'))).toEqual([])
  })

  it('makes entity attributes world variables and relationships boolean predicates', () => {
    let p = emptyProject()
    const a = createItem(p, 'entity', { title: 'Person' }); p = a.project
    const d = createItem(p, 'entity', { title: 'Door' }); p = d.project
    const r = createItem(p, 'relationship', { title: 'is in doorway of', ends: relEnds(a.id, d.id) }); p = r.project
    const pred = predicateOf(p, r.id)!
    expect(pred).toMatchObject({ layer: 'domain', type: 'boolean', parent: r.id })
    expect(displayLabels(p, computeLabels(p))[pred.id]).toBe('Person is in doorway of Door')
    const c = createItem(p, 'node', { title: 'Ctrl', role: 'controller' }); p = addBelief(c.project, c.id, pred.id).project
    expect(beliefsAbout(p, c.id, pred.id)[0]).toMatchObject({ title: 'Person is in doorway of Door', type: 'boolean' })
    expect(validate(p).filter((i) => i.rule === 'no-title' || i.rule === 'variable-owner')).toEqual([])
  })

  it('links a node to several entities', () => {
    let p = emptyProject()
    const a = createItem(p, 'entity', { title: 'Door' }); p = a.project
    const b = createItem(p, 'entity', { title: 'Platform' }); p = b.project
    const n = createItem(p, 'node', { title: 'Physical process', role: 'process', entities: [a.id, b.id] }); p = n.project
    expect(deserialize(serialize(p)).items[n.id]).toMatchObject({ entities: [a.id, b.id] })
    expect(deleteItems(p, [b.id]).items[n.id]).toMatchObject({ entities: [a.id] })
  })
})

describe('refinement', () => {
  function train() {
    let p = emptyProject()
    const mk = <K extends Kind>(r: { project: Project; id: Id<K> }) => { p = r.project; return r.id }
    const ent = mk(createItem(p, 'entity', { title: 'Train' }))
    const speed = mk(createItem(p, 'variable', { title: 'Speed', parent: ent, type: 'range', min: 0, max: 200, unit: 'km/h' }))
    const fire = mk(createItem(p, 'variable', { title: 'Fire', parent: ent, type: 'boolean' }))
    const smoke = mk(createItem(p, 'variable', { title: 'Smoke', parent: ent, type: 'boolean' }))
    const moving = mk(createItem(p, 'variable', { title: 'Motion', parent: ent, states: ['stopped', 'moving'], rules: [{ state: 'moving', when: gt(variable(speed), val('0.5')) }], otherwise: 'stopped' }))
    const em = mk(createItem(p, 'variable', { title: 'Emergency', parent: ent, states: ['none', 'evacuation'], rules: [{ state: 'evacuation', when: is(fire, 'true') }, { state: 'evacuation', when: is(smoke, 'true') }], otherwise: 'none' }))
    const ctrl = mk(createItem(p, 'node', { title: 'Ctrl', role: 'controller' }))
    const proc = mk(createItem(p, 'node', { title: 'Door', role: 'process' }))
    const ca = mk(createItem(p, 'ca', { title: 'Open', from: ctrl, to: proc }))
    const uca = mk(createItem(p, 'uca', { ca, guide: 'provided', when: and(is(moving, 'moving'), is(em, 'none')) }))
    return { p, speed, fire, smoke, moving, em, ctrl, uca }
  }

  it('expands a refined condition into contexts over the parts', () => {
    const { p, fire, smoke, em } = train()
    const v = p.items[em] as Variable
    expect(expand(p, v, { op: '=', state: 'evacuation' })).toEqual([is(fire, 'true'), is(smoke, 'true')])
    expect(expand(p, v, { op: '=', state: 'none' })).toEqual([and(is(fire, 'false'), is(smoke, 'false'))])
  })

  it('evaluates and expands nested all / any groups', () => {
    let { p, fire, smoke, speed, em } = train()
    p = updateItem(p, em, { rules: [{ state: 'evacuation', when: and(gt(variable(speed), val('100')), or(is(fire, 'true'), is(smoke, 'true'))) }] })
    const v = p.items[em] as Variable
    expect(say(p, rulesOf(v)[0].when)).toBe('Speed is greater than 100 km/h and (Fire is true or Smoke is true)')
    expect(ruleValue(p, v, (l) => ({ [speed]: '120', [fire]: 'false', [smoke]: 'true' })[l.key])).toBe('evacuation')
    expect(ruleValue(p, v, (l) => ({ [speed]: '50' })[l.key])).toBe('none')
    expect(ruleValue(p, v, (l) => ({ [speed]: '120', [fire]: 'false' })[l.key])).toBeUndefined()
    const alts = expand(p, v, { op: '=', state: 'evacuation' })!.map((e) => say(p, e))
    expect(alts).toEqual(['Speed is greater than 100 km/h and Fire is true', 'Speed is greater than 100 km/h and Smoke is true'])
    expect(expand(p, v, { op: '=', state: 'none' })!.map((e) => say(p, e))).toEqual(['Speed is at most 100 km/h', 'Fire is false and Smoke is false'])
  })

  it('treats conditions in words as booleans keyed by their text', () => {
    let { p, fire, em, uca } = train()
    const words = inWords('Passengers are boarding')
    p = updateItem(p, em, { rules: [{ state: 'evacuation', when: or(is(fire, 'true'), words) }] })
    const v = p.items[em] as Variable
    expect(say(p, rulesOf(v)[0].when)).toBe('Fire is true or Passengers are boarding')
    expect(ruleValue(p, v, (l) => ({ [fire]: 'false', 'text:Passengers are boarding': 'true' })[l.key])).toBe('evacuation')
    expect(ruleValue(p, v, (l) => ({ [fire]: 'false' })[l.key])).toBeUndefined()
    expect(expand(p, v, { op: '=', state: 'none' })!.map((e) => say(p, e))).toEqual(['Fire is false and not (Passengers are boarding)'])
    p = updateItem(p, uca, { when: not(words) })
    const r = createItem(p, 'scenario', { scenarioType: 'uca', uca, cause: 'control-algorithm' })
    p = r.project
    const t = draftTrace(p, p.items[r.id] as Scenario)
    expect(t.lanes).toEqual([Lane.text('Passengers are boarding')])
    p = updateItem(p, r.id, { trace: t })
    expect(witness(p, p.items[r.id] as Scenario)?.ok).toBe(true)
    expect(validate(p).filter((i) => i.rule === 'dangling-ref')).toEqual([])
  })

  it('refines a UCA once, linked to its parent', () => {
    const { p: p0, uca, speed } = train()
    let r = refineUca(p0, uca, [0])
    expect(r.ids).toHaveLength(1)
    expect(r.project.items[r.ids[0]]).toMatchObject({ refines: uca, guide: 'provided' })
    expect(varsOf((r.project.items[r.ids[0]] as Uca).when)).toContain(speed)
    r = refineUca(r.project, uca, [0])
    expect(itemsOfKind(r.project, 'uca')).toHaveLength(2)
    const q = deleteItems(r.project, [uca])
    expect((q.items[r.ids[0]] as { refines: Id | null }).refines).toBeNull()
  })

  it('computes refined values in traces and flags contradictions', () => {
    let { p, speed, moving, ctrl, fire } = train()
    p = addBelief(p, ctrl, speed).project
    p = addBelief(p, ctrl, moving).project
    const [bs, bm] = [beliefsAbout(p, ctrl, speed)[0].id, beliefsAbout(p, ctrl, moving)[0].id]
    const t: Trace = { lanes: [speed, moving, bs, bm].map((x) => Lane.variable(x)), steps: [{ t: '0', note: '', values: stateOf({ [speed]: '0', [bs]: '0' }), events: [] }, { t: '1', note: '', values: stateOf({ [speed]: '40', [moving]: 'stopped' }), events: [] }] }
    expect(stateRecord(traceState(p, t, 0))).toMatchObject({ [moving]: 'stopped', [bm]: 'stopped' })
    expect(stateRecord(traceState(p, t, 1))).toMatchObject({ [moving]: 'moving', [bm]: 'stopped' })
    expect(ruleConflicts(p, t)).toEqual([{ step: 1, lane: Lane.variable(moving), value: 'stopped', expected: 'moving' }])
    p = updateItem(p, fire, { rules: [{ state: 'true', when: is(moving, 'moving') }] })
    p = updateItem(p, moving, { rules: [{ state: 'moving', when: is(fire, 'true') }] })
    expect(validate(p).some((i) => i.rule === 'refinement-cycle')).toBe(true)
  })

  it('counts signals about a part as updating a belief about the whole', () => {
    let { p, speed, moving, ctrl, em } = train()
    const proc = itemsOfKind(p, 'node').find((n) => n.role === 'process')!.id
    const fb = createItem(p, 'feedback', { title: 'Speed', from: proc, to: ctrl }); p = fb.project
    p = addSignal(p, fb.id, speed).project
    p = addBelief(p, ctrl, moving).project
    expect(validate(p).filter((i) => i.rule === 'belief-no-source' && i.item === beliefsAbout(p, ctrl, moving)[0].id)).toEqual([])
    expect(validate(p).filter((i) => i.rule === 'context-unrepresented').map((i) => i.related)).toEqual([[em]])
  })

  it('drafts an explicit-actuation control action scenario as a command that is not answered', () => {
    const { p: p0, uca } = train()
    const ca = (p0.items[uca] as { ca: Id }).ca
    const op = createItem(p0, 'operation', { title: 'Close' })
    let p = updateItem(op.project, ca, { operation: op.id, actuation: 'explicit' })
    const r = createItem(p, 'scenario', { scenarioType: 'ca', ca, cause: 'actuator' })
    p = r.project
    const t = draftTrace(p, p.items[r.id] as Scenario)
    expect(t.steps[1].events).toEqual([{ on: ca, what: 'occurs' }])
    expect(t.steps[2].events).toEqual([{ on: op.id, what: 'absent' }])
    p = updateItem(p, r.id, { trace: t })
    expect(actuationIssues(p, t)).toEqual([])
    expect(actuationIssues(p, { ...t, steps: [t.steps[0], t.steps[1], { ...t.steps[2], events: [] }, { ...t.steps[2], events: [] }] }).map((i) => i.kind)).toEqual(['none'])
    p = updateItem(p, r.id, { cause: 'environment' })
    expect(draftTrace(p, p.items[r.id] as Scenario).steps[2].events).toEqual([{ on: op.id, what: 'occurs' }])
  })
})


