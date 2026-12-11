import { describe, expect, it } from 'vitest'
import { boomExampleProject } from './boomExample'
import { validate } from '../../validation/validate'
import { smtIssues } from '../../solver/issues'
import { itemsOfKind } from '../../project/tree'
import { computeLabels } from '../../project/labels'
import { analyzeScenario } from '../../simulation/analysis'
import { problem } from '../formalize/trainVtt'
import { deserialize, serialize } from '../../project/serialize'
import { replay } from '../../simulation/replay'
import { Lane } from '../../trace/lane'

describe('aerial refueling (tanker boom) example', () => {
  const p = boomExampleProject()
  const L = computeLabels(p)

  it('is fully formal: no validation finding at all', () => {
    expect(validate(p).map((i) => `${i.severity} ${i.rule} ${i.message}`)).toEqual([])
  })

  it('has a complete condition on every leaf hazard and every UCA, and an algorithm for the BCU', () => {
    const hs = itemsOfKind(p, 'hazard')
    for (const h of hs.filter((h) => !hs.some((o) => o.parent === h.id))) expect(problem(p, h.when), L[h.id]).toBeNull()
    for (const u of itemsOfKind(p, 'uca')) {
      const ca = p.items[u.ca] as { params: unknown[] }
      expect(u.when || (u.argsWhen && ca.params.length), L[u.id]).toBeTruthy()
      if (u.when) expect(problem(p, u.when), L[u.id]).toBeNull()
    }
    expect(itemsOfKind(p, 'ca').find((c) => c.title.startsWith('Control Surface'))!.algorithm).not.toBeNull()
  })

  it('has a trace for the incidents of the tutorial, and every trace is clean (witnesses its UCA, follows the operations and the algorithm)', () => {
    const withTrace = itemsOfKind(p, 'scenario').filter((s) => s.trace && s.trace.steps.length)
    expect(withTrace.length).toBeGreaterThanOrEqual(7)
    for (const s of withTrace) expect(analyzeScenario(p, s).map((f) => f.type), L[s.id]).toEqual([])
  })

  it('the double-pulse incident ends in a hazard: the BCU believes FREE FLIGHT while coupled and the tip load exceeds the limit', () => {
    const s = itemsOfKind(p, 'scenario').find((x) => x.title.startsWith('The coupling sensor sends a double pulse'))!
    const r = replay(p, s.trace!)
    const last = r.step(s.trace!.steps.length - 1).state
    const vars = itemsOfKind(p, 'variable')
    const world = vars.find((x) => x.layer === 'domain' && p.items[x.parent!]?.kind === 'relationship')!
    const belief = vars.find((x) => x.layer === 'belief' && x.about === world.id && p.items[x.parent!]?.title.startsWith('Boom Control'))!
    const load = vars.find((x) => x.layer === 'domain' && x.title === 'Tip load')!
    const at = (v: { id: string }) => last.get(Lane.variable(v.id as never))
    expect(at(world)).toBe('true')
    expect(at(belief)).toBe('false')
    expect(at(load)).toBe('4')
  })

  it('the solver finds the hazards reachable and raises nothing worse than information', async () => {
    const issues = await smtIssues(p)
    expect(issues.filter((i) => i.severity !== 'info').map((i) => i.message)).toEqual([])
    expect(issues.filter((i) => i.rule === 'hazard-path').length).toBeGreaterThanOrEqual(2)
  }, 120000)

  it('survives a file round trip', () => {
    expect(serialize(deserialize(serialize(p)))).toBe(serialize(p))
  })
})
