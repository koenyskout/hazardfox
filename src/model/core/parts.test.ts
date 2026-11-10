import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/build'
import { itemsOfKind } from './tree'
import { computeLabels } from './labels'

describe('implicit has-part relationships', () => {
  it('follow the entity hierarchy', () => {
    const b = projectBuilder()
    const house = b.add('entity', { title: 'House' })
    const opening = b.add('entity', { title: 'Opening', parent: house, relation: 'part' })
    const rels = () => itemsOfKind(b.project, 'relationship')
    expect(rels().map((r) => r.title)).toEqual(['has opening'])
    expect(rels()[0].ends.map((e) => e.entity)).toEqual([house, opening])
    b.set(opening, { title: 'Door' })
    expect(rels().map((r) => r.title)).toEqual(['has door'])
    expect(computeLabels(b.project)[rels()[0].id]).toBe('has door')
    b.set(opening, { relation: 'specialisation' })
    expect(rels()).toHaveLength(0)
  })
})
