import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/build'
import { handbookExampleProject } from '../examples/projects/handbookExamples'
import { updateItem } from '../core/ops'
import { publishedExampleProject } from '../examples/projects/publishedExamples'
import { applyOverrides, layoutStructure } from './structure'

describe('control structure layout', () => {
  it('puts controller above process, nests children, routes feedback', async () => {
    const b = projectBuilder()
    const mk = b.add
    const sys = mk('node', { title: 'Plant', role: 'external' })
    const c = mk('node', { title: 'Controller', role: 'controller' })
    const a = mk('node', { title: 'Valve actuator', role: 'process', parent: sys })
    const pr = mk('node', { title: 'Process', role: 'process', parent: sys })
    mk('ca', { title: 'open', from: c, to: a })
    mk('ca', { title: 'flow', from: a, to: pr })
    mk('feedback', { title: 'level', from: pr, to: c })
    const p = b.project
    const l = await layoutStructure(p)
    expect(l.nodes[c].y).toBeLessThan(l.nodes[a].y)
    expect(l.nodes[a].y).toBeLessThan(l.nodes[pr].y)
    expect(l.nodes[sys].compound).toBe(true)
    expect(l.nodes[a].x).toBeGreaterThanOrEqual(l.nodes[sys].x)
    expect(l.edges).toHaveLength(3)
    const d = applyOverrides(p, l)
    expect(d.width).toBeGreaterThan(100)
    // moving a node re-routes its arrows orthogonally to the new position
    const moved = applyOverrides(updateItem(p, pr, { nudge: { dx: 200, dy: 0 } }), l)
    const e = moved.edges.find((x) => x.to === pr)!
    const box = moved.nodes.find((n) => n.id === pr)!
    const end = e.points[e.points.length - 1]
    expect(end.x).toBeGreaterThanOrEqual(box.x)
    expect(end.x).toBeLessThanOrEqual(box.x + box.w)
    e.points.slice(1).forEach((q, i) => expect(q.x === e.points[i].x || q.y === e.points[i].y).toBe(true))
    // a straight vertical arrow slides sideways when dragged, but stays inside both boxes
    const ca = Object.values(p.items).find((x) => x.kind === 'ca' && x.from === c && x.to === a)!.id
    const x0 = d.edges.find((x) => x.id === ca)!.points[0].x
    const slid = applyOverrides(updateItem(p, ca, { bend: { dx: 15, dy: 0 } }), l).edges.find((x) => x.id === ca)!
    expect(slid.points[0].x).toBeGreaterThan(x0)
    expect(slid.points[0].x).toBe(slid.points[1].x)
    // a label can be moved relative to its arrow; it keeps the offset when the arrow moves
    const l0 = d.edges.find((x) => x.id === ca)!.label!
    const l1 = applyOverrides(updateItem(p, ca, { labelShift: { dx: 30, dy: -12 } }), l).edges.find((x) => x.id === ca)!.label!
    expect(l1.x - l0.x).toBeCloseTo(30)
    expect(l1.y - l0.y).toBeCloseTo(-12)
    const far = applyOverrides(updateItem(p, ca, { bend: { dx: 5000, dy: 0 } }), l)
    const cb = far.nodes.find((n) => n.id === c)!
    expect(far.edges.find((x) => x.id === ca)!.points[0].x).toBeLessThanOrEqual(cb.x + cb.w)
  })

  it('information flows between controllers leave and arrive at the sides of the boxes', async () => {
    const b = projectBuilder()
    const mk = b.add
    const a = mk('node', { title: 'Controller A', role: 'controller' })
    const c = mk('node', { title: 'Controller B', role: 'controller' })
    const pr = mk('node', { title: 'Process', role: 'process' })
    mk('ca', { title: 'act A', from: a, to: pr })
    mk('ca', { title: 'act B', from: c, to: pr })
    const inf = mk('information', { title: 'Current intent and status', from: a, to: c })
    const inf2 = mk('information', { title: 'Acknowledge', from: c, to: a })
    const p = b.project
    const l = await layoutStructure(p)
    const sides = (d: ReturnType<typeof applyOverrides>) => {
      for (const id of [inf, inf2]) {
        const e = d.edges.find((x) => x.id === id)!
        expect(e.kind).toBe('information')
        const A = d.nodes.find((n) => n.id === e.from)!, B = d.nodes.find((n) => n.id === e.to)!
        const s = e.points[0], t = e.points[e.points.length - 1]
        expect(Math.min(Math.abs(s.x - A.x), Math.abs(s.x - A.x - A.w))).toBeLessThan(1)
        expect(Math.min(Math.abs(t.x - B.x), Math.abs(t.x - B.x - B.w))).toBeLessThan(1)
        e.points.slice(1).forEach((q, i) => expect(q.x === e.points[i].x || q.y === e.points[i].y).toBe(true))
      }
    }
    expect(l.nodes[a].y).toBe(l.nodes[c].y)
    sides(applyOverrides(p, l))
    sides(applyOverrides(updateItem(p, c, { nudge: { dx: 60, dy: 90 } }), l))
  })

  it('moving a controller sideways keeps arrows apart (no crossing, overlap, or crowding)', async () => {
    const p0 = publishedExampleProject('pub-aeb')
    const l = await layoutStructure(p0)
    const aeb = Object.values(p0.items).find((x) => x.kind === 'node' && x.title === 'AEB controller')!.id
    const crossings = (p = p0) => {
      const d = applyOverrides(p, l)
      const sg = d.edges.flatMap((e) => e.points.slice(1).map((q, i) => ({ e, a: e.points[i], b: q })))
      let n = 0
      for (const v of sg) for (const h of sg) {
        if (v.e === h.e || Math.abs(v.a.x - v.b.x) > 1 || Math.abs(h.a.y - h.b.y) > 1) continue
        if (v.a.x > Math.min(h.a.x, h.b.x) + 1 && v.a.x < Math.max(h.a.x, h.b.x) - 1 && h.a.y > Math.min(v.a.y, v.b.y) + 1 && h.a.y < Math.max(v.a.y, v.b.y) - 1) n++
      }
      for (const u of sg) for (const v of sg) {
        if (u.e.id >= v.e.id || Math.abs(u.a.x - u.b.x) > 1 || Math.abs(v.a.x - v.b.x) > 1 || Math.abs(u.a.x - v.a.x) > 4) continue
        if (Math.min(Math.max(u.a.y, u.b.y), Math.max(v.a.y, v.b.y)) - Math.max(Math.min(u.a.y, u.b.y), Math.min(v.a.y, v.b.y)) > 6) n++
      }
      // arrows keep SEP between them and MARGIN from the corner of the box they meet
      const ends: Record<string, number[]> = {}
      for (const e of d.edges) for (const [i, j, id] of [[0, 1, e.from], [e.points.length - 1, e.points.length - 2, e.to]] as const) {
        const nb = d.nodes.find((x) => x.id === id)!, q = e.points[i], k = e.points[j]
        const v = Math.abs(q.x - k.x) < 1
        const t = v ? q.x : q.y, lo = v ? nb.x : nb.y, hi = v ? nb.x + nb.w : nb.y + nb.h
        if (t - lo < 15.5 || hi - t < 15.5) n++
        const key = id + (v ? (Math.abs(q.y - nb.y) < 1 ? 't' : 'b') : (Math.abs(q.x - nb.x) < 1 ? 'l' : 'r'))
        ;(ends[key] ??= []).push(t)
      }
      for (const w of Object.values(ends)) { w.sort((a, b) => a - b); for (let i = 1; i < w.length; i++) if (w[i] - w[i - 1] < 19.5) n++ }
      return n
    }
    const bad: number[] = []
    for (let dx = -300; dx <= 300; dx += 10) bad.push(...(crossings(updateItem(p0, aeb, { nudge: { dx, dy: 0 } })) > 2 ? [dx] : []))
    expect(bad).toEqual([])
  })

  it('arrows leave and arrive vertically on a top or bottom edge, never at a side, also after moving nodes', async () => {
    const p0 = publishedExampleProject('pub-aeb')
    const l = await layoutStructure(p0)
    const nodes = Object.values(p0.items).filter((x) => x.kind === 'node')
    for (const n of nodes) for (const [dx, dy] of [[0, 0], [-200, 0], [150, 0], [0, 300], [-120, 250], [0, -80]]) {
      const d = applyOverrides(updateItem(p0, n.id, { nudge: { dx, dy } }), l)
      for (const e of d.edges) {
        const a = d.nodes.find((x) => x.id === e.from)!, b = d.nodes.find((x) => x.id === e.to)!
        const s = e.points[0], t = e.points[e.points.length - 1]
        const onTopBottom = (q: { x: number; y: number }, bx: typeof a) => Math.abs(q.y - bx.y) < 1 || Math.abs(q.y - (bx.y + bx.h)) < 1
        expect(onTopBottom(s, a) && onTopBottom(t, b) && s.x === e.points[1].x && t.x === e.points[e.points.length - 2].x, `${n.title} ${dx},${dy} ${e.kind}`).toBe(true)
        e.points.slice(1).forEach((q, i) => expect(q.x === e.points[i].x || q.y === e.points[i].y).toBe(true))
      }
    }
  })

  it('dragging an arrow keeps every segment horizontal or vertical', async () => {
    const p0 = publishedExampleProject('pub-aeb')
    const l = await layoutStructure(p0)
    const arrows = Object.values(p0.items).filter((x) => x.kind === 'ca' || x.kind === 'feedback')
    for (const it of arrows) for (const [dx, dy] of [[30, 0], [-60, 20], [0, 40], [500, -90], [-500, 90]]) {
      const e = applyOverrides(updateItem(p0, it.id, { bend: { dx, dy } }), l).edges.find((x) => x.id === it.id)!
      e.points.slice(1).forEach((q, i) => expect(q.x === e.points[i].x || q.y === e.points[i].y, `${it.kind} ${dx},${dy}`).toBe(true))
    }
  })
})

