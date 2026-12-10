import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { and, before, contains, endOf, eq, gt, overlaps, period, startOf, val, variable, not } from '../expr/build'
import { satisfiable } from './satisfiable'

const setup = () => {
  const b = projectBuilder()
  const ent = b.entity('Session')
  const mk = (name: string, type: 'period' | 'symbolic') => { const id = b.variable(ent, name, { layer: 'domain', type, symbolicType: 'Timestamp', ordered: true }); return id }
  const a = mk('Window', 'period'), c = mk('Other', 'period'), t = mk('Sent', 'symbolic')
  return { p: () => b.project, a, c, t }
}
const run = (s: ReturnType<typeof setup>, ...es: Parameters<typeof and>) => satisfiable(s.p(), [{ expr: and(...es), ctx: { p: s.p() } }])

describe('periods in the solver', () => {
  it('relations hold or exclude each other', async () => {
    const s = setup(), A = variable(s.a), C = variable(s.c), T = variable(s.t)
    expect((await run(s, overlaps(A, C))).status).toBe('sat')
    expect((await run(s, overlaps(A, C), before(A, C))).status).toBe('unsat')
    expect((await run(s, contains(A, T), before(T, A))).status).toBe('unsat')
    expect((await run(s, contains(A, C), not(overlaps(A, C)))).status).toBe('unsat')
    expect((await run(s, gt(startOf(A), endOf(A)))).status).toBe('unsat') // start ≤ end
    expect((await run(s, contains(period(val('t1'), val('t9')), T), eq(T, val('t5')))).status).toBe('sat')
    expect((await run(s, contains(period(val('t1'), val('t9')), T), eq(T, val('t10')))).status).toBe('unsat')
    expect((await run(s, eq(A, C), before(A, C))).status).toBe('unsat')
  })
  it('a witness gives the period as start..end', async () => {
    const s = setup()
    const r = await run(s, eq(startOf(variable(s.a)), val('t2')), eq(endOf(variable(s.a)), val('t7')))
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.witness.find((w) => w.label === 'Window')?.value).toMatch(/^-?[\d.]+\.\.-?[\d.]+$/) // Timestamp is a time type: seconds
  })
})
