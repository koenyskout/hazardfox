import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { deserialize, serialize } from '../project/serialize'
import { computeLabels } from '../project/labels'
import { updateItem } from '../project/edit'
import { argError, usesParams } from './actionParams'
import { eq, gt, or, param, val } from '../expr/build'
import { generateUcaText } from '../uca/ucaText'
import { validate } from '../validation/validate'
import type { ControlAction, Param } from './controlStructure'
import type { Uca } from './uca'
import { typeSpec } from '../types/typeSpec'



const dose: Param = { name: 'dose', ...typeSpec({ type: 'range', min: 0, max: 10, unit: 'mg' }) }
const mode: Param = { name: 'mode', ...typeSpec({ states: ['auto', 'manual'] }) }
function setup() {
  const b = projectBuilder()
  const n = b.node('Nurse', 'controller')
  const pr = b.node('Patient', 'process')
  const ca = b.ca('Set dose', n, pr, { params: [dose, mode] })
  const u = b.uca(ca, 'provided', { argsWhen: gt(param('dose'), val('5')) })
  return { b, ca, u }
}

describe('control action parameters', () => {
  it('appear in the UCA statement', () => {
    const { b, u } = setup()
    expect(generateUcaText(b.project, computeLabels(b.project), b.project.items[u] as Uca)).toBe('Nurse provides Set dose (dose is greater than 5 mg)')
  })
  it('are checked against their type', () => {
    const { b, u } = setup()
    const err = (argsWhen: Uca['argsWhen']) => argError(updateItem(b.project, u, { argsWhen }), updateItem(b.project, u, { argsWhen }).items[u] as Uca)
    expect(err(gt(param('dose'), val('5')))).toBeNull()
    expect(err(gt(param('dose'), val('50')))).not.toBeNull()
    expect(err(eq(param('mode'), val('fast')))).not.toBeNull()
    expect(err(eq(param('speed'), val('1')))).toMatch(/speed/)
  })
  it('can be combined like any condition', () => {
    const { b, u } = setup()
    const e = or(gt(param('dose'), val('8')), eq(param('mode'), val('manual')))
    const p = updateItem(b.project, u, { argsWhen: e })
    expect(argError(p, p.items[u] as Uca)).toBeNull()
    expect(generateUcaText(p, computeLabels(p), p.items[u] as Uca)).toBe('Nurse provides Set dose (dose is greater than 8 mg or mode is manual)')
  })
  it('follow a rename and drop on removal', () => {
    const { b, ca, u } = setup()
    const r = updateItem(b.project, ca, { params: [{ ...dose, name: 'amount' }, mode] })
    expect((r.items[u] as Uca).argsWhen).toEqual(gt(param('amount'), val('5')))
    expect(usesParams(b.project, ca, ['dose']).map((x) => x.id)).toEqual([u])
    expect(usesParams(b.project, ca, ['mode'])).toEqual([])
    const d = updateItem(b.project, ca, { params: [mode] })
    expect((d.items[u] as Uca).argsWhen).toBeNull()
  })
  it('are validated and saved', () => {
    const { b, ca, u } = setup()
    const bad = updateItem(b.project, u, { argsWhen: eq(param('speed'), val('1')) })
    expect(validate(bad).some((i) => i.rule === 'arg-invalid')).toBe(true)
    expect(validate(b.project).some((i) => i.rule === 'arg-invalid')).toBe(false)
    const q = deserialize(serialize(b.project))
    expect((q.items[ca] as ControlAction).params).toEqual([dose, mode])
    expect((q.items[u] as Uca).argsWhen).toEqual(gt(param('dose'), val('5')))
  })
})

describe('parameter types', () => {
  it('flags range, enumeration and symbolic parameters without a named type', () => {
    const { b, ca } = setup()
    const p = b.project
    expect(validate(p).some((i) => i.rule === 'param-type' && i.item === ca)).toBe(true)
    const typed = updateItem(p, ca, { params: [{ ...dose, rangeType: 'Dose' }, { ...mode, type: 'boolean' }] })
    expect(validate({ ...typed, rangeTypes: { Dose: { min: 0, max: 10, unit: 'mg' } } }).some((i) => i.rule === 'param-type')).toBe(false)
  })
})


