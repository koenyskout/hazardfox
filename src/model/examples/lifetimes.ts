import { updateItem } from '../project/edit'
import { itemsOfKind } from '../project/tree'
import type { Lifetime } from '../domain/relationship'
import type { Project } from '../project/item'

type Marks = Partial<Record<Exclude<Lifetime, 'undecided'>, string[]>>

/** How the relationships of each example behave over time, by relationship title (the ones the builders do not mark themselves). `fixed`: the analysis takes it as given; `stays-once-made`: a record; `comes-and-goes`: made and ended by operations, or in the Handbook examples a situation of the world whose changes the example leaves to the environment. */
const MARKS: Record<string, Marks> = {
  pump: { fixed: ['uses'], 'stays-once-made': ['is for'], 'comes-and-goes': ['infuses', 'hangs'] },
  medication: {
    'stays-once-made': ['prescribes', 'is for', 'specifies', 'verifies', 'prepares'],
    fixed: ['contains', 'is stored in', 'lists allergies of', 'constrains', 'supervises', 'works on', 'is part of', 'delivers through'],
    'comes-and-goes': ['is assigned to', 'programs', 'hangs', 'is connected to', 'monitors', 'is lying in'],
  },
  crossing: { 'comes-and-goes': ['approaches'], fixed: ['runs on'] },
  eshop: { 'comes-and-goes': ['operated by', 'authenticated as'] },
  alarm: { 'comes-and-goes': ['lives in', 'may enter', 'inside'] },
  monitoring: { 'comes-and-goes': ['is worn by', 'treats', 'has agreed to', 'is bonded to', 'is logged in as', 'is held by', 'is recorded for', 'has access to', 'holds data of'] },
  'pub-vtt-am': { 'comes-and-goes': ['near', 'in the way of'] },
  'hb-crew': { 'comes-and-goes': ['is too close to', 'would collide with'] },
  'hb-bscu': { 'comes-and-goes': ['is too close to', 'would collide with'] },
  'hb-autohold': { 'comes-and-goes': ['is near', 'is located in'] },
  'hb-htv': { 'comes-and-goes': ['is in', 'is captured by', 'is in the abort path of'] },
}

/** Applies the marks of example `id` to the relationships still undecided. */
export function withLifetimes(id: string, p: Project): Project {
  const marks = MARKS[id]
  if (!marks) return p
  let q = p
  for (const r of itemsOfKind(p, 'relationship')) {
    if (r.lifetime !== 'undecided') continue
    const l = (Object.keys(marks) as (keyof Marks)[]).find((k) => marks[k]!.includes(r.title))
    if (l) q = updateItem(q, r.id, { lifetime: l })
  }
  return q
}
