import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { gt, num, variable } from '../expr/build'
import { check, checkError, typeOf } from './typing'
import { parseExpr } from './text/parse'
import { formatExpr } from './text/print'
import { bareEnv, evalExpr } from './eval'
import { validate } from '../validation/validate'
import { satisfiable } from '../solver/satisfiable'
import type { Lane } from '../trace/lane'

const setup = () => {
  const b = projectBuilder()
  const tank = b.entity('Tank', { many: false })
  const a = b.variable(tank, 'Inflow', { type: 'range', min: 0, max: 10, unit: 'l/s' })
  const c = b.variable(tank, 'Outflow', { type: 'range', min: 0, max: 10, unit: 'l/s' })
  const net = b.definition('Net', { body: { k: 'app', fn: '−', args: [variable(a), variable(c)] } })
  return { b, a, c, net }
}

describe('definitions of any type', () => {
  it('a definition may name a value; a call has the type of its body and is used in comparisons', () => {
    const { b, a, c, net } = setup(), p = b.project, ctx = { p }
    const call = { k: 'call' as const, def: net, args: [] }
    expect(typeOf(ctx, call)).toMatchObject({ t: 'num', unit: 'l/s' })
    expect(check(ctx, gt(call, num(2)))).toEqual([])
    expect(checkError(ctx, call)).toMatch(/true \/ false/)
    const e = parseExpr(p, 'Net() > 2')
    expect(formatExpr(e, (id) => p.items[id]?.title ?? id)).toBe('Net() > 2')
    const env = bareEnv((l: Lane) => (l.kind === 'var' ? ({ [a]: '5', [c]: '1' } as Record<string, string>)[l.id] : undefined))
    expect(evalExpr(ctx, e, env)).toBe(true)
    expect(validate(p).filter((i) => i.rule === 'def-body')).toEqual([])
  })
  it('the solver sees through a value definition', async () => {
    const { b, net } = setup()
    const r = await satisfiable(b.project, [{ expr: gt({ k: 'call', def: net, args: [] }, num(10)), ctx: { p: b.project } }])
    expect(r.status).toBe('unsat')
  })
})
