import { describe, expect, it } from 'vitest'
import { stateOf, stateRecord } from '../../trace/lane'
import { computeLabels, renderText } from '../../project/labels'
import { publishedExampleProject } from '../projects/publishedExamples'
import { deserialize, serialize } from '../../project/serialize'
import { itemsOfKind } from '../../project/tree'
import { postIssues } from '../../simulation/traceChecks'
import { traceState } from '../../simulation/traceState'
import { reach } from '../../simulation/reach'
import { generateUcaText } from '../../uca/ucaText'
import { validate } from '../../validation/validate'
import { canPromoteDefinition, promoteBlocker, promoteDefinition } from '../../domain/promote'
import { updateItem } from '../../project/edit'
import { computedOf } from '../../domain/variable'
import type { ItemOf } from '../../base/ids'
import { refsOf } from '../../expr/walk'
import { say } from '../../lang/text/sentence'
import { formalizeTrainVtt, problem } from './trainVtt'



const IDS = ['pub-train-door', 'pub-vtt-am'] as const

describe.each(IDS)('formalized %s', (id) => {
  const base = publishedExampleProject(id)
  const p = formalizeTrainVtt(id, base)
  const L = computeLabels(p)

  it('validates without errors, and without formalization warnings', () => {
    const issues = validate(p)
    for (const i of issues) console.log(id, i.severity, i.message)
    expect(issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(issues.filter((i) => /^(instance|context|refinement|trace|quantifier|belief|signal|variable)/.test(i.rule ?? '') && i.severity !== 'info')).toEqual([])
  })

  it('gives every leaf hazard and every UCA complete conditions', () => {
    const hazards = itemsOfKind(p, 'hazard')
    const leaves = hazards.filter((h) => !hazards.some((o) => o.parent === h.id))
    expect(leaves.length).toBeGreaterThan(0)
    for (const h of leaves) expect(problem(p, h.when), L[h.id]).toBeNull()
    for (const u of itemsOfKind(p, 'uca')) expect(problem(p, u.when), L[u.id]).toBeNull()
  })

  it('is idempotent, only adds, and survives a file round trip', () => {
    expect(formalizeTrainVtt(id, p)).toEqual(p)
    for (const it of Object.values(base.items)) expect(p.items[it.id], it.id).toBeDefined()
    expect(serialize(deserialize(serialize(p)))).toBe(serialize(p))
  })

  it('prints the sentences', () => {
    const lines: string[] = []
    for (const h of itemsOfKind(p, 'hazard')) lines.push(`${L[h.id]} ${h.title}\n    when ${renderText(L, say(p, h.when)) || '(none)'}`)
    for (const u of itemsOfKind(p, 'uca')) lines.push(`${L[u.id]} ${generateUcaText(p, L, { ...u, override: '' })}\n    source: ${u.override || '(generated)'}`)
    console.log(`\n${id}\n` + lines.join('\n'))
    expect(lines.length).toBeGreaterThan(0)
  })
})

describe('what the formalization adds', () => {
  it('train: several doors, named condition, traces still witness their UCAs', () => {
    const p = formalizeTrainVtt('pub-train-door', publishedExampleProject('pub-train-door'))
    const door = itemsOfKind(p, 'entity').find((e) => e.title === 'Door')!
    expect(door.many).toBe(true)
    expect(itemsOfKind(p, 'definition').some((d) => d.title === 'unsafe for opening' && d.body)).toBe(true)
    expect(itemsOfKind(p, 'variable').some((v) => v.title === 'Door-opening situation')).toBe(false)
    expect(validate(p).filter((i) => (i.rule ?? '').startsWith('trace') && i.severity !== 'info')).toEqual([])
  })
  it('train: one quantified row releases every door, and a way to the hazard is found', () => {
    const p = formalizeTrainVtt('pub-train-door', publishedExampleProject('pub-train-door'))
    const op = itemsOfKind(p, 'operation').find((o) => o.title === 'Release all doors')!
    const pos = itemsOfKind(p, 'variable').find((v) => v.title === 'Door position')!.id
    const t = { lanes: [], steps: [
      { t: '0', note: '', values: stateOf({ [`${pos}@do1`]: 'fully closed', [`${pos}@do2`]: 'fully closed' }), events: [] },
      { t: '1', note: '', values: stateOf({}), events: [{ on: op.id, what: 'occurs' as const }] },
    ] }
    const st = stateRecord(traceState(p, t, 1))
    expect([st[`${pos}@do1`], st[`${pos}@do2`]]).toEqual(['fully open', 'fully open'])
    expect(postIssues(p, t)).toEqual([])
    const h2 = itemsOfKind(p, 'hazard').find((h) => h.title.startsWith('Doors open when the train is moving'))!
    const motion = itemsOfKind(p, 'variable').find((v) => v.title === 'Train motion')!.id
    const r = reach(p, stateOf({ [motion]: 'moving', [`${pos}@do1`]: 'fully closed' }), h2.when!)
    console.log(r.found, r.path.map((e) => p.items[e.on]?.title).join(' > '))
    expect(r.found).toBe(true)
  })
  it('vtt: people, objects, environment; beliefs in the traffic and mission control system', () => {
    const p = formalizeTrainVtt('pub-vtt-am', publishedExampleProject('pub-vtt-am'))
    expect(itemsOfKind(p, 'entity').filter((e) => e.many).map((e) => e.title).sort()).toEqual(['Person', 'Vehicle or object'])
    const tmcs = itemsOfKind(p, 'node').find((n) => n.title === 'Traffic and mission control system')!
    expect(itemsOfKind(p, 'variable').filter((v) => v.layer === 'belief' && v.parent === tmcs.id).length).toBeGreaterThanOrEqual(6)
  })
})

describe('promoting a named condition to a variable', () => {
  it('uses become `variable = true`, the body is computed, nothing else breaks', () => {
    const p = formalizeTrainVtt('pub-train-door', publishedExampleProject('pub-train-door'))
    const def = itemsOfKind(p, 'definition').find((d) => d.title === 'unsafe for opening')!
    const train = itemsOfKind(p, 'entity').find((e) => e.title === 'Train')!
    expect(canPromoteDefinition(p, def.id)).toBe(true)
    const r = promoteDefinition(p, def.id, train.id)!
    expect(r.project.items[def.id]).toBeUndefined()
    const v = r.project.items[r.id] as ItemOf<'variable'>
    expect(v.title).toBe('unsafe for opening')
    expect(v.parent).toBe(train.id)
    expect(computedOf(v)).toEqual(def.body)
    const h2 = itemsOfKind(r.project, 'hazard').find((h) => h.title.startsWith('Doors open when the train is moving'))!
    expect(refsOf(h2.when!)).toContain(r.id)
    expect(refsOf(h2.when!)).not.toContain(def.id)
    expect(validate(r.project).filter((i) => i.severity === 'error')).toEqual(validate(p).filter((i) => i.severity === 'error'))
  })
  it('refuses a definition with parameters or one that calls itself', () => {
    const p = formalizeTrainVtt('pub-vtt-am', publishedExampleProject('pub-vtt-am'))
    const d = itemsOfKind(p, 'definition')[0]
    const q = updateItem(p, d.id, { body: { k: 'call', def: d.id, args: [] } })
    expect(canPromoteDefinition(q, d.id)).toBe(false)
    const r = updateItem(p, d.id, { params: [{ name: 'x', entity: itemsOfKind(p, 'entity')[0].id }] })
    expect(canPromoteDefinition(r, d.id)).toBe(false)
    expect(promoteBlocker(q, d.id)).toMatch(/uses itself/)
    expect(promoteBlocker(r, d.id)).toMatch(/parameters/)
    expect(promoteBlocker(updateItem(p, d.id, { body: null }), d.id)).toMatch(/no condition/)
    expect(promoteDefinition(r, d.id, itemsOfKind(p, 'entity')[0].id)).toBeNull()
  })
})


