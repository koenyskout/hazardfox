import { expect, test } from 'vitest'
import { loadExample } from '../examples/load'
import { createItem, deleteItems } from '../project/edit'
import { itemsOfKind } from '../project/tree'
import { validate } from '../validation/validate'
import { relationshipOperation } from './relationshipOperation'

const issues = (p: ReturnType<typeof loadExample>) => validate(p).filter((i) => /^(rel-|op-)/.test(i.rule ?? '') && i.severity !== 'info')

test('a drafted operation ends the relationship, type-checks, and settles the finding', () => {
  let p = loadExample('monitoring')
  const erase = itemsOfKind(p, 'operation').find((o) => o.title.startsWith('Third party erases'))!
  p = deleteItems(p, [erase.id])
  const rel = itemsOfKind(p, 'relationship').find((r) => r.title === 'holds data of')!
  expect(validate(p).some((i) => i.rule === 'rel-never-ended' && i.item === rel.id)).toBe(true)
  const init = relationshipOperation(p, rel.id, false)!
  expect(init.title).toBe('End: Third party holds data of Patient')
  expect(init.params!.map((x) => x.name)).toEqual(['thirdParty', 'patient'])
  p = createItem(p, 'operation', init).project
  expect(validate(p).some((i) => i.rule === 'rel-never-ended' && i.item === rel.id)).toBe(false)
  expect(issues(p)).toEqual([])
})

test('the draft that makes a relationship is the mirror image', () => {
  const p = deleteItems(loadExample('monitoring'), [itemsOfKind(loadExample('monitoring'), 'operation').find((o) => o.title === 'Care relationship starts')!.id])
  const rel = itemsOfKind(p, 'relationship').find((r) => r.title === 'treats')!
  const q = createItem(p, 'operation', relationshipOperation(p, rel.id, true)!).project
  expect(validate(q).some((i) => i.rule === 'rel-never-made' && i.item === rel.id)).toBe(false)
  expect(issues(q)).toEqual([])
})