describe('moved diagrams', () => {
  it('re-routed arrows avoid boxes and do not overlap, after random moves', async () => {
    const p0 = publishedExampleProject('pub-vtt-am')
    const l = await layoutStructure(p0)
    const nodes = Object.values(p0.items).filter((x) => x.kind === 'node')
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    let through = 0
    for (let k = 0; k < 20; k++) {
      let p = p0
      for (let j = 0; j < 2; j++) p = updateItem(p, nodes[Math.floor(rnd() * nodes.length)].id, { nudge: { dx: Math.round((rnd() - 0.5) * 500), dy: Math.round((rnd() - 0.5) * 250) } })
      const d = applyOverrides(p, l)
      for (const e of d.edges) e.points.slice(1).forEach((q, i) => {
        const a = e.points[i]
        for (const n of d.nodes) if (!n.compound && n.id !== e.from && n.id !== e.to && Math.max(a.x, q.x) > n.x + 1 && Math.min(a.x, q.x) < n.x + n.w - 1 && Math.max(a.y, q.y) > n.y + 1 && Math.min(a.y, q.y) < n.y + n.h - 1) through++
      })
    }
    expect(through).toBeLessThan(6)
  })
})

describe('element height', () => {
  it('a container grows to contain a child moved outside it', async () => {
    const { split } = await import('../core/ops')
    const p0 = (await import('../examples/projects/handbookExamples')).handbookExampleProject('hb-cs-proscan')
    const n = Object.values(p0.items).find((x) => x.kind === 'node' && x.title.startsWith('Operations'))!
    const { project, ids } = split(p0, n.id, ['x1', 'x2'])
    const l = await layoutStructure(project)
    const d = applyOverrides(updateItem(project, ids[0], { nudge: { dx: 300, dy: 200 } }), l)
    const c = d.nodes.find((x) => x.id === ids[0])!, o = d.nodes.find((x) => x.id === n.id)!
    expect(o.x + o.w).toBeGreaterThanOrEqual(c.x + c.w)
    expect(o.y + o.h).toBeGreaterThanOrEqual(c.y + c.h)
    // ...and pushes other boxes away instead of overlapping them
    const sib = (a: { id: string }, b: { id: string }) => project.items[a.id].parent === project.items[b.id].parent
    for (const a of d.nodes) for (const b of d.nodes) {
      if (a.id >= b.id || !sib(a, b)) continue
      expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0).toBe(false)
    }
  })
  it('a split element is only as tall as its children need', async () => {
    const { split } = await import('../core/ops')
    const p0 = (await import('../examples/projects/handbookExamples')).handbookExampleProject('hb-cs-proscan')
    const n = Object.values(p0.items).find((x) => x.kind === 'node' && x.title.startsWith('Operations'))!
    const { project, ids } = split(p0, n.id, ['x1', 'x2'])
    const l = await layoutStructure(project)
    const bottom = Math.max(...ids.map((i) => l.nodes[i].y + l.nodes[i].h))
    expect(l.nodes[n.id].y + l.nodes[n.id].h).toBeLessThanOrEqual(bottom + 17)
  })
  it('extra height enlarges leaf and parent elements', async () => {
    const p = (await import('../examples/projects/handbookExamples')).handbookExampleProject('hb-cs-proscan')
    for (const n of Object.values(p.items).filter((x) => x.kind === 'node').slice(0, 3)) {
      const a = (await layoutStructure(p)).nodes[n.id], b = (await layoutStructure(updateItem(p, n.id, { tall: 80 }))).nodes[n.id]
      expect(b.h).toBeGreaterThanOrEqual(a.h + 79)
    }
    // minH is the displayed height without extra height, so a resize drag starts from the actual size
    for (const n of Object.values((await layoutStructure(p)).nodes)) expect(n.minH).toBe(n.h)
  })
})

