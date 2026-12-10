import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { sub, and, eq, gt, le, num, val, variable } from '../expr/build'
import { bareEnv, evalExpr, holds } from '../lang/eval'
import { check, checkError } from '../lang/typing'
import { formatExpr } from '../lang/text/print'
import { parseExpr } from '../lang/text/parse'
import { defineType } from '../domain/namedTypes'
import { compareSymbols, sameSymbol, parseInstant } from '../types/symbolic'
import { satisfiable } from './satisfiable'
import type { Lane } from '../trace/lane'

const setup = () => {
  const b = projectBuilder()
  b.update((p) => defineType(p, 'symbolic', 'Label', { ordered: true }))
  const ent = b.entity('Message')
  const sent = b.variable(ent, 'Sent', { type: 'symbolic', symbolicType: 'Timestamp' })
  const got = b.variable(ent, 'Received', { type: 'symbolic', symbolicType: 'Timestamp' })
  const lbl = b.variable(ent, 'Label', { type: 'symbolic', symbolicType: 'Label' })
  return { p: b.project, sent, got, lbl }
}
const minus = sub

describe('points in time', () => {
  it('reads seconds, clock times and ISO dates', () => {
    expect(parseInstant('600')).toBe(600)
    expect(parseInstant('10 min')).toBe(600)
    expect(parseInstant('10:05')).toBe(36300)
    expect(parseInstant('10:05:30')).toBe(36330)
    expect(parseInstant('2026-12-10T10:05:00Z')! - parseInstant('2026-12-10')!).toBe(36300)
    expect(parseInstant('t3')).toBeNull()
    expect(compareSymbols('9:59', '10:00', true)).toBeLessThan(0)
    expect(compareSymbols('2 min', '100', true)).toBeGreaterThan(0)
    expect(sameSymbol('600', '10 min', true)).toBe(true)
    // outside a time type, symbols are names: different ones are never equal, even when they look like numbers
    expect(compareSymbols('2 min', '100')).toBeLessThan(0)
    expect(compareSymbols('01', '1')).not.toBe(0)
    expect(sameSymbol('600', '10 min')).toBe(false)
  })
  it('the difference of two timestamps is a duration in seconds', () => {
    const s = setup(), ctx = { p: s.p }
    const d = minus(variable(s.got), variable(s.sent))
    expect(check(ctx, gt(d, num(5, 'min')))).toEqual([])
    expect(checkError(ctx, gt(minus(variable(s.lbl), variable(s.lbl)), num(5)))).toMatch(/not a time type/)
    expect(checkError(ctx, gt(minus(variable(s.got), variable(s.lbl)), num(5)))).toMatch(/two points in time/)
    const env = (v: Record<string, string>) => bareEnv((l: Lane) => (l.kind === 'var' ? v[l.id] : undefined))
    expect(evalExpr(ctx, d, env({ [s.sent]: '10:00', [s.got]: '10:07:30' }))).toBe(450)
    expect(holds(ctx, gt(d, num(5, 'min')), env({ [s.sent]: '10:00', [s.got]: '10:07:30' }))).toBe(true)
    expect(holds(ctx, gt(d, num(5, 'min')), env({ [s.sent]: 't1', [s.got]: 't2' }))).toBeNull()
    expect(holds(ctx, le(minus(variable(s.got), val('10:00')), num(60)), env({ [s.got]: '10:01' }))).toBe(true)
  })
  it('round-trips through the text form', () => {
    const s = setup(), e = gt(minus(variable(s.got), variable(s.sent)), num(5, 'min'))
    expect(parseExpr(s.p, formatExpr(e))).toEqual(e)
  })
  it('the solver measures durations between timestamps', async () => {
    const s = setup(), d = minus(variable(s.got), variable(s.sent))
    const run = (...es: Parameters<typeof and>) => satisfiable(s.p, [{ expr: and(...es), ctx: { p: s.p } }])
    expect((await run(gt(d, num(300)), le(variable(s.got), variable(s.sent)))).status).toBe('unsat')
    expect((await run(eq(variable(s.sent), val('10:00')), eq(variable(s.got), val('10:04')), gt(d, num(5, 'min')))).status).toBe('unsat')
    const r = await run(eq(variable(s.sent), val('10:00')), gt(d, num(5, 'min')))
    expect(r.status).toBe('sat')
  })
})
