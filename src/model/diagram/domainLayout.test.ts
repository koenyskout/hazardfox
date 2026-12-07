import { describe, expect, it } from 'vitest'
import { medicationExampleProject } from '../examples/projects/domainExample'
import { layoutDomain, offsetLayout } from './domainLayout'
import { validate } from '../validation/validate'
import { exampleProject } from '../examples/projects/pumpExample'
import { computeLabels } from '../project/labels'
import { itemsOfKind } from '../project/tree'

describe('domain diagram layout', () => {
  it('places every entity and routes every relationship', async () => {
    const p = exampleProject()
    const l = await layoutDomain(p, computeLabels(p))
    expect(l.boxes.filter((b) => !b.assoc)).toHaveLength(itemsOfKind(p, 'entity').length)
    expect(l.boxes.filter((b) => b.assoc)).toHaveLength(itemsOfKind(p, 'relationship').filter((r) => !r.part).length)
    expect(l.edges.filter((e) => e.kind === 'rel')).toHaveLength(2 * itemsOfKind(p, 'relationship').filter((r) => !r.part).length)
    for (const b of l.boxes) expect(b.x + b.w).toBeLessThanOrEqual(l.width)
    for (const e of l.edges) expect(e.pts.length).toBeGreaterThanOrEqual(2)
  })

  it('lays out the large medication example without overlapping boxes, and it validates without errors', async () => {
    const p = medicationExampleProject()
    const l = await layoutDomain(p, computeLabels(p))
    expect(l.boxes.length).toBeGreaterThan(12)
    expect(l.edges.filter((e) => e.kind === 'rel').length).toBeGreaterThan(30)
    for (const a of l.boxes) for (const b of l.boxes) {
      if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
    }
    expect(validate(p).filter((i) => i.severity === 'error')).toEqual([])
  })
})

describe('offsetLayout parallel edges', () => {
  it('spreads edges between the same two boxes apart after a move', () => {
    const box = (id: string, x: number, y: number) => ({ id, x, y, w: 100, h: 30, head: id, title: id, attrs: [] }) as never
    const edge = (id: string) => ({ id, a: 'a', b: 'b', kind: 'rel', pts: [{ x: 0, y: 0 }, { x: 1, y: 1 }], label: id, fromCard: '', toCard: '', self: false }) as never
    const l = offsetLayout({ boxes: [box('a', 10, 10), box('b', 300, 10)], edges: [edge('e1'), edge('e2')], width: 500, height: 100 }, { b: { dx: 20, dy: 0 } })
    expect(l.edges[0].pts[0].y).not.toBe(l.edges[1].pts[0].y)
  })
})

describe('offsetLayout elbows', () => {
  it('parallel elbows do not cross, in all four directions', () => {
    const box = (id: string, x: number, y: number) => ({ id, x, y, w: 100, h: 30, head: id, title: id, attrs: [] }) as never
    const edge = (id: string) => ({ id, a: 'a', b: 'b', kind: 'rel', pts: [], label: id, fromCard: '', toCard: '', self: false }) as never
    const cross = (p: { x: number; y: number }[], q: { x: number; y: number }[]) => {
      const segs = (r: typeof p) => r.slice(1).map((b, i) => [r[i], b])
      return segs(p).some(([a, b]) => segs(q).some(([c, d]) => {
        const hv = (a.y === b.y) !== (c.y === d.y); if (!hv) return false
        const [h, v] = a.y === b.y ? [[a, b], [c, d]] : [[c, d], [a, b]]
        return v[0].x > Math.min(h[0].x, h[1].x) && v[0].x < Math.max(h[0].x, h[1].x) && h[0].y > Math.min(v[0].y, v[1].y) && h[0].y < Math.max(v[0].y, v[1].y)
      }))
    }
    for (const [bx, by] of [[300, 120], [-300, 120], [300, -120], [-300, -120]]) {
      const l = offsetLayout({ boxes: [box('a', 400, 200), box('b', 400 + bx, 200 + by)], edges: [edge('e1'), edge('e2')], width: 900, height: 500 }, { b: { dx: 0, dy: 1 } })
      expect(cross(l.edges[0].pts, l.edges[1].pts)).toBe(false)
    }
  })
})
