import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { createItem, updateItem } from '../project/edit'
import { gt, param, val } from '../expr/build'
import { typeSpec } from '../types/typeSpec'
import { witness } from './diagnosis'
import { analyzeScenario } from './analysis'
import type { Scenario } from '../stpa/scenario'
import type { TraceEvent } from '../trace/types'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'
import { validate } from '../validation/validate'

const dose = { name: 'dose', ...typeSpec({ type: 'range', min: 0, max: 10, unit: 'mg', rangeType: 'Dose' }) }

function setup() {
  const b = projectBuilder()
  const n = b.node('Nurse', 'controller')
  const pr = b.node('Patient', 'process')
  const ca = b.ca('Set dose', n, pr, { params: [dose] })
  const u = b.uca(ca, 'provided', { argsWhen: gt(param('dose'), val('5')) })
  const p: Project = { ...b.project, rangeTypes: { Dose: { min: 0, max: 10, unit: 'mg' } } }
  return { p, ca, u }
}
const scenario = (p: Project, u: Id, events: TraceEvent[]) => {
  const r = createItem(p, 'scenario', { scenarioType: 'uca', uca: u, cause: 'control-algorithm' })
  const q = updateItem(r.project, r.id, { trace: { lanes: [], steps: [{ t: 't0', note: '', values: new Map(), events }] } })
  return { q, s: q.items[r.id] as Scenario }
}

describe('control action parameters in traces', () => {
  it('the witness checks the condition on the parameters against the event arguments', () => {
    const { p, ca, u } = setup()
    const w = (args?: Record<string, string>) => { const { q, s } = scenario(p, u, [{ on: ca, what: 'occurs', ...(args ? { args } : {}) }]); return witness(q, s)?.ok }
    expect(w({ dose: '8' })).toBe(true)
    expect(w({ dose: '3' })).toBe(false)
    expect(w()).toBeNull()
  })
  it('flags arguments that are no parameter or do not fit', () => {
    const { p, ca, u } = setup()
    const found = (args: Record<string, string>) => { const { q, s } = scenario(p, u, [{ on: ca, what: 'occurs', args }]); return analyzeScenario(q, s).filter((f) => f.type === 'event-arg') }
    expect(found({ dose: '8' })).toEqual([])
    expect(found({ dosis: '8' })).toMatchObject([{ type: 'event-arg', name: 'dosis' }])
    expect(found({ dose: '80' })).toMatchObject([{ type: 'event-arg', name: 'dose' }])
    const { q } = scenario(p, u, [{ on: ca, what: 'occurs', args: { dosis: '8' } }])
    expect(validate(q).some((i) => i.rule === 'trace-event-arg')).toBe(true)
  })
})
