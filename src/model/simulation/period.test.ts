import { describe, expect, it } from 'vitest'
import { emptyProject } from '../project/create'
import { defineType } from '../domain/namedTypes'
import { createItem, updateItem } from '../project/edit'
import { after, before, contains, endOf, eq, overlaps, period, startOf, val, variable } from '../expr/build'
import { bareEnv, holds } from '../lang/eval'
import { check, checkError } from '../lang/typing'
import { formatExpr } from '../lang/text/print'
import { parseExpr } from '../lang/text/parse'
import { Lane } from '../trace/lane'
import { describeStates } from '../types/typeSpec'
import { parsePeriod, periodRelation } from '../types/symbolic'
import type { Expr } from '../expr/ast'
import type { Project } from '../project/item'
import type { Variable } from '../domain/variable'

const setup = () => {
  let p: Project = emptyProject()
  const ent = createItem(p, 'entity', { title: 'Clock' }); p = ent.project
  p = defineType(p, 'symbolic', 'Timestamp', { ordered: true })
  p = defineType(p, 'symbolic', 'ID', { ordered: false })
  const mk = (title: string, type: 'symbolic' | 'period', symbolicType: string) => { const r = createItem(p, 'variable', { title, parent: ent.id, type }); p = updateItem(r.project, r.id, { symbolicType }); return r.id }
  const win = mk('Window', 'period', 'Timestamp'), other = mk('Other', 'period', 'Timestamp'), at = mk('Sent at', 'symbolic', 'Timestamp'), id = mk('Request id', 'symbolic', 'ID')
  return { p, win, other, at, id }
}
const run = (s: ReturnType<typeof setup>, e: Expr, vals: Record<string, string>) => holds({ p: s.p }, e, bareEnv((l: Lane) => (l.kind === 'var' ? vals[l.id] : undefined)))

describe('periods', () => {
  it('a period variable takes the ordering of its timestamp type', () => {
    const s = setup()
    expect(s.p.items[s.win]).toMatchObject({ type: 'period', symbolicType: 'Timestamp', ordered: true })
    expect(describeStates(s.p.items[s.win] as Variable)).toBe('period of Timestamp')
  })
  it('parses period values and relates intervals (ends inclusive)', () => {
    expect(parsePeriod('t3..t8')).toEqual({ start: 't3', end: 't8' })
    expect(parsePeriod('t3')).toBeNull()
    expect(periodRelation('contains', 't1..t10', 't2')).toBe(true)
    expect(periodRelation('contains', 't1..t10', 't2..t11')).toBe(false)
    expect(periodRelation('overlaps', 't1..t5', 't5..t9')).toBe(true)
    expect(periodRelation('overlaps', 't1..t4', 't5..t9')).toBe(false)
    expect(periodRelation('before', 't1..t4', 't5..t9')).toBe(true)
    expect(periodRelation('before', 't1..t5', 't5..t9')).toBe(false)
    expect(periodRelation('after', 't9', 't1..t5')).toBe(true)
    expect(periodRelation('contains', 't2..t10', 't9')).toBe(true) // natural order: t2 < t9 < t10
  })
  it('evaluates the functions on a trace state', () => {
    const s = setup()
    const v = { [s.win]: 't2..t10', [s.other]: 't8..t12', [s.at]: 't5' }
    expect(run(s, contains(variable(s.win), variable(s.at)), v)).toBe(true)
    expect(run(s, overlaps(variable(s.win), variable(s.other)), v)).toBe(true)
    expect(run(s, before(variable(s.at), variable(s.other)), v)).toBe(true)
    expect(run(s, after(variable(s.at), variable(s.win)), v)).toBe(false)
    expect(run(s, eq(endOf(variable(s.win)), val('t10')), v)).toBe(true)
    expect(run(s, eq(startOf(variable(s.win)), val('t2')), v)).toBe(true)
    expect(run(s, contains(period(val('t1'), val('t20')), variable(s.win)), v)).toBe(true)
    expect(run(s, contains(variable(s.win), variable(s.at)), {})).toBeNull()
  })
  it('type-checks: ordered timestamps only, periods where periods go', () => {
    const s = setup()
    const ctx = { p: s.p }
    expect(check(ctx, contains(variable(s.win), variable(s.at)))).toEqual([])
    expect(check(ctx, contains(variable(s.win), val('t4')))).toEqual([])
    expect(check(ctx, overlaps(variable(s.win), variable(s.other)))).toEqual([])
    expect(checkError(ctx, overlaps(variable(s.win), variable(s.at)))).toMatch(/needs a period/)
    expect(checkError(ctx, contains(variable(s.at), variable(s.win)))).toMatch(/needs a period first/)
    expect(checkError(ctx, contains(variable(s.win), variable(s.id)))).toMatch(/not ordered|different/)
    expect(checkError(ctx, eq(startOf(variable(s.at)), val('t1')))).toMatch(/needs a period/)
    expect(checkError(ctx, eq(variable(s.win), variable(s.other)))).toBeNull()
    expect(checkError(ctx, period(variable(s.id), val('x')) as Expr)).toBeTruthy()
  })
  it('round-trips through the text form', () => {
    const s = setup()
    for (const e of [contains(variable(s.win), variable(s.at)), overlaps(variable(s.win), period(val('t1'), val('t9'))), before(endOf(variable(s.win)), startOf(variable(s.other)))]) {
      const text = formatExpr(e)
      expect(parseExpr(s.p, text)).toEqual(e)
    }
  })
})
