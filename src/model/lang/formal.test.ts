import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import '../schema/register'
import { KINDS } from '../base/ids'
import { CMP_OPS, FNS, QUANTIFIERS, type Expr } from '../expr/ast'
import { and, between, caseOf, eq, every, iff, implies, inWords, lt, none, not, num, oneOf, or, some, count, ite, variable } from '../expr/build'
import { emptyProject } from '../project/create'
import { createItem } from '../project/edit'
import { Lane } from '../trace/lane'
import { bareEnv, holds, evalExpr, type Env } from './eval'
import type { Id } from '../base/ids'

/** The formalization (formal/hazardfox.tex, formal/lean) must say the same as the implementation: same constructs, same meaning of every shorthand. */
const root = path.resolve(__dirname, '../../..')
const formal = path.join(root, 'formal')
const read = (f: string) => fs.readFileSync(path.join(formal, f), 'utf8')
const coverage = JSON.parse(read('coverage.json')) as Record<string, Record<string, { class: string; lean?: string | null; role?: string }>>
const tex = read('hazardfox.tex')
const leanDir = path.join(formal, 'lean/Hazardfox')
const lean = fs.readdirSync(leanDir).filter((f) => f.endsWith('.lean')).map((f) => fs.readFileSync(path.join(leanDir, f), 'utf8')).join('\n')
const marked = new Set([...tex.matchAll(/^%% covers:(.*)$/gm)].flatMap((m) => m[1].trim().split(/\s+/)))

const srcModel = path.resolve(__dirname, '..')
const exprKinds = [...fs.readFileSync(path.join(srcModel, 'expr/ast.ts'), 'utf8').matchAll(/\| \{ k: '(\w+)'/g)].map((m) => m[1])
/** Fields of a kind that hold an `Expr`: a condition the formalization has to give a role. */
const conditionFields = (): string[] => ['stpa', 'domain'].flatMap((dir) => fs.readdirSync(path.join(srcModel, dir)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).flatMap((f) =>
  [...fs.readFileSync(path.join(srcModel, dir, f), 'utf8').split('\n').filter((l) => !/=>|\(/.test(l)).join('\n').matchAll(/\b(\w+): Expr(\[\])?( \| null)?\s*(?=[;}\n])/g)].map((m) => `${dir}/${f}:${m[1]}`)))

/** Enumerated fields of item kinds (`enums: { field: VALUES }` in a kind spec): each decides something the logic may need to say. */
const enumFields = (): string[] => ['stpa', 'domain'].flatMap((dir) => fs.readdirSync(path.join(srcModel, dir)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).flatMap((f) =>
  [...fs.readFileSync(path.join(srcModel, dir, f), 'utf8').matchAll(/enums: \{([^}]*)\}/g)].flatMap((m) => [...m[1].matchAll(/(\w+):/g)].map((k) => `${dir}/${f}:${k[1]}`))))

describe('formalization covers the implementation', () => {
  const groups: [string, string[]][] = [
    ['exprKinds', exprKinds], ['fns', [...FNS]], ['cmpOps', [...CMP_OPS]], ['quantifiers', [...QUANTIFIERS]], ['itemKinds', [...KINDS]], ['conditionFields', conditionFields()], ['enumFields', enumFields()],
  ]
  const short: Record<string, string> = { exprKinds: 'expr', fns: 'fn', cmpOps: 'op', quantifiers: 'quant', itemKinds: 'item', conditionFields: 'cond', enumFields: 'enum' }
  for (const [g, impl] of groups) {
    it(`${g}: implementation and coverage.json list the same`, () => {
      expect([...new Set(impl)].sort()).toEqual(Object.keys(coverage[g]).sort())
    })
    it(`${g}: every entry is marked in hazardfox.tex`, () => {
      const missing = Object.keys(coverage[g]).filter((k) => !marked.has(`${short[g]}:${k}`))
      expect(missing, `add "%% covers: ${short[g]}:<key>" next to where hazardfox.tex defines it`).toEqual([])
      const stale = [...marked].filter((m) => m.startsWith(short[g] + ':') && !(m.slice(short[g].length + 1) in coverage[g]))
      expect(stale).toEqual([])
    })
  }
  it('every core or derived entry with a Lean name is defined in formal/lean', () => {
    const missing: string[] = []
    for (const g of ['exprKinds', 'fns', 'cmpOps', 'quantifiers'])
      for (const [k, v] of Object.entries(coverage[g])) {
        if (v.class === 'extension' || v.lean == null) continue
        if (!new RegExp(`(\\||def)\\s+${v.lean}\\b`).test(lean)) missing.push(`${g}:${k} → ${v.lean}`)
      }
    expect(missing).toEqual([])
  })
  it('every theorem the tex names in its Theorems section is proved in formal/lean', () => {
    const tex = read('hazardfox.tex')
    const sec = tex.slice(tex.indexOf('\\section{Theorems}'), tex.indexOf('\\section{Keeping the formalization in sync}'))
    const names = [...sec.matchAll(/\\code\{([A-Za-z_\\]+)\}/g)].map((m) => m[1].replace(/\\_/g, '_')).filter((n) => !n.includes('-') && !n.includes('.'))
    expect(names.length).toBeGreaterThan(10)
    const missing = names.filter((n) => !new RegExp(`(theorem|def|lemma|structure|inductive)\\s+${n}\\b`).test(lean) && !['reach', 'unfold', 'refineUca', 'Expr', 'heldFor'].includes(n))
    expect(missing).toEqual([])
  })
  it('the Lean files contain no sorry', () => { expect(lean).not.toMatch(/\bsorry\b/) })
})

