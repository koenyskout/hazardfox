import { elideAt, inferAt } from './instances'
import { describe, expect, it } from 'vitest'
import { emptyProject } from '../project/create'
import { createItem, updateItem } from '../project/edit'
import { defineType } from '../domain/namedTypes'
import { add, and, between, caseOf, cmp, count, div, eq, every, ge, heldFor, iff, implies, inWords, is, isNot, lt, mul, nameRef, not, num, oneOf, or, prev, primed, since, some, succ, val, variable } from '../expr/build'
import { mapRefs, refsOf } from '../expr/walk'
import { unfold } from './unfold'
import { formatExpr, plainKw, printExpr } from './text/print'
import { parseExpr } from './text/parse'
import { fills, opsForType, slotType } from './slots'
import { check, checkError, type TypeCtx, tyOfSpec, typeOf } from './typing'
import { bareEnv, type Env, evalExpr, holds } from './eval'
import type { Expr } from '../expr/ast'
import type { Id } from '../base/ids'
import type { Project } from '../project/item'



/** `many`: Train has several instances (conditions then name them); otherwise one. */
const setup = (many = false) => {
  let p: Project = emptyProject()
  const mkE = (title: string, extra: object = {}) => { const r = createItem(p, 'entity', { title, ...extra } as never); p = r.project; return r.id }
  const train = mkE('Train', { many })
  const mk = (title: string, parent: Id, extra: object) => { const r = createItem(p, 'variable', { title, parent, ...extra } as never); p = r.project; return r.id as Id<'variable'> }
  p = defineType(p, 'symbolic', 'Seq', { ordered: true, sequential: true })
  const speed = mk('Speed', train, { type: 'range', min: 0, max: 100, unit: 'm' })
  const el = mk('Elapsed', train, { type: 'range', min: 0, max: 100, unit: 's' })
  const gap = mk('Gap', train, { type: 'range', min: 0, max: 500, unit: 'm' })
  const door = mk('Door', train, { type: 'enum', states: ['open', 'closed'] })
  const flag = mk('Flag', train, { type: 'boolean' })
  const n = mk('Seqno', train, { type: 'symbolic' }); p = updateItem(p, n, { symbolicType: 'Seq' })
  const ca = createItem(p, 'ca', { title: 'Brake' } as never); p = ca.project
  return { p, train: train as Id<'entity'>, speed, el, gap, door, flag, n, ca: ca.id as Id<'ca'> }
}
const steps = (rows: { t?: number; v: Record<string, string>; since?: Record<string, number> }[], i: number): Env => bareEnv((l) => rows[i].v[l.key], {
  before: () => (i > 0 ? steps(rows, i - 1) : null),
  time: rows[i].t ?? null,
  since: (id) => rows[i].since?.[id] ?? null,
})

