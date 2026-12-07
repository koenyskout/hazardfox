import { expect, test } from 'vitest'
import type { DomainBox, DomainEdge, DomainLayout } from './domainLayout'
import { markDiff } from './instanceLayout'

const box = (id: string, attrs: string[]): DomainBox => ({ id, x: 0, y: 0, w: 1, h: 1, head: `${id} : E`, title: id, attrs: attrs.map((text, i) => ({ id: `${id}#${i}`, text, detail: '', indent: 0 })) }) as unknown as DomainBox
const edge = (a: string, b: string): DomainEdge => ({ id: `${a}${b}`, a, b, kind: 'rel', pts: [], label: 'r', fromCard: '', toCard: '', self: false }) as unknown as DomainEdge
const lay = (boxes: DomainBox[], edges: DomainEdge[]): DomainLayout => ({ boxes, edges, width: 1, height: 1 })

test('markDiff marks removed red, added green, changed values', () => {
  const before = lay([box('a', ['x = 1', 'y = 2']), box('b', [])], [edge('a', 'b')])
  const after = lay([box('a', ['x = 3']), box('c', [])], [edge('a', 'c')])
  markDiff(before, after)
  expect(before.boxes[1].mark).toBe('del')
  expect(before.boxes[0].attrs.map((a) => a.mark)).toEqual([undefined, 'del'])
  expect(before.edges[0].mark).toBe('del')
  expect(after.boxes[1].mark).toBe('add')
  expect(after.boxes[0].attrs[0].mark).toBe('chg')
  expect(after.edges[0].mark).toBe('add')
})
