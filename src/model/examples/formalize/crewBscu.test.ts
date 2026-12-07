import { describe, expect, it } from 'vitest'
import { handbookExampleProject } from '../projects/handbookExamples'
import { computeLabels } from '../../project/labels'
import { deserialize, serialize } from '../../project/serialize'
import { itemsOfKind } from '../../project/tree'
import { generateUcaText } from '../../uca/ucaText'
import { validate } from '../../validation/validate'
import { say } from '../../lang/text/sentence'
import { problem } from './trainVtt'
import { formalizeCrewBscu } from './crewBscu'

describe.each(['hb-crew', 'hb-bscu'] as const)('formalize %s', (id) => {
  const base = handbookExampleProject(id)
  const p = formalizeCrewBscu(id, base)

  it('is valid (no errors)', () => {
    const issues = validate(p)
    expect(issues.filter((i) => i.severity === 'error')).toEqual([])
    for (const i of issues.filter((i) => i.severity === 'warning' && !/no loss scenarios/.test(i.message))) console.log(id, i.severity, i.message)
  })

  it('has complete conditions on every UCA and hazard', () => {
    expect(itemsOfKind(p, 'uca').length).toBe(itemsOfKind(base, 'uca').length)
    for (const it of [...itemsOfKind(p, 'uca'), ...itemsOfKind(p, 'hazard')]) {
      expect(problem(p, it.when), it.title || it.description).toBeNull()
    }
  })

  it('round-trips and prints the UCA sentences', () => {
    expect(serialize(deserialize(serialize(p)))).toBe(serialize(p))
    const labels = computeLabels(p)
    for (const h of itemsOfKind(p, 'hazard')) console.log(`${labels[h.id]}: ${h.title} :: ${say(p, h.when)}`)
    for (const u of itemsOfKind(p, 'uca')) console.log(`${labels[u.id]}: ${generateUcaText(p, labels, u)}`)
  })
})
