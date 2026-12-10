import { describe, expect, it } from 'vitest'
import { emptyProject } from '../project/create'
import { createItem, updateItem } from '../project/edit'
import { eq, primed, val, variable } from '../expr/build'
import { relEnds } from '../domain/relationship'
import { predicateOf } from '../domain/relations'
import { validate } from '../validation/validate'
import { changesOf } from './effects'
import type { Id } from '../base/ids'

/** A relationship R(A, B) and operations over it. */
const setup = (rows: Record<string, (r: Id<'variable'>) => Parameters<typeof eq>[0][]>) => {
  let p = emptyProject()
  const add = (kind: string, extra: object) => { const r = createItem(p, kind as 'entity', extra as never); p = r.project; return r.id }
  const a = add('entity', { title: 'A', many: true }) as Id<'entity'>, b = add('entity', { title: 'B', many: true }) as Id<'entity'>
  const rel = add('relationship', { title: 'R', ends: relEnds(a, b, '*', '*') }) as Id<'relationship'>
  p = updateItem(p, rel, { lifetime: 'comes-and-goes' } as never)
  const r = predicateOf(p, rel)!.id as Id<'variable'>
  const ops = Object.fromEntries(Object.entries(rows).map(([title, f]) => [title, add('operation', { title, params: [{ name: 'a', entity: a }, { name: 'b', entity: b }], post: f(r) })]))
  return { p, r, rel, ops }
}
const made = (r: Id<'variable'>) => [eq(primed(r, 'a', 'b'), val('true'))]
const kept = (r: Id<'variable'>) => [eq(primed(r, 'a', 'b'), variable(r, 'a', 'b'))]

describe('make / break classification', () => {
  it('a row that copies the variable (UNCHANGED) has no effect, so it does not silence findings', () => {
    const s = setup({ Make: made, Keep: kept })
    expect(changesOf(s.p).get(s.r)?.map((c) => c.op.title)).toEqual(['Make'])
    // made, never ended: Keep must not count as a way to end it
    expect(validate(s.p).some((i) => i.rule === 'rel-never-ended')).toBe(true)
  })
  it('a relationship that an operation only keeps is unchanged: not "comes and goes"', () => {
    const s = setup({ Keep: kept })
    expect(changesOf(s.p).has(s.r)).toBe(false)
  })
  it('a conditional that keeps the old value on one branch still makes it', () => {
    const s = setup({ Maybe: (r) => [eq(primed(r, 'a', 'b'), { k: 'ite', c: { k: 'text', text: 'ok' }, a: val('true'), b: variable(r, 'a', 'b') })] })
    expect([...changesOf(s.p).get(s.r)![0].effects]).toEqual(['make'])
  })
  it('an unrelated expression is still undecidable (either)', () => {
    const s = setup({ Copy: (r) => [eq(primed(r, 'a', 'b'), { k: 'text', text: 'x' })] })
    expect([...changesOf(s.p).get(s.r)![0].effects]).toEqual(['either'])
  })
})
