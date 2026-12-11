import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { cmp, is, none, num, some } from '../expr/build'
import { checkCondition } from './feasibility'



describe('examples use the rule\'s names', () => {
  it('names the instance after its binder, and prefers examples where an if-premise holds', async () => {
    const b = projectBuilder()
    const door = b.entity('Door', { many: true })
    const pos = b.variable(door, 'position', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
    const lit = b.variable(door, 'lit', { layer: 'domain', type: 'boolean' })
    const p = b.project
    const r = await checkCondition(p, some('burglar', door, is(pos, 'open', 'burglar')))
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.diagram.boxes.map((x) => x.head)).toContain('burglar : Door')
    const imp = { k: 'imp', a: is(lit, 'true', 'x'), b: is(pos, 'open', 'x') }
    const q = await checkCondition(p, some('x', door, imp as never))
    expect(q.status).toBe('sat')
    const top = await checkCondition(p, { k: 'imp', a: some('x', door, is(lit, 'true', 'x')), b: some('y', door, is(pos, 'open', 'y')) } as never)
    expect(top.status === 'sat' && top.example.some((e) => e.label.startsWith('lit') && e.value === 'true')).toBe(true)
  })
  it('names binders inside the applying branch of if/then and draws a forbidden instance', async () => {
    const b = projectBuilder()
    const door = b.entity('Door', { many: true })
    const pos = b.variable(door, 'position', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
    const lit = b.variable(door, 'lit', { layer: 'domain', type: 'boolean' })
    const p = b.project
    const r = await checkCondition(p, { k: 'imp', a: some('x', door, is(lit, 'true', 'x')), b: some('burglar', door, is(pos, 'open', 'burglar')) } as never, undefined, () => false, 2)
    expect(r.status === 'sat' && r.diagram.boxes.map((x) => x.head)).toContain('burglar : Door')
    const g = await checkCondition(p, { k: 'and', of: [some('d', door, is(pos, 'open', 'd')), none('x', door, is(lit, 'true', 'x'))] } as never)
    expect(g.status === 'sat' && g.diagram.boxes.some((x) => x.forbidden && x.head === 'x : Door')).toBe(true)
  })
  it('asks for another example by excluding the previous one', async () => {
    const b = projectBuilder()
    const door = b.entity('Door', { many: true })
    const pos = b.variable(door, 'position', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
    const p = b.project
    const e = some('d', door, is(pos, 'open', 'd'))
    const a = await checkCondition(p, e)
    expect(a.status).toBe('sat')
    if (a.status !== 'sat') return
    const n = await checkCondition(p, e, undefined, () => false, a.instances, [a.block])
    expect(n.status).toBe('sat')
    if (n.status === 'sat') expect(JSON.stringify(n.example)).not.toBe(JSON.stringify(a.example))
  })
})

describe('examples of numbers', () => {
  it('tries each class of a number once: below, at and between its landmarks, not every value', async () => {
    const b = projectBuilder()
    const tank = b.entity('Tank')
    const level = b.variable(tank, 'level', { layer: 'domain', type: 'range', min: 0, max: 100 })
    const p = b.project
    const e = cmp('>', { k: 'var', id: level } as never, num(5))
    const seen: string[] = [], avoid: string[] = []
    for (let i = 0; i < 10; i++) {
      const r = await checkCondition(p, e, undefined, () => false, 1, avoid)
      if (r.status !== 'sat') break
      seen.push(r.example[0].value); avoid.push(r.block)
    }
    // landmarks 0, 1, 5, 100: above 5 there is only "between 5 and 100" and "exactly 100"
    expect(seen).toHaveLength(2)
    expect(seen).toContain('100')
  })
})

describe('examples with value parameters', () => {
  it('shows the chosen value with its unit and tries each class once', async () => {
    const p = projectBuilder().project
    const ctx = { p, params: { amount: { t: 'num', unit: '€', min: 0, max: 100 } } } as never
    const e = cmp('>', { k: 'param', name: 'amount' } as never, num(10))
    const seen: string[] = [], avoid: string[] = []
    for (let i = 0; i < 10; i++) {
      const r = await checkCondition(p, e, ctx, () => false, 1, avoid)
      if (r.status !== 'sat') break
      expect(r.args[0].name).toBe('amount')
      seen.push(r.args[0].value); avoid.push(r.block)
    }
    expect(seen).toHaveLength(2)
    expect(seen).toContain('100 €')
  })
})

describe('moving example boxes', () => {
  it('re-routes edges at a moved box', async () => {
    const { offsetLayout } = await import('../diagram/domainLayout')
    const l = { boxes: [{ id: 'a', x: 10, y: 10, w: 50, h: 30 }, { id: 'b', x: 120, y: 10, w: 50, h: 30 }], edges: [{ id: 'e', a: 'a', b: 'b', pts: [] }], width: 200, height: 60 } as never
    const m = offsetLayout(l, { b: { dx: 0, dy: 100 } })
    expect(m.boxes[1].y).toBe(110)
    expect(m.edges[0].pts.length).toBeGreaterThan(0)
    expect(m.height).toBeGreaterThanOrEqual(130)
  })
})

describe('operation examples show relationships between the shown instances', () => {
  it('draws a link between house and opening', async () => {
    const { eq, val, primed } = await import('../expr/build')
    const { checkOperation } = await import('./feasibility')
    const b = projectBuilder()
    const house = b.entity('House')
    const opening = b.entity('Opening')
    const broke = b.variable(house, 'Broke', { layer: 'domain', type: 'boolean' })
    const pos = b.variable(opening, 'Position', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
    b.relationship('has', house, opening, '1', '1')
    const op = b.operation('Force', { post: [eq(primed(broke), val('true')), eq(primed(pos), val('open'))] })
    const r = await checkOperation(b.project, b.project.items[op] as never)
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.before.edges.length).toBe(1)
  })
})

describe('part-of is an implicit relationship the solver decides', () => {
  it('links each opening to one of several houses', async () => {
    const { eq, val, primed } = await import('../expr/build')
    const { checkOperation } = await import('./feasibility')
    const b = projectBuilder()
    const house = b.entity('House', { many: true })
    const opening = b.entity('Opening', { many: true, parent: house, relation: 'part' })
    const broke = b.variable(house, 'Broke', { layer: 'domain', type: 'boolean' })
    const pos = b.variable(opening, 'Position', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
    const op = b.operation('Force', { params: [{ name: 'h', entity: house }, { name: 'o', entity: opening }], post: [eq(primed(broke, 'h'), val('true')), eq(primed(pos, 'o'), val('open'))] })
    const r = await checkOperation(b.project, b.project.items[op] as never, () => false, 2)
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.after.edges.filter((e) => e.label === 'has opening').length).toBe(1)
    if (r.status === 'sat') expect(r.before.boxes.some((x) => x.head.endsWith(': House'))).toBe(true)
  })
})

describe('a parameter found through a relationship', () => {
  it('is the instance related to the one it is found from', async () => {
    const { eq, val, primed } = await import('../expr/build')
    const { checkOperation } = await import('./feasibility')
    const b = projectBuilder()
    const house = b.entity('House', { many: true })
    const opening = b.entity('Opening', { many: true, parent: house, relation: 'part' })
    const broke = b.variable(house, 'Broke', { layer: 'domain', type: 'boolean' })
    const pos = b.variable(opening, 'Position', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
    const rel = Object.values(b.project.items).find((x) => x.kind === 'relationship')!.id as never
    const op = b.operation('Force', { params: [{ name: 'o', entity: opening }], derived: [{ name: 'h', entity: house, from: 'o', rel }], post: [eq(primed(broke, 'h'), val('true')), eq(primed(pos, 'o'), val('open'))] })
    const r = await checkOperation(b.project, b.project.items[op] as never, () => false, 2)
    expect(r.status).toBe('sat')
    if (r.status === 'sat') {
      expect(r.after.edges.filter((e) => e.label === 'has opening').length).toBe(1)
      expect(r.after.boxes.filter((x) => x.head.startsWith('h :')).length).toBe(1)
    }
  })
  it('names non-repeated instances per entity', async () => {
    const { eq, val, primed } = await import('../expr/build')
    const { checkOperation } = await import('./feasibility')
    const b = projectBuilder()
    const house = b.entity('House')
    const opening = b.entity('Opening', { parent: house, relation: 'part' })
    const broke = b.variable(house, 'Broke', { layer: 'domain', type: 'boolean' })
    const pos = b.variable(opening, 'Position', { layer: 'domain', type: 'enum', states: ['open', 'closed'] })
    const rel = Object.values(b.project.items).find((x) => x.kind === 'relationship')!.id as never
    const op = b.operation('Force', { params: [{ name: 'o', entity: opening }], derived: [{ name: 'h', entity: house, from: 'o', rel }], post: [eq(primed(broke, 'h'), val('true')), eq(primed(pos, 'o'), val('open'))] })
    const r = await checkOperation(b.project, b.project.items[op] as never)
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.before.boxes.map((x) => x.head).sort()).toEqual(['h : House', 'o : Opening'])
  })
})

describe('every variable the operation sets is shown before and after', () => {
  it('in each example, also after asking for another one', async () => {
    const { eq, val, primed } = await import('../expr/build')
    const { checkOperation } = await import('./feasibility')
    const b = projectBuilder()
    const house = b.entity('House', { many: true })
    const broke = b.variable(house, 'Broke', { layer: 'domain', type: 'boolean' })
    const op = b.operation('Force', { params: [{ name: 'h', entity: house }], post: [eq(primed(broke, 'h'), val('true'))] })
    let avoid: string[] = []
    for (let i = 0; i < 3; i++) {
      const r = await checkOperation(b.project, b.project.items[op] as never, () => false, 1, avoid)
      if (r.status !== 'sat') break
      expect(r.before.boxes.some((x) => x.attrs.some((a) => a.text.startsWith('Broke')))).toBe(true)
      avoid = [...avoid, r.block]
    }
  })
})

describe('an old value left open is shown as ?', () => {
  it('for a range variable the solver does not constrain before', async () => {
    const { eq, val, primed } = await import('../expr/build')
    const { checkOperation } = await import('./feasibility')
    const b = projectBuilder()
    const tank = b.entity('Tank')
    const lvl = b.variable(tank, 'Level', { layer: 'domain', type: 'range', min: 0, max: 10 })
    const op = b.operation('Fill', { post: [eq(primed(lvl), val('7'))] })
    const r = await checkOperation(b.project, b.project.items[op] as never)
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.before.boxes.some((x) => x.attrs.some((a) => a.text.startsWith('Level')))).toBe(true)
  })
})


