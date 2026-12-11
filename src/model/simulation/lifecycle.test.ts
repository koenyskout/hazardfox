import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/builder/build'
import { eq, is, quant, some } from '../expr/build'
import type { Expr } from '../expr/ast'
import { analyzeTrace } from './analysis'
import { replay } from './replay'
import { reach } from './reach'
import { smtIssues } from '../solver/issues'
import { validate } from '../validation/validate'
import { checkOperation } from '../solver/feasibility'
import { entityOperation } from '../operation/entityOperation'
import { createItem, deleteItems } from '../project/edit'
import { parseExpr } from '../lang/text/parse'
import { formatExpr } from '../lang/text/print'
import { Lane } from '../trace/lane'
import type { Trace, TraceEvent } from '../trace/types'

const T: Expr = { k: 'const', v: 'true' }
/** Orders are created by Place (with their customer) and deleted by Cancel; every existing order has exactly one customer. */
const shop = (placeRows = true) => {
  const b = projectBuilder()
  const customer = b.entity('Customer', { many: true }), order = b.entity('Order', { many: true, lifecycle: 'created' })
  const by = b.relationship('placed by', order, customer, '*', '1')
  const R = b.predicate(by)
  const place = b.operation('Place', { params: [{ name: 'o', entity: order, new: true }, { name: 'c', entity: customer }], post: [placeRows ? eq({ k: 'var', id: R, at: ['o', 'c'], next: true }, T) : { k: 'member', name: 'o', entity: order, next: true }] })
  const cancel = b.operation('Cancel', { params: [{ name: 'o', entity: order }], post: [{ k: 'not', e: { k: 'member', name: 'o', entity: order, next: true } }] })
  return { b, p: b.project, customer, order, R, place, cancel }
}
const step = (events: TraceEvent[], values: [Lane, string][] = []) => ({ t: '', note: '', values: new Map(values), events })
const occurs = (on: string, args: Record<string, string>): TraceEvent => ({ on: on as never, what: 'occurs', args })

describe('created entities', () => {
  it('an instance exists from the step that creates it until the one that deletes it; quantifiers range over the existing ones', () => {
    const { p, order, customer, R, place, cancel } = shop()
    const t: Trace = { lanes: [Lane.variable(R, ['o1', 'c1'])], steps: [step([]), step([occurs(place, { o: 'o1', c: 'c1' })]), step([occurs(cancel, { o: 'o1' })])] }
    const r = replay(p, t)
    const anyOrder = some('o', order, T), linked = quant('all', 'o', order, quant('some', 'c', customer, is(R, 'true', 'o', 'c')))
    expect(r.steps().map((s) => s.holds(anyOrder))).toEqual([false, true, false])
    expect(r.steps().map((s) => s.holds(linked))).toEqual([true, true, true])
    // a deleted order has no links any more
    const link = quant('some', 'o', order, quant('some', 'c', customer, is(R, 'true', 'o', 'c')))
    expect(r.steps().map((s) => s.holds(link))).toEqual([false, true, false])
    expect(analyzeTrace(p, t).filter((f) => f.type === 'existence' || (f.type === 'property' && f.why === 'cardinality'))).toEqual([])
  })
  it('flags acting on an instance before it exists, creating one twice and values of a missing instance', () => {
    const { p, R, place, cancel } = shop()
    const t: Trace = { lanes: [], steps: [step([occurs(cancel, { o: 'o1' })], [[Lane.variable(R, ['o1', 'c1']), 'true']]), step([occurs(place, { o: 'o1', c: 'c1' })]), step([occurs(place, { o: 'o1', c: 'c1' })])] }
    const ex = analyzeTrace(p, t).flatMap((f) => (f.type === 'existence' ? [`${f.step}:${f.why}`] : []))
    expect(ex).toEqual(['0:absent', '0:value', '2:exists'])
  })
  it('flags a created entity that no operation creates, and the fix adds one', () => {
    const { p, order, place } = shop()
    const rule = (q: typeof p) => validate(q).filter((i) => i.rule === 'entity-never-created').map((i) => i.message)
    expect(rule(p)).toEqual([])
    const q = deleteItems(p, [place])
    expect(rule(q)).toEqual([expect.stringContaining('Cancel deletes them')])
    const o = entityOperation(q, order)!
    expect(o.params).toEqual([{ name: 'order', entity: order, new: true }])
    expect(rule(createItem(q, 'operation', o).project)).toEqual([])
  })
  it('the before/after example draws a new instance only after and a deleted one only before', async () => {
    const { p, place, cancel } = shop()
    const boxes = (l: { boxes: { head: string; mark?: string }[] }) => l.boxes.map((b) => `${b.head.split(' : ')[0]}${b.mark ? ':' + b.mark : ''}`).sort()
    const pl = await checkOperation(p, p.items[place] as never)
    if (pl.status !== 'sat') throw new Error(pl.status)
    expect(boxes(pl.before)).not.toContain('o')
    expect(boxes(pl.after)).toContain('o:add')
    expect(pl.changes[0]).toBe('o is created')
    const ca = await checkOperation(p, p.items[cancel] as never)
    if (ca.status !== 'sat') throw new Error(ca.status)
    expect(boxes(ca.before)).toContain('o:del')
    expect(boxes(ca.after)).not.toContain('o')
    expect(ca.changes).toContain('o is deleted')
  }, 30000)
  it('reads and writes o in Order and delete o', () => {
    const { p, order, cancel } = shop()
    const c = p.items[cancel] as never as { post: Expr[] }
    expect(formatExpr(c.post[0], (id) => p.items[id]?.title ?? id)).toBe('delete o')
    expect(parseExpr(p, 'delete o', undefined, { o: order })).toEqual(c.post[0])
    expect(parseExpr(p, "o in Order'", undefined, { o: order })).toEqual({ k: 'member', name: 'o', entity: order, next: true })
  })
  it('the search creates instances from unused names', () => {
    const { p, order, customer, R } = shop()
    const goal = quant('some', 'o', order, quant('some', 'c', customer, is(R, 'true', 'o', 'c')))
    const start = new Map([[Lane.variable(R, ['', 'c1']), 'false']]) as Map<Lane, string>
    const r = reach(p, new Map([...start].filter(() => false)), goal, { instances: (e) => (e === customer ? ['c1'] : []) })
    expect(r.found).toBe(true)
    expect(r.path.map((e) => e.args)).toEqual([{ o: 'order1', c: 'c1' }])
  })
  it('the solver: creating keeps the cardinality, forgetting the link breaks it', async () => {
    const ok = shop(), bad = shop(false)
    const card = async (s: ReturnType<typeof shop>) => (await smtIssues(s.p)).filter((i) => i.rule === 'rel-cardinality').map((i) => i.item)
    expect(await card(ok)).toEqual([])
    expect(await card(bad)).toEqual([bad.place])
  })
})
