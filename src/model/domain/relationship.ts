import { Base, defineKind, Id } from '../base/ids'
import { Offset } from '../base/geometry'
import { makeItem } from '../project/create'
import { placeAt } from '../project/edit'
import type { Project } from '../project/item'


/** "Train on Track": first end, relationship title, remaining ends. */
/** The default reading of a relationship: first end, title, remaining ends. */
export const defaultReading = (r: Relationship): string => ['{1}', r.title.trim() || '?', ...r.ends.slice(1).map((_, i) => `{${i + 2}}`)].join(' ')

/** A custom reading is valid when it places every end (`{1}` … `{n}`) at least once; an empty one means the default. */
export const readingValid = (r: Relationship): boolean => r.ends.every((_, i) => r.reading.includes(`{${i + 1}}`))

/** The relationship as a sentence, its ends replaced by `texts` (in end order). */
export const readRel = (r: Relationship, texts: string[]): string => (r.reading.trim() && readingValid(r) ? r.reading.trim() : defaultReading(r)).replace(/\{(\d+)\}/g, (_, n) => texts[+n - 1] ?? '?')

/** The ends of a binary relationship (roles default to the entity titles). */
export const relEnds = (from: Id<'entity'>, to: Id<'entity'>, fromCard = '1', toCard = '*'): RelEnd[] => [{ entity: from, role: '', card: fromCard }, { entity: to, role: '', card: toCard }]

/** A relationship R(end1, end2, …) between entities; whether it holds over time is its predicate, a boolean world variable it owns (see `predicateOf`). */
export interface Relationship extends Base<'relationship'> {
  kind: 'relationship'
  /** `title` is the relationship name; the ends in order (at least two; the editor offers two) */
  ends: RelEnd[]
  /** How it reads, a sentence with the ends as {1}, {2}, … (empty: "{1} title {2} …"); see `readRel` */
  reading: string
  /** Implicit "has part" relationship of this part entity (managed by `syncParts`, hidden from the Relationships table); empty for ordinary ones */
  part: Id<'entity'> | ''
  /** How it behaves over time (see `Lifetime`); `undecided` = not said yet, checked like `comes-and-goes` once an operation changes it */
  lifetime: Lifetime
  /** Manual layout nudge of its box in the domain diagram */
  nudge: Offset | null
}

/** Over time, a relationship `comes-and-goes` (made and ended by operations), `stays-once-made` (a record: made, never ended) or is `fixed` (never changes). The completeness checks (`rel-never-ended`, `rel-never-made`, `rel-lifetime`) read it. */
export const LIFETIMES = ['undecided', 'comes-and-goes', 'stays-once-made', 'fixed'] as const
export type Lifetime = (typeof LIFETIMES)[number]
export const LIFETIME_TEXT: Record<Lifetime, string> = { undecided: 'not decided', 'comes-and-goes': 'can start and end', 'stays-once-made': 'once it holds, it keeps holding', fixed: 'never changes' }

/** One end of a relationship: the entity, the role it plays (empty: the entity's title) and its cardinality. */
export interface RelEnd { entity: Id<'entity'>; role: string; card: string }

declare module '../base/ids' {
  interface ItemKinds { relationship: Relationship }
}

defineKind<'relationship'>({
  kind: 'relationship', name: 'Relationship', prefix: 'REL', enums: { lifetime: LIFETIMES },
  defaults: () => ({ ends: relEnds('', '', '1', '*'), reading: '', part: '', lifetime: 'undecided', nudge: null }),
  refs: (r) => r.ends.map((e) => e.entity).filter(Boolean),
  rewrite: (r, from, to) => { if (to) r.ends = r.ends.map((e) => (e.entity === from ? { ...e, entity: to } : e)) },
  dependsOn: (r) => r.ends.map((e) => e.entity),
  // a relationship is a time-varying predicate R(from, to): it owns a boolean world variable (untitled; named after the relationship)
  onCreate: (d, r) => { const v = makeItem('variable', { parent: r.id, type: 'boolean' }); d.items[v.id] = v; placeAt(d as Project, v.id, undefined, 0) },
})
