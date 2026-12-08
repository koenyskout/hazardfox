import { describe, expect, expectTypeOf, it } from 'vitest'
import './schema/register'
import { hasTrait, kindsWith, type KindsWith, specOf } from './base/ids'
import type { EventId } from './expr/ast'
import type { Id } from './base/ids'

describe('kind traits', () => {
  it('the compiler derives the sets from the item types', () => {
    expectTypeOf<KindsWith<'event'>>().toEqualTypeOf<'ca' | 'feedback' | 'information' | 'operation'>()
    expectTypeOf<KindsWith<'arrow'>>().toEqualTypeOf<'ca' | 'feedback' | 'information'>()
    expectTypeOf<Id<'ca'>>().toExtend<EventId>()
    expectTypeOf<Id<'loss'>>().not.toExtend<EventId>()
  })
  it('events and arrows come from the kind specs', () => {
    expect(kindsWith('event').sort()).toEqual(['ca', 'feedback', 'information', 'operation'])
    expect(kindsWith('arrow').sort()).toEqual(['ca', 'feedback', 'information'])
  })
  it('every arrow has the fields placement adjusts', () => {
    for (const k of kindsWith('arrow')) expect(Object.keys(specOf(k)!.defaults())).toEqual(expect.arrayContaining(['bend', 'labelShift']))
  })
  it('hasTrait reads an item or a kind', () => {
    expect(hasTrait({ kind: 'ca' }, 'event')).toBe(true)
    expect(hasTrait({ kind: 'loss' }, 'event')).toBe(false)
    expect(hasTrait(undefined, 'event')).toBe(false)
  })
})
