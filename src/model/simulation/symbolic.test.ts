import { describe, expect, it } from 'vitest'
import { emptyProject } from '../project/create'
import { describeStates, typeSpec } from '../types/typeSpec'
import { type Comparison, type ConditionOp } from '../expr/comparison'
import { satisfies, opsOfSpec } from '../lang/comparison'
import { blankField, defineType, removeType, renameType } from '../domain/namedTypes'
import { createItem, updateItem } from '../project/edit'
import { deserialize, serialize } from '../project/serialize'
import { pickValue } from './traceDraft'
import { symbolViolations } from './traceChecks'
import { Lane, stateOf } from '../trace/lane'
import { eq, lt, val, variable } from '../expr/build'
import { opsForType as opsForTy } from '../lang/slots'
import { checkError, tyOfSpec } from '../lang/typing'
import { paramVar } from '../stpa/actionParams'
import type { Variable } from '../domain/variable'
import type { ItemOf } from '../base/ids'
import type { Project } from '../project/item'



const setup = () => {
  let p: Project = emptyProject()
  const ent = createItem(p, 'entity', { title: 'Clock' }); p = ent.project
  p = defineType(p, 'symbolic', 'Timestamp', { ordered: true })
  p = defineType(p, 'symbolic', 'ID', { ordered: false })
  const mk = (title: string, symbolicType: string) => { const r = createItem(p, 'variable', { title, parent: ent.id, type: 'symbolic' }); p = updateItem(r.project, r.id, { symbolicType }); return r.id }
  const t1 = mk('Sent at', 'Timestamp'), t2 = mk('Received at', 'Timestamp'), id = mk('Request id', 'ID')
  const v = (i: string) => p.items[i] as Variable
  return { p: () => p, v, t1, t2, id, set: (f: (q: Project) => Project) => { p = f(p) } }
}
const c = (op: ConditionOp, state: string): Comparison => ({ op, state })

