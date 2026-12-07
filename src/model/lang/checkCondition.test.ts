import { describe, expect, it } from 'vitest'
import { loadExample } from '../examples/examples'
import { checkCondition, checkOperation } from '../solver/feasibility'
import { and, not } from '../expr/build'
import { itemsOfKind } from '../project/tree'



describe('checkCondition', () => {
  it('finds a small example for a hazard and a conflict for its contradiction', async () => {
    const p = loadExample('eshop')
    const h = itemsOfKind(p, 'hazard').find((x) => x.when)!
    const r = await checkCondition(p, h.when!)
    expect(r.status).toBe('sat')
    if (r.status === 'sat') { expect(r.instances).toBeLessThanOrEqual(2); expect(r.diagram.boxes.length).toBeGreaterThan(0); for (const e of r.diagram.edges) expect(e.pts.length).toBeGreaterThanOrEqual(2) }
    const n = await checkCondition(p, and(h.when!, not(h.when!)))
    expect(n.status).toBe('never')
    if (n.status === 'never') expect(n.core.length).toBeGreaterThan(0)
  }, 60000)

  it('shows an operation before and after, and a conflict when its post contradicts its pre', async () => {
    const p = loadExample('eshop')
    const ops = itemsOfKind(p, 'operation').filter((o) => o.post.length)
    expect(ops.length).toBeGreaterThan(0)
    const r = await checkOperation(p, ops[0])
    expect(r.status).toBe('sat')
    if (r.status === 'sat') { expect(r.before.boxes.length).toBeGreaterThan(0); expect(r.changes.length).toBeGreaterThan(0) }
    const n = await checkOperation(p, { ...ops[0], pre: and(ops[0].pre!, not(ops[0].pre!)) })
    expect(n.status).toBe('never')
    if (n.status === 'never') expect(n.core.some((c) => c.from === 'pre')).toBe(true)
  }, 60000)
})