// ---- the derived forms mean what their definition over the core says (formal/lean/Hazardfox/Derived.lean), in every three-valued case
const T = ['true', 'false', undefined] as const
const setup = () => {
  let p = emptyProject()
  const e = createItem(p, 'entity', { title: 'Train', many: true } as never); p = e.project
  const mk = (title: string, extra: object) => { const r = createItem(p, 'variable', { title, parent: e.id, ...extra } as never); p = r.project; return r.id as Id<'variable'> }
  const x = mk('X', { type: 'range', min: 0, max: 100, unit: 'm' })
  const g = mk('G', { type: 'enum', states: ['a', 'b', 'c'] })
  return { p, train: e.id as Id<'entity'>, x, g }
}
const atoms = ['a', 'b'].map(inWords)
const envOf = (vals: Record<string, string | undefined>, over: Partial<Env> = {}): Env => bareEnv((l: Lane) => (l.kind === 'text' ? vals[l.text] : undefined), over)

describe('derived forms agree with their core definition', () => {
  const s = setup()
  const ctx = { p: s.p }
  const [a, b] = atoms
  const forms: [string, Expr, Expr][] = [
    ['or', or(a, b), not(and(not(a), not(b)))],
    ['imp', implies(a, b), or(not(a), b)],
    ['iff', iff(a, b), and(implies(a, b), implies(b, a))],
    ['or of none is false', or(), not(and())],
  ]
  for (const [name, derived, core] of forms)
    it(name, () => {
      for (const va of T) for (const vb of T) { const env = envOf({ a: va, b: vb }); expect(holds(ctx, derived, env), `${name} ${va} ${vb}`).toBe(holds(ctx, core, env)) }
    })
  it('≠ ≤ > ≥ over numbers, symbols', () => {
    const v = (n?: string) => bareEnv((l) => (l.kind === 'var' ? n : undefined))
    const X = variable(s.x)
    for (const n of ['3', '5', '7', undefined]) {
      const env = v(n)
      const r = (e: Expr) => holds(ctx, e, env)
      expect(r({ k: 'cmp', op: '≠', l: X, r: num(5) })).toBe(r(not(eq(X, num(5)))))
      expect(r({ k: 'cmp', op: '≤', l: X, r: num(5) })).toBe(r(not(lt(num(5), X))))
      expect(r({ k: 'cmp', op: '>', l: X, r: num(5) })).toBe(r(lt(num(5), X)))
      expect(r({ k: 'cmp', op: '≥', l: X, r: num(5) })).toBe(r(not(lt(X, num(5)))))
    }
  })
  it('in is an or of equalities', () => {
    for (const v of ['a', 'b', 'c', undefined]) {
      const env = bareEnv((l) => (l.kind === 'var' ? v : undefined))
      expect(holds(ctx, oneOf(variable(s.g), 'a', 'b'), env)).toBe(holds(ctx, or(eq(variable(s.g), { k: 'const', v: 'a' }), eq(variable(s.g), { k: 'const', v: 'b' })), env))
    }
  })
  it('match is a chain of ifs, unknown without a matching arm', () => {
    const arms: [string | string[], Expr][] = [['a', a], [['b', 'c'], not(a)]]
    const chain = ite(oneOf(variable(s.g), 'a'), a, ite(oneOf(variable(s.g), 'b', 'c'), not(a), { k: 'hole' }))
    for (const gv of ['a', 'b', 'c', undefined]) for (const va of T) {
      const env = bareEnv((l) => (l.kind === 'var' ? gv : l.kind === 'text' ? va : undefined))
      expect(holds(ctx, caseOf(variable(s.g), arms), env)).toBe(holds(ctx, chain, env))
    }
  })
  it('between is the conjunction of its bounds, also when a bound is unknown', () => {
    const X = variable(s.x)
    const env = (n?: string) => bareEnv((l) => (l.kind === 'var' ? n : undefined))
    for (const n of ['1', '5', '9', undefined]) expect(holds(ctx, between(X, num(2), num(8)), env(n))).toBe(holds(ctx, and(not(lt(X, num(2))), not(lt(num(8), X))), env(n)))
    // 9 ≤ 3 is false whatever the lower bound is
    const lo = variable(s.x)
    const e = bareEnv(() => undefined)
    expect(holds(ctx, between(num(9), lo, num(3)), e)).toBe(false)
    expect(holds(ctx, between(num(1), num(5), variable(s.x)), e)).toBe(false)
    expect(holds(ctx, between(num(4), num(2), variable(s.x)), e)).toBeNull()
  })
  it('quantifiers: all = not some not, none = not some', () => {
    const body = (n: string) => and(inWords(n))
    for (const ins of [[], ['t1'], ['t1', 't2']]) for (const va of T) for (const vb of T) {
      const env = envOf({ a: va, b: vb }, { instances: () => ins })
      const pairs: [Expr, Expr][] = [
        [every('t', s.train, a), not(some('t', s.train, not(a)))],
        [none('t', s.train, a), not(some('t', s.train, a))],
        [every('t', s.train, body('b')), not(some('t', s.train, not(body('b'))))],
      ]
      for (const [d, c] of pairs) expect(holds(ctx, d, env)).toBe(holds(ctx, c, env))
    }
  })
  it('count is unknown without instances', () => {
    expect(evalExpr(ctx, count('t', s.train, inWords('a')), envOf({ a: 'true' }, { instances: () => [] }))).toBeNull()
    expect(evalExpr(ctx, count('t', s.train, inWords('a')), envOf({ a: 'true' }, { instances: () => ['t1', 't2'] }))).toBe(2)
  })
})
