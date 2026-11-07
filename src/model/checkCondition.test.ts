import { describe, expect, it } from 'vitest'
import { loadExample } from './examples'
import { checkCondition } from './smtIssues'
import { and, not } from './lang'
import { itemsOfKind } from './tree'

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
})
