import type { Relationship, RelEnd } from './types'
import type { Id } from '../base/ids'

/** "Train on Track": first end, relationship title, remaining ends. */
/** The default reading of a relationship: first end, title, remaining ends. */
export const defaultReading = (r: Relationship): string => ['{1}', r.title.trim() || '?', ...r.ends.slice(1).map((_, i) => `{${i + 2}}`)].join(' ')

/** A custom reading is valid when it places every end (`{1}` … `{n}`) at least once; an empty one means the default. */
export const readingValid = (r: Relationship): boolean => r.ends.every((_, i) => r.reading.includes(`{${i + 1}}`))

/** The relationship as a sentence, its ends replaced by `texts` (in end order). */
export const readRel = (r: Relationship, texts: string[]): string => (r.reading.trim() && readingValid(r) ? r.reading.trim() : defaultReading(r)).replace(/\{(\d+)\}/g, (_, n) => texts[+n - 1] ?? '?')

/** The ends of a binary relationship (roles default to the entity titles). */
export const relEnds = (from: Id<'entity'>, to: Id<'entity'>, fromCard = '1', toCard = '*'): RelEnd[] => [{ entity: from, role: '', card: fromCard }, { entity: to, role: '', card: toCard }]