describe('typed expression language', () => {
  it('types variables, constants and operators', () => {
    const s = setup()
    const c: TypeCtx = { p: s.p }
    expect(checkError(c, is(s.door, 'open'))).toBeNull()
    expect(checkError(c, is(s.door, 'ajar'))).toMatch(/not one of/)
    expect(checkError(c, lt(variable(s.door), val('open')))).toMatch(/no order/)
    expect(checkError(c, lt(variable(s.speed), num(5)))).toBeNull()
    expect(checkError(c, lt(variable(s.speed), val('fast')))).toMatch(/not a number/)
    expect(check(c, lt(variable(s.speed), num(500))).map((d) => d.level)).toEqual(['warning'])
    expect(checkError(c, eq(variable(s.door), variable(s.speed)))).toMatch(/cannot compare/)
    expect(checkError(c, lt(variable(s.speed), variable(s.el)))).toMatch(/cannot compare/)
    expect(checkError(c, lt(add(variable(s.speed), variable(s.el)), num(1)))).toMatch(/units differ/)
    expect(checkError(c, lt(mul(variable(s.speed), variable(s.el)), num(1)))).toBeNull()
    expect(checkError(c, lt(variable(s.n), val('n3')))).toBeNull()
    expect(checkError(c, eq(variable(s.n), succ(prev(variable(s.n)))))).toBeNull()
    expect(checkError(c, eq(variable(s.door), succ(variable(s.door))))).toMatch(/sequential/)
    expect(checkError(c, variable(s.flag))).toBeNull()
    expect(checkError(c, variable(s.speed))).toMatch(/true \/ false/)
    expect(checkError(c, between(variable(s.speed), num(1), num(5)))).toBeNull()
    expect(checkError(c, oneOf(variable(s.door), 'open', 'closed'))).toBeNull()
    expect(checkError(c, oneOf(variable(s.door), 'open', 'shut'))).toMatch(/not one of/)
    expect(checkError(c, lt(since(s.ca), num(200, 'ms')))).toBeNull()
    expect(checkError(c, ge(heldFor(is(s.door, 'open')), num(5, 's')))).toBeNull()
    expect(checkError(c, ge(heldFor(variable(s.speed)), num(5, 's')))).toMatch(/true \/ false/)
    expect(checkError(c, lt(variable(s.speed), num(5, 's')))).toMatch(/duration/)
    expect(check(c, and(is(s.door, 'open'), { k: 'hole' })).map((d) => d.level)).toEqual(['warning'])
    expect(checkError(c, inWords('the doors are stuck'))).toBeNull()
    expect(checkError(c, inWords(' '))).toMatch(/empty/)
  })

  it('binds instance names within their quantifier', () => {
    const s = setup(true)
    const c: TypeCtx = { p: s.p }
    expect(checkError(c, some('t1', s.train, is(s.door, 'open', 't1')))).toBeNull()
    expect(checkError(c, is(s.door, 'open', 't1'))).toMatch(/not introduced/)
    expect(checkError(c, some('t1', s.train, some('t1', s.train, inWords('x'))))).toMatch(/already/)
    expect(checkError(c, every('t1', s.train, or(is(s.door, 'open', 't1'), not(is(s.flag, 'true', 't1')))))).toBeNull()
  })

  it('implication: typed, three-valued, printed and parsed as "if A then B"', () => {
    const s = setup()
    const c: TypeCtx = { p: s.p }
    const rows = [{ t: 0, v: { [s.door]: 'open' } }]
    const h = (e: Expr) => holds(c, e, steps(rows, 0))
    const unk = lt(variable(s.speed), num(20))
    expect(h(implies(is(s.door, 'closed'), unk))).toBe(true)
    expect(h(implies(is(s.door, 'open'), is(s.door, 'closed')))).toBe(false)
    expect(h(implies(is(s.door, 'open'), unk))).toBeNull()
    expect(h(implies(unk, is(s.door, 'open')))).toBe(true)
    const e = implies(is(s.door, 'open'), not(unk))
    expect(checkError(c, e)).toBeNull()
    expect(checkError(c, implies(variable(s.speed), unk))).not.toBeNull()
    expect(printExpr(e).startsWith('if ')).toBe(true)
    expect(parseExpr(s.p, printExpr(e))).toEqual(e)
    expect(parseExpr(s.p, formatExpr(and(e, unk)))).toEqual(and(e, unk))
  })

  it('equivalence: three-valued, printed and parsed as "A iff B"', () => {
    const s = setup()
    const c: TypeCtx = { p: s.p }
    const h = (e: Expr) => holds(c, e, steps([{ t: 0, v: { [s.door]: 'open' } }], 0))
    const unk = lt(variable(s.speed), num(20))
    expect(h(iff(is(s.door, 'open'), is(s.door, 'open')))).toBe(true)
    expect(h(iff(is(s.door, 'open'), is(s.door, 'closed')))).toBe(false)
    expect(h(iff(is(s.door, 'open'), unk))).toBeNull()
    const e = iff(is(s.door, 'open'), or(is(s.door, 'closed'), unk))
    expect(checkError(c, e)).toBeNull()
    expect(printExpr(e)).toContain(' iff ')
    expect(parseExpr(s.p, printExpr(e))).toEqual(e)
    expect(parseExpr(s.p, formatExpr(and(e, unk)))).toEqual(and(e, unk))
  })

  it('leaves out an instance name when exactly one in scope fits, and restores it when reading', () => {
    const s = setup(true)
    const full = every('t', s.train, eq(variable(s.door, 't'), val('open')))
    const short = every('t', s.train, eq(variable(s.door), val('open')))
    expect(elideAt(s.p, full)).toEqual(short)
    expect(inferAt(s.p, short)).toEqual(full)
    expect(printExpr(elideAt(s.p, full), () => 'V')).not.toContain('@')
    expect(parseExpr(s.p, printExpr(elideAt(s.p, full)))).toEqual(full)
    // two fitting names: both stay
    const two = every('a', s.train, every('b', s.train, eq(variable(s.door, 'a'), variable(s.door, 'b'))))
    expect(elideAt(s.p, two)).toEqual(two)
    // postcondition, primed and UNCHANGED, with the operation's instance parameter in scope
    const post = eq(primed(s.door, 't'), val('open'))
    const el = elideAt(s.p, post, { t: s.train })
    expect(printExpr(el, () => 'V')).not.toContain('@')
    expect(parseExpr(s.p, printExpr(el), undefined, { t: s.train })).toEqual(post)
    const unch = eq(primed(s.flag, 't'), variable(s.flag, 't'))
    expect(printExpr(elideAt(s.p, unch, { t: s.train }), () => 'V')).toBe('UNCHANGED V')
    expect(parseExpr(s.p, printExpr(elideAt(s.p, unch, { t: s.train })), undefined, { t: s.train })).toEqual(unch)
  })

  it('evaluates with Kleene logic, prev, heldFor, since and quantifiers', () => {
    const s = setup()
    const c: TypeCtx = { p: s.p }
    const rows = [{ t: 0, v: { [s.door]: 'open' } }, { t: 2, v: { [s.door]: 'open', [s.speed]: '10' } }, { t: 5, v: { [s.door]: 'closed', [s.speed]: '10' } }]
    const h = (e: Expr, i: number) => holds(c, e, steps(rows, i))
    expect(h(is(s.door, 'open'), 0)).toBe(true)
    expect(h(and(is(s.door, 'open'), lt(variable(s.speed), num(20))), 0)).toBeNull()
    expect(h(and(is(s.door, 'closed'), lt(variable(s.speed), num(20))), 0)).toBe(false)
    expect(h(or(is(s.door, 'open'), lt(variable(s.speed), num(20))), 0)).toBe(true)
    expect(h(not(is(s.door, 'open')), 2)).toBe(true)
    expect(h(eq(variable(s.door), prev(variable(s.door))), 0)).toBeNull()
    expect([1, 2].map((i) => h(isNot(s.door, 'x'), i))).toEqual([true, true])
    expect(h(ge(heldFor(is(s.door, 'open')), num(2, 's')), 1)).toBe(true)
    expect(h(ge(heldFor(is(s.door, 'open')), num(3, 's')), 1)).toBe(false)
    expect(h(ge(heldFor(is(s.door, 'open')), num(3, 's')), 2)).toBe(false)
    expect(h(between(variable(s.speed), num(5), num(15)), 1)).toBe(true)
    expect(h(oneOf(variable(s.door), 'closed', 'ajar'), 2)).toBe(true)
    const withSince = [{ t: 1, v: {}, since: { [s.ca]: 0.1 } }]
    expect(holds(c, lt(since(s.ca), num(200, 'ms')), steps(withSince, 0))).toBe(true)
    const m = setup(true), cm: TypeCtx = { p: m.p }
    const inst: Env = { ...steps([{ v: { [`${m.door}@t1`]: 'open', [`${m.door}@t2`]: 'closed' } }], 0), instances: () => ['t1', 't2'] }
    expect(holds(cm, some('x', m.train, is(m.door, 'open', 'x')), inst)).toBe(true)
    expect(holds(cm, every('x', m.train, is(m.door, 'open', 'x')), inst)).toBe(false)
    expect(holds(cm, { k: 'quant', q: 'none', name: 'x', entity: m.train, body: is(m.door, 'ajar', 'x') }, inst)).toBe(true)
    // no instances known: some is false, all is true (standard empty-domain semantics)
    expect(holds(cm, some('x', m.train, is(m.door, 'open', 'x')), steps([{ v: {} }], 0))).toBe(false)
    expect(holds(cm, every('x', m.train, is(m.door, 'open', 'x')), steps([{ v: {} }], 0))).toBe(true)
    expect(holds(c, inWords('foo'), steps([{ v: { 'text:foo': 'true' } }], 0))).toBe(true)
  })

  it('divides, with division by zero unknown', () => {
    const s = setup()
    const c: TypeCtx = { p: s.p }
    const rows = [{ t: 0, v: { [s.speed]: '10', [s.gap]: '4' } }, { t: 1, v: { [s.speed]: '10', [s.gap]: '0' } }]
    const e = eq(div(variable(s.speed), variable(s.gap)), num(2.5))
    expect(checkError(c, e)).toBeNull()
    expect(holds(c, e, steps(rows, 0))).toBe(true)
    expect(holds(c, e, steps(rows, 1))).toBeNull()
    expect(parseExpr(s.p, '@[' + s.speed + '] / 2 + 1')).toEqual(add(div(variable(s.speed), num(2)), num(1)))
    expect(parseExpr(s.p, printExpr(e))).toEqual(e)
    expect(parseExpr(s.p, '@[' + s.flag + '] /\\ @[' + s.flag + ']')).toMatchObject({ k: 'and' })
  })

  it('counts the instances that satisfy a condition', () => {
    const s = setup(true)
    const p = s.p
    const c: TypeCtx = { p }
    const e = ge(count('t', s.train, lt(variable(s.speed, 't'), num(20))), num(2))
    expect(checkError(c, e)).toBeNull()
    expect(checkError(c, count('t', s.train, variable(s.speed, 't')))).toMatch(/true \/ false/)
    const env = (vals: Record<string, string>): Env => bareEnv((l) => vals[l.key], { instances: () => ['a', 'b', 'c'] })
    const at = (x: string) => s.speed + '@' + x
    expect(holds(c, e, env({ [at('a')]: '5', [at('b')]: '9', [at('c')]: '30' }))).toBe(true)
    expect(holds(c, e, env({ [at('a')]: '5', [at('b')]: '25', [at('c')]: '30' }))).toBe(false)
    expect(holds(c, e, env({ [at('a')]: '5', [at('b')]: '9' }))).toBeNull()
    const text = printExpr(e)
    expect(text).toContain('count(t in')
    expect(parseExpr(p, text)).toEqual(e)
    expect(parseExpr(p, formatExpr(e))).toEqual(e)
    expect(refsOf(e)).toContain(s.train)
  })

  it('prints and parses round-trip', () => {
    const s = setup()
    const label = (id: string) => (id === s.door ? 'Door' : id === s.speed ? 'Speed' : id === s.train ? 'Train' : id === s.flag ? 'Flag' : id === s.ca ? 'Brake' : id)
    const cases: Expr[] = [
      is(s.door, 'open'),
      and(is(s.door, 'open'), or(isNot(s.door, 'open'), lt(variable(s.speed), num(5)))),
      not(and(is(s.door, 'open'), variable(s.flag))),
      between(variable(s.speed), num(1), num(5)),
      oneOf(variable(s.door), 'open', 'closed'),
      some('t1', s.train, is(s.door, 'open', 't1')),
      and(some('t1', s.train, is(s.door, 'open', 't1')), is(s.flag, 'true')),
      cmp('≥', heldFor(is(s.door, 'open')), num(5, 's')),
      lt(since(s.ca), num(200, 'ms')),
      lt(add(variable(s.speed), num(2)), mul(num(2), variable(s.speed))),
      inWords('the doors are stuck'),
    ]
    for (const e of cases) {
      const text = printExpr(e, label)
      const names: [string, string][] = [['Door', s.door], ['Speed', s.speed], ['Train', s.train], ['Flag', s.flag], ['Brake', s.ca]]
      expect(parseExpr(s.p, text, names), text).toEqual(e)
      expect(parseExpr(s.p, printExpr(e)), text).toEqual(e) // @[id] form
    }
    expect(() => parseExpr(s.p, 'Speed <')).toThrow()
  })

  it('offers only well-typed choices', () => {
    const s = setup(true)
    const c: TypeCtx = { p: s.p, bindings: { t1: s.train } }
    expect(opsForType(typeOf(c, variable(s.door)))).toEqual(['=', '≠', 'in'])
    expect(opsForType(typeOf(c, variable(s.speed)))).toContain('between')
    expect(opsForType(typeOf(c, variable(s.n)))).toContain('<')
    expect(opsForType(typeOf(c, variable(s.flag)))).toEqual(['=', '≠'])
    const root = cmp('=', variable(s.door), { k: 'hole' })
    const ty = slotType({ p: s.p }, root, [1])
    expect(ty).toEqual(tyOfSpec(s.p.items[s.door] as never))
    const fs = fills(c, ty)
    expect(fs.filter((f) => f.k === 'const').map((f) => (f as { v: string }).v)).toEqual(['open', 'closed'])
    const vars = fs.filter((f) => f.k === 'var')
    expect(vars.map((v) => (v as { id: string }).id)).toEqual([s.door])
    expect(vars[0]).toMatchObject({ ends: [{ many: true, names: ['t1'] }] })
    expect(fs.some((f) => f.k === 'fn' && f.fn === 'succ')).toBe(false)
    const seq = fills(c, typeOf(c, variable(s.n)))
    expect(seq.some((f) => f.k === 'fn' && f.fn === 'succ')).toBe(true)
    // every offered candidate type-checks
    for (const f of fs) if (f.k === 'var') expect(checkError(c, cmp('=', variable(s.door, 't1'), variable(f.id, ...(f.ends[0]?.names.slice(0, 1) ?? [])))) ).toBeNull()
  })

  it('walks and rewrites references', () => {
    const s = setup()
    const e = some('t1', s.train, and(is(s.door, 'open', 't1'), lt(since(s.ca), num(1, 's'))))
    expect(refsOf(e).sort()).toEqual([s.train, s.door, s.ca].sort())
    expect(refsOf(mapRefs(e, (id) => (id === s.door ? s.flag : null)))).toContain(s.flag)
  })
})