describe('information arrows: routing across levels and element types', () => {
  type D = ReturnType<typeof applyOverrides>
  /** every information arrow: ends on a left/right side, orthogonal, no segment through a node other than its own ends, endpoints apart */
  const check = (d: D) => {
    const bad: string[] = []
    for (const e of d.edges.filter((x) => x.kind === 'information')) {
      const A = d.nodes.find((n) => n.id === e.from)!, B = d.nodes.find((n) => n.id === e.to)!
      const s = e.points[0], t = e.points[e.points.length - 1]
      const side = (q: { x: number }, N: typeof A) => Math.min(Math.abs(q.x - N.x), Math.abs(q.x - N.x - N.w)) < 1
      if (!side(s, A) || !side(t, B)) bad.push(`${e.text}: not on a side`)
      e.points.slice(1).forEach((q, i) => { const p = e.points[i]; if (p.x !== q.x && p.y !== q.y) bad.push(`${e.text}: diagonal`) })
      for (const N of d.nodes) {
        if (N.id === e.from || N.id === e.to) continue
        if (N.compound) continue // containers may be crossed
        e.points.slice(1).forEach((q, i) => {
          const p = e.points[i]
          if (Math.max(p.x, q.x) > N.x + 1 && Math.min(p.x, q.x) < N.x + N.w - 1 && Math.max(p.y, q.y) > N.y + 1 && Math.min(p.y, q.y) < N.y + N.h - 1) bad.push(`${e.text}: crosses ${N.lines[0]}`)
        })
      }
      if (e.points.length > 9) bad.push(`${e.text}: ${e.points.length} points`)
    }
    return bad
  }
  const chain = () => {
    const b = projectBuilder(), mk = b.add
    const top = mk('node', { title: 'Top', role: 'controller' })
    const mid = mk('node', { title: 'Mid', role: 'controller' })
    const low = mk('node', { title: 'Low', role: 'controller' })
    const pr = mk('node', { title: 'Process', role: 'process' })
    const ext = mk('node', { title: 'Env', role: 'external' })
    mk('ca', { title: 'a', from: top, to: mid }); mk('ca', { title: 'b', from: mid, to: low }); mk('ca', { title: 'c', from: low, to: pr })
    return { b, top, mid, low, pr, ext }
  }

  it('cross-level, skip-level and controller-to-process arrows stay on the sides without crossing boxes', async () => {
    const { b, top, mid, low, pr } = chain()
    b.add('information', { title: 'top-low', from: top, to: low })
    b.add('information', { title: 'low-top', from: low, to: top })
    b.add('information', { title: 'mid-pr', from: mid, to: pr })
    b.add('information', { title: 'pr-top', from: pr, to: top })
    const l = await layoutStructure(b.project)
    expect(check(applyOverrides(b.project, l))).toEqual([])
  })

  it('an external element and a container sibling can exchange information with a controller', async () => {
    const { b, top, mid, ext } = chain()
    const box = b.add('node', { title: 'Subsystem', role: 'controller' })
    const inner = b.add('node', { title: 'Inner', role: 'controller', parent: box })
    b.add('ca', { title: 'd', from: mid, to: box })
    b.add('information', { title: 'env-mid', from: ext, to: mid })
    b.add('information', { title: 'mid-inner', from: mid, to: inner })
    b.add('information', { title: 'top-box', from: top, to: box })
    const l = await layoutStructure(b.project)
    expect(check(applyOverrides(b.project, l))).toEqual([])
  })

  it('several arrows between the same pair, both directions, and a self-level chain', async () => {
    const { b, top, mid, low } = chain()
    for (const [i, [f, t]] of ([[mid, low], [low, mid], [mid, low], [top, mid], [mid, top]] as const).entries()) b.add('information', { title: `i${i}`, from: f, to: t })
    const l = await layoutStructure(b.project)
    expect(check(applyOverrides(b.project, l))).toEqual([])
  })

  it('stays valid when nodes are nudged around (cross-level arrows)', async () => {
    const { b, top, mid, low } = chain()
    b.add('information', { title: 'top-low', from: top, to: low })
    b.add('information', { title: 'low-mid', from: low, to: mid })
    const l = await layoutStructure(b.project)
    const bad: string[] = []
    for (let dx = -200; dx <= 200; dx += 50) for (let dy = -120; dy <= 120; dy += 60)
      bad.push(...check(applyOverrides(updateItem(b.project, low, { nudge: { dx, dy } }), l)).map((m) => `${dx},${dy} ${m}`))
    expect(bad).toEqual([])
  })

  it('the Überlingen example (peer, cross-level, external) routes cleanly', async () => {
    const p = handbookExampleProject('hb-cs-ueberlingen')
    const l = await layoutStructure(p)
    const d = applyOverrides(p, l)
    expect(d.edges.filter((e) => e.kind === 'information')).toHaveLength(5)
    expect(check(d)).toEqual([])
  })
})