describe('symbolic types', () => {
  it('a named type gives its properties to the variables', () => {
    const s = setup()
    expect(s.v(s.t1)).toMatchObject({ ordered: true })
    expect(s.v(s.id)).toMatchObject({ ordered: false })
    expect(opsOfSpec(s.v(s.t1))).toContain('<')
    expect(opsOfSpec(s.v(s.id))).toEqual(['=', '≠'])
    s.set((q) => defineType(q, 'symbolic', 'ID', { ordered: true }))
    expect(s.v(s.id)).toMatchObject({ ordered: true })
    s.set((q) => defineType(q, 'symbolic', 'ID', { ordered: false }))
    expect(opsOfSpec(s.v(s.id))).toEqual(['=', '≠'])
    expect(checkError({ p: s.p() }, lt( variable(s.id), val('a')))).toMatch(/has no order/)
  })

  it('rename and delete keep variables consistent', () => {
    const s = setup()
    s.set((q) => renameType(q, 'symbolic', 'Timestamp', 'Time'))
    expect(s.v(s.t1).symbolicType).toBe('Time')
    s.set((q) => removeType(q, 'symbolic', 'Time'))
    expect(s.v(s.t1)).toMatchObject({ symbolicType: '', ordered: true })
  })

  it('editing properties of a variable on a named type updates the type', () => {
    const s = setup()
    s.set((q) => updateItem(q, s.id, { ordered: true }))
    expect(s.p().symbolicTypes!.ID).toMatchObject({ ordered: true })
  })

  it('conditions compare symbols; order is natural', () => {
    const s = setup()
    const t = s.v(s.t1)
    expect(satisfies(t, c('<', 't10'), 't2')).toBe(true)
    expect(satisfies(t, c('≥', 't10'), 't2')).toBe(false)
    expect(satisfies(s.v(s.id), c('=', 'a1'), 'a1')).toBe(true)
    expect(satisfies(s.v(s.id), c('<', 'a1'), 'a0')).toBeNull()
    for (const op of ['=', '≠', '<', '≤', '>', '≥'] as const) {
      const cond = c(op, 't5')
      expect(satisfies(t, cond, pickValue(t, cond))).toBe(true)
      expect(satisfies(t, cond, pickValue(t, cond, true))).toBe(false)
    }
  })

  it('variables compare only within the same symbolic type', () => {
    const s = setup()
    expect(checkError({ p: s.p() }, lt( variable(s.t1), variable(s.t2)))).toBeNull()
    expect(checkError({ p: s.p() }, eq( variable(s.t1), variable(s.id)))).toMatch(/cannot compare/)
    expect(opsForTy(tyOfSpec(s.v(s.id))).filter((o) => o !== 'in')).toEqual(['=', '≠'])
    expect(describeStates(s.v(s.t1))).toBe('Timestamp (ordered)')
  })

  it('parameters resolve named types and the file round-trips', () => {
    const s = setup()
    const pa = { name: 'at', ...typeSpec({ type: 'symbolic', symbolicType: 'Timestamp' }) }
    expect(paramVar(s.p(), pa)).toMatchObject({ ordered: true })
    const q = deserialize(serialize(s.p()))
    expect(q.symbolicTypes).toEqual(s.p().symbolicTypes)
    expect((q.items[s.t1] as Variable).symbolicType).toBe('Timestamp')
  })

  it('monotonic / sequential imply ordered', () => {
    let p = defineType(emptyProject(), 'symbolic', 'Seq', { ordered: false, sequential: true })
    expect(p.symbolicTypes!.Seq).toMatchObject({ ordered: true, sequential: true })
    p = defineType(p, 'symbolic', 'Id', { ordered: false, unique: true })
    expect(p.symbolicTypes!.Id).toMatchObject({ ordered: false, unique: true })
  })

  it('traces flag repeated, decreasing and skipped values', () => {
    const s = setup()
    s.set((q) => defineType(q, 'symbolic', 'Timestamp', { ordered: true, monotonic: true }))
    s.set((q) => defineType(q, 'symbolic', 'ID', { ordered: false, unique: true }))
    const seq = createItem(s.p(), 'variable', { title: 'Seq', parent: (s.v(s.t1)).parent!, type: 'symbolic' })
    s.set(() => updateItem(seq.project, seq.id, { sequential: true }))
    const step = (values: Record<string, string>) => ({ t: '', values: stateOf(values), events: {}, note: '' })
    const trace = { lanes: [s.t1, s.id, seq.id].map((x) => Lane.variable(x)), steps: [
      step({ [s.t1]: 't5', [s.id]: 'a1', [seq.id]: 'n1' }), step({ [s.t1]: 't7', [s.id]: 'a2', [seq.id]: 'n2' }),
      step({ [s.t1]: 't6', [s.id]: 'a1', [seq.id]: 'n4' }),
    ] }
    expect(symbolViolations(s.p(), trace as never).map((x) => [x.step, x.property])).toEqual([[2, 'monotonic'], [2, 'unique'], [2, 'sequential']])
  })
})

describe('named types follow renames and deletes everywhere', () => {
  it('updates control-action params, operation value params and struct fields', () => {
    let p = defineType(emptyProject(), 'range', 'Pct', { min: 0, max: 100, unit: '%' })
    p = defineType(p, 'enum', 'Mode', { states: ['a', 'b'] })
    const ca = createItem(p, 'ca', { params: [{ name: 'x', ...typeSpec({ type: 'range', min: 0, max: 100, unit: '%', rangeType: 'Pct' }) }] })
    p = ca.project
    const op = createItem(p, 'operation', { params: [{ name: 'm', entity: '', data: typeSpec({ states: ['a', 'b'], enumType: 'Mode' }) }] })
    p = defineType(op.project, 'struct', 'S', { fields: [{ ...blankField(), name: 'f', type: 'range', rangeType: 'Pct' }] })
    const read = (q: typeof p) => ({
      ca: (q.items[ca.id] as ItemOf<'ca'>).params[0].rangeType,
      op: (q.items[op.id] as ItemOf<'operation'>).params[0].data!.enumType,
      field: q.structTypes!.S.fields[0].rangeType,
    })
    const renamed = renameType(renameType(p, 'range', 'Pct', 'Percent'), 'enum', 'Mode', 'Gear')
    expect(read(renamed)).toEqual({ ca: 'Percent', op: 'Gear', field: 'Percent' })
    expect(renamed.rangeTypes).toHaveProperty('Percent')
    expect(renamed.rangeTypes).not.toHaveProperty('Pct')
    const gone = removeType(removeType(p, 'range', 'Pct'), 'enum', 'Mode')
    expect(read(gone)).toEqual({ ca: '', op: '', field: '' })
  })
})


