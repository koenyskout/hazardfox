import { produce } from 'immer'
import { expect, it } from 'vitest'
import { linking } from './index'
import { incoming, refsOf } from './refs'
import { children, itemsOfKind } from './tree'
import { loadExample } from '../examples/load'
import { KINDS, type Kind } from '../base/ids'

const naiveIncoming = (p: ReturnType<typeof loadExample>, id: string) => Object.values(p.items).filter((o) => o.id !== id && (o.parent === id || refsOf(o).includes(id)))

it('lookups on a frozen project give what a scan gives', () => {
  for (const ex of ['pub-train-door', 'hb-crew']) {
    const loose = loadExample(ex)
    const p = produce(loose, () => {})
    expect(Object.isFrozen(p)).toBe(true)
    for (const k of KINDS as Kind[]) expect(itemsOfKind(p, k).map((i) => i.id)).toEqual(Object.values(p.items).filter((i) => i.kind === k).map((i) => i.id))
    for (const id of Object.keys(p.items).slice(0, 80)) {
      expect(incoming(p, id).map((i) => i.id)).toEqual(naiveIncoming(p, id).map((i) => i.id))
      expect(incoming({ ...p }, id).map((i) => i.id)).toEqual(naiveIncoming(p, id).map((i) => i.id))
    }
    for (const h of itemsOfKind(p, 'hazard')) {
      expect(children(p, h.id, 'hazard').map((c) => c.id)).toEqual(Object.values(p.items).filter((c) => c.kind === 'hazard' && c.parent === h.id).sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1)).map((c) => c.id))
    }
    for (const ca of itemsOfKind(p, 'ca')) expect(linking(p, 'uca', 'ca', ca.id).map((u) => u.id)).toEqual(itemsOfKind(p, 'uca').filter((u) => u.ca === ca.id).map((u) => u.id))
  }
})

it('a list link matches any member; null asks for the empty link; the result is a copy', () => {
  const p = produce(loadExample('pub-train-door'), () => {})
  const withAffects = itemsOfKind(p, 'ca').find((c) => c.affects.length)
  if (withAffects) expect(linking(p, 'ca', 'affects', withAffects.affects[0]).map((c) => c.id)).toContain(withAffects.id)
  const roots = linking(p, 'hazard', 'parent', null)
  expect(roots.length).toBeGreaterThan(0)
  roots.pop()
  expect(linking(p, 'hazard', 'parent', null).length).toBe(roots.length + 1)
})