describe('ordered enumerations', () => {
  it('compare by position in the state list', () => {
    const s = setup()
    const size = createItem(s.p, 'variable', { title: 'Size', parent: s.train, type: 'enum', states: ['s', 'm', 'l', 'xl'] } as never)
    let p = updateItem(size.project, size.id, { ordered: true } as never)
    const c: TypeCtx = { p }
    const v = variable(size.id as Id<'variable'>)
    expect(checkError(c, ge(v, val('m')))).toBeNull()
    const at = (x: string): Env => steps([{ v: { [size.id]: x } }], 0)
    expect(holds(c, ge(v, val('m')), at('l'))).toBe(true)
    expect(holds(c, ge(v, val('m')), at('s'))).toBe(false)
    expect(holds(c, lt(v, val('l')), at('m'))).toBe(true)
    expect(holds(c, between(v, val('m'), val('l')), at('xl'))).toBe(false)
    expect(parseExpr(p, printExpr(ge(v, val('m'))))).toEqual(ge(v, val('m')))
    p = updateItem(p, size.id, { ordered: false } as never)
    expect(checkError({ p }, ge(v, val('m')))).toMatch(/no order/)
  })
})

describe('named conditions (definitions)', () => {
  const mkDef = () => {
    const s = setup()
    // "open train t": door of t is open and its speed is 0
    const r = createItem(s.p, 'definition', { title: 'stopped open', params: [{ name: 't', entity: s.train }], body: and(is(s.door, 'open', 't'), eq(variable(s.speed, 't'), num(0))) } as never)
    return { ...s, p: r.project, d: r.id as Id<'definition'> }
  }
  const call = (d: Id<'definition'>, ...args: string[]): Expr => ({ k: 'call', def: d, args })
  it('type checks arguments and evaluates like its body', () => {
    const s = mkDef(), c: TypeCtx = { p: s.p, bindings: { x: s.train } }
    expect(checkError(c, call(s.d, 'x'))).toBeNull()
    expect(checkError(c, call(s.d, 'y'))).toMatch(/not introduced/)
    expect(checkError(c, call(s.d))).toMatch(/takes 1/)
    const inst: Env = { ...steps([{ v: { [`${s.door}@t1`]: 'open', [`${s.speed}@t1`]: '0', [`${s.door}@t2`]: 'open', [`${s.speed}@t2`]: '5' } }], 0), instances: () => ['t1', 't2'] }
    expect(holds({ p: s.p }, some('x', s.train, call(s.d, 'x')), inst)).toBe(true)
    expect(holds({ p: s.p }, every('x', s.train, call(s.d, 'x')), inst)).toBe(false)
  })
  it('renames bound names apart when unfolding', () => {
    const s = mkDef()
    const r = createItem(s.p, 'definition', { title: 'some other', params: [{ name: 't', entity: s.train }], body: some('x', s.train, and(call(s.d, 'x'), not(eq(nameRef('x'), nameRef('t'))))) } as never)
    const e = every('x', s.train, call(r.id as Id<'definition'>, 'x'))
    const u = unfold(r.project, e)
    expect(JSON.stringify(u)).not.toContain('"call"')
    const inst: Env = { ...steps([{ v: { [`${s.door}@t1`]: 'open', [`${s.speed}@t1`]: '0', [`${s.door}@t2`]: 'open', [`${s.speed}@t2`]: '0' } }], 0), instances: () => ['t1', 't2'] }
    expect(holds({ p: r.project }, e, inst)).toBe(true)
  })
  it('prints and parses', () => {
    const s = mkDef()
    const e = some('x', s.train, call(s.d, 'x'))
    expect(printExpr(e)).toContain('(x)')
    expect(parseExpr(s.p, formatExpr(e, (id) => s.p.items[id].title))).toEqual(e)
    expect(refsOf(e)).toContain(s.d)
  })
})

