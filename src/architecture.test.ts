import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

/** Layering of src/model: each folder may import only from the folders below it (and itself); no file cycles. Tests are exempt.
 *  base (ids, kind registry, text) < project (generic item graph: Project, tree, labels, links) < types (value types: TypeSpec, named types, symbolic values) < expr (AST) < trace < lang (expression language semantics, knows the model only through `Scope`) < domain < stpa (concept modules: types, specs, queries) < operation < uca < simulation, diagram < validation < solver < examples */
const ALLOWED: Record<string, string[]> = {
  base: [],
  project: ['base'],
  types: ['base', 'project'],
  expr: ['base', 'project', 'types'],
  trace: ['base', 'project', 'expr'],
  lang: ['base', 'project', 'types', 'expr', 'trace'],
  domain: ['base', 'project', 'types', 'expr', 'trace', 'lang'],
  stpa: ['base', 'project', 'types', 'expr', 'trace', 'lang', 'domain'],
  operation: ['base', 'project', 'types', 'expr', 'trace', 'lang', 'domain', 'stpa'],
  uca: ['base', 'project', 'types', 'expr', 'trace', 'lang', 'domain', 'stpa', 'operation'],
  simulation: ['base', 'project', 'types', 'expr', 'trace', 'lang', 'domain', 'stpa', 'operation', 'uca'],
  diagram: ['base', 'project', 'types', 'expr', 'trace', 'lang', 'domain', 'stpa'],
  validation: ['base', 'project', 'types', 'expr', 'trace', 'lang', 'domain', 'stpa', 'operation', 'uca', 'simulation', 'diagram'],
  solver: ['base', 'project', 'types', 'expr', 'trace', 'lang', 'domain', 'stpa', 'operation', 'uca', 'simulation', 'diagram', 'validation'],
  examples: ['base', 'project', 'types', 'expr', 'trace', 'lang', 'domain', 'stpa', 'operation', 'uca', 'simulation', 'diagram', 'validation', 'solver'],
  schema: ['base', 'types', 'expr', 'trace', 'lang', 'domain', 'stpa'],
}

const src = __dirname
const files: string[] = []
const walk = (d: string) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(p)
  }
}
walk(src)

const resolve = (from: string, spec: string) => {
  const t = path.resolve(path.dirname(from), spec)
  return ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((e) => t + e).find((x) => fs.existsSync(x))
}
const edges = (f: string) =>
  [...fs.readFileSync(f, 'utf8').matchAll(/(?:from\s*|import\s*\(\s*)['"](\.{1,2}\/[^'"]*)['"]/g)].flatMap((m) => resolve(f, m[1]) ?? [])
const rel = (f: string) => path.relative(src, f).split(path.sep).join('/')
const layerOf = (f: string) => { const [a, b] = rel(f).split('/'); return a === 'model' ? b : a }

describe('architecture', () => {
  const model = files.filter((f) => rel(f).startsWith('model/'))

  it('every model file sits in a layer folder', () => {
    expect(model.filter((f) => !(layerOf(f) in ALLOWED)).map(rel)).toEqual([])
  })

  it('model imports only from model, downwards', () => {
    const bad: string[] = []
    for (const f of model) for (const t of edges(f)) {
      if (!rel(t).startsWith('model/')) bad.push(`${rel(f)} -> ${rel(t)} (outside model)`)
      else if (layerOf(t) !== layerOf(f) && !ALLOWED[layerOf(f)]?.includes(layerOf(t))) bad.push(`${rel(f)} -> ${rel(t)} (${layerOf(f)} must not import ${layerOf(t)})`)
    }
    expect(bad).toEqual([])
  })

  const noCycles = (scope: string[], prefix: string) => {
    const state = new Map<string, number>()
    const cycles: string[] = []
    const dfs = (f: string, stack: string[]) => {
      state.set(f, 1)
      stack.push(f)
      for (const t of edges(f)) {
        if (!rel(t).startsWith(prefix)) continue
        if (state.get(t) === 1) cycles.push([...stack.slice(stack.indexOf(t)), t].map(rel).join(' > '))
        else if (!state.has(t)) dfs(t, stack)
      }
      stack.pop()
      state.set(f, 2)
    }
    for (const f of scope) if (!state.has(f)) dfs(f, [])
    return cycles
  }

  it('model has no import cycles', () => expect(noCycles(model, 'model/')).toEqual([]))

  it('no import cycles between folders', () => {
    const dir = (f: string) => path.posix.dirname(rel(f))
    const out = new Map<string, Set<string>>()
    for (const f of files) for (const t of edges(f)) if (dir(f) !== dir(t)) (out.get(dir(f)) ?? out.set(dir(f), new Set()).get(dir(f))!).add(dir(t))
    const state = new Map<string, number>()
    const cycles: string[] = []
    const dfs = (d: string, stack: string[]) => {
      state.set(d, 1)
      stack.push(d)
      for (const t of out.get(d) ?? []) {
        if (state.get(t) === 1) cycles.push([...stack.slice(stack.indexOf(t)), t].join(' > '))
        else if (!state.has(t)) dfs(t, stack)
      }
      stack.pop()
      state.set(d, 2)
    }
    for (const d of out.keys()) if (!state.has(d)) dfs(d, [])
    expect(cycles).toEqual([])
  })

  it('ui has no import cycles and every file sits in a subfolder', () => {
    const ui = files.filter((f) => rel(f).startsWith('ui/'))
    expect(ui.filter((f) => rel(f).split('/').length < 3).map(rel)).toEqual([])
    expect(noCycles(ui, 'ui/')).toEqual([])
  })

  /** Top-level layering of src/: what each folder may import (besides itself). */
  const TOP: Record<string, string[]> = {
    model: [],
    state: ['model'],
    render: ['model'],
    export: ['model', 'render'],
    llm: ['model', 'state'],
    mcp: ['model', 'export', 'llm'],
    ui: ['model', 'state', 'render', 'export', 'llm'],
  }
  it('top-level folders import only what they may', () => {
    const bad: string[] = []
    for (const f of files) {
      const a = rel(f).split('/')[0]
      if (!(a in TOP)) continue
      for (const t of edges(f)) {
        const b = rel(t).split('/')[0]
        if (b !== a && !TOP[a].includes(b)) bad.push(`${rel(f)} -> ${rel(t)}`)
      }
    }
    expect(bad).toEqual([])
  })

  /** ui/common is the base of the UI: it imports no other ui folder. */
  it('ui/common imports no other ui folder', () => {
    const bad = files.filter((f) => rel(f).startsWith('ui/common/')).flatMap((f) => edges(f).filter((t) => rel(t).startsWith('ui/') && !rel(t).startsWith('ui/common/')).map((t) => `${rel(f)} -> ${rel(t)}`))
    expect(bad).toEqual([])
  })
})
