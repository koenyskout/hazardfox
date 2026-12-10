import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { and, contains, eq, excluding, gt, including, not, num, size, val, variable } from '../expr/build'
import { bareEnv, evalExpr, holds } from '../lang/eval'
import { check, checkError } from '../lang/typing'
import { formatExpr } from '../lang/text/print'
import { parseExpr } from '../lang/text/parse'
import { defineType } from '../domain/namedTypes'
import { describeStates } from '../types/typeSpec'
import { parseSet, setText } from '../types/sets'
import { satisfiable } from './satisfiable'
import type { Lane } from '../trace/lane'
import type { Variable } from '../domain/variable'

const setup = () => {
  const b = projectBuilder()
  b.update((p) => defineType(p, 'enum', 'Right', { states: ['read', 'annotate', 'export'] }))
  const ent = b.entity('Clinician')
  const rights = b.variable(ent, 'Rights', { type: 'set' }), needed = b.variable(ent, 'Needed', { type: 'set' }), asked = b.variable(ent, 'Asked')
  for (const v of [rights, needed, asked]) b.set(v, { enumType: 'Right' })
  return { b, p: b.project, rights, needed, asked }
}
const env = (v: Record<string, string>) => bareEnv((l: Lane) => (l.kind === 'var' ? v[l.id] : undefined))

describe('sets', () => {
  it('values are written {a, b} in the order of the enumeration', () => {
    expect(parseSet('{export, read}')).toEqual(['export', 'read'])
    expect(parseSet('{}')).toEqual([])
    expect(parseSet('read')).toBeNull()
    expect(setText(['export', 'read'], ['read', 'annotate', 'export'])).toBe('{read, export}')
  })
  it('a set variable follows its enumeration type', () => {
    const s = setup()
    expect(s.p.items[s.rights]).toMatchObject({ type: 'set', enumType: 'Right', states: ['read', 'annotate', 'export'] })
    expect(describeStates(s.p.items[s.rights] as Variable)).toBe('set of Right')
  })
  it('type-checks membership, size and change', () => {
    const s = setup(), ctx = { p: s.p }, R = variable(s.rights)
    expect(check(ctx, contains(R, val('read')))).toEqual([])
    expect(check(ctx, contains(R, variable(s.asked)))).toEqual([])
    expect(check(ctx, gt(size(R), num(1)))).toEqual([])
    expect(check(ctx, eq(including(R, val('export')), variable(s.needed)))).toEqual([])
    expect(checkError(ctx, contains(R, val('delete')))).toMatch(/not one of/)
    expect(checkError(ctx, gt(size(variable(s.asked)), num(1)))).toMatch(/size needs a set/)
  })
  it('evaluates on a trace state', () => {
    const s = setup(), ctx = { p: s.p }, R = variable(s.rights)
    const v = env({ [s.rights]: '{export,read}', [s.needed]: '{read, annotate, export}', [s.asked]: 'annotate' })
    expect(holds(ctx, contains(R, val('read')), v)).toBe(true)
    expect(holds(ctx, contains(R, variable(s.asked)), v)).toBe(false)
    expect(evalExpr(ctx, size(R), v)).toBe(2)
    expect(evalExpr(ctx, including(R, val('annotate')), v)).toBe('{read, annotate, export}')
    expect(evalExpr(ctx, excluding(R, val('read')), v)).toBe('{export}')
    expect(holds(ctx, eq(including(R, val('annotate')), variable(s.needed)), v)).toBe(true)
    expect(holds(ctx, contains(R, val('read')), env({}))).toBeNull()
  })
  it('round-trips through the text form', () => {
    const s = setup(), R = variable(s.rights)
    for (const e of [contains(R, val('read')), gt(size(R), num(1)), eq(excluding(including(R, val('export')), val('read')), variable(s.needed))]) expect(parseExpr(s.p, formatExpr(e))).toEqual(e)
  })
  it('the solver reasons over members', async () => {
    const s = setup(), R = variable(s.rights), N = variable(s.needed)
    const run = (...es: Parameters<typeof and>) => satisfiable(s.p, [{ expr: and(...es), ctx: { p: s.p } }])
    expect((await run(contains(R, val('read')), eq(size(R), num(0)))).status).toBe('unsat')
    expect((await run(eq(N, including(R, val('export'))), not(contains(N, val('export'))))).status).toBe('unsat')
    expect((await run(contains(excluding(R, variable(s.asked)), variable(s.asked)))).status).toBe('unsat')
    const r = await run(contains(R, val('annotate')), eq(size(R), num(2)), not(contains(R, val('read'))))
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.witness.find((w) => w.label === 'Rights')?.value).toBe('{annotate, export}')
  })
})