describe('formatExpr words (report)', () => {
  const t = (s: string): Expr => ({ k: 'text', text: s })
  it('first clause indented, no symbols, or as first clause of and', () => {
    expect(plainKw(formatExpr(and(or(t('a'), t('b')), t('c')), undefined, undefined, true))).toBe('       text("a")\n    or text("b")\nand text("c")')
  })
  it('case on an enum: types, evaluates, prints and parses', () => {
    const s = setup()
    const c: TypeCtx = { p: s.p }
    const e = caseOf(variable(s.door), [['open', num(1)], ['closed', num(2)]])
    const t = cmp('>', e, num(1))
    expect(checkError(c, t)).toBeNull()
    expect(checkError(c, cmp('>', caseOf(variable(s.speed), [['open', num(1)]]), num(1)))).toMatch(/enumerated/)
    expect(checkError(c, cmp('>', caseOf(variable(s.door), [['ajar', num(1)], ['open', num(1)], ['closed', num(1)]]), num(1)))).toMatch(/not one of/)
    expect(checkError(c, cmp('>', caseOf(variable(s.door), [['open', num(1)]]), num(1)))).toMatch(/not covered: closed/)
    expect(checkError(c, cmp('>', caseOf(variable(s.door), [['open', num(1)], [['open', 'closed'], num(1)]]), num(1)))).toMatch(/more than one/)
    expect(checkError(c, caseOf(variable(s.door), [['open', variable(s.flag)], ['closed', variable(s.speed)]]))).toBeTruthy()
    const env = (door: string): Env => bareEnv((l) => (l.key === s.door ? door : undefined))
    expect(holds(c, t, env('closed'))).toBe(true)
    expect(holds(c, t, env('open'))).toBe(false)
    expect(holds(c, t, bareEnv(() => undefined))).toBeNull()
    const m = cmp('>', caseOf(variable(s.door), [[['open', 'closed'], num(3)]]), num(1))
    expect(checkError(c, m)).toBeNull()
    expect(holds(c, m, env('open'))).toBe(true)
    for (const x of [t, m]) expect(parseExpr(s.p, printExpr(x))).toEqual(x)
    const b = caseOf(variable(s.flag), [['true', num(1)], ['false', num(2)]])
    expect(checkError(c, b)).toBeNull()
    expect(checkError(c, caseOf(variable(s.flag), [['true', num(1)]]))).toMatch(/not covered: false/)
    const env2: Env = bareEnv((l) => (l.key === s.flag ? 'true' : undefined))
    expect(evalExpr(c, b, env2)).toBe(1)
    expect(parseExpr(s.p, printExpr(b))).toEqual(b)
    expect(parseExpr(s.p, 'match Door with open, closed -> 3; other -> 1')).toBeTruthy()
    expect(printExpr(m)).toContain('open, closed → 3')
  })
})


