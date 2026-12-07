/** All kinds, in canonical order (Step 1 → Step 4). `types.ts` checks at compile time that the `Item` union has exactly these. */
const KIND_LIST = ['loss', 'hazard', 'constraint', 'requirement', 'assumption', 'entity', 'operation', 'definition', 'relationship', 'variable', 'node', 'ca', 'feedback', 'information', 'uca', 'scenario'] as const
export type Kind = (typeof KIND_LIST)[number]
export const KINDS: Kind[] = [...KIND_LIST]

/** Item id; `Id<K>` is an id of an item of kind K (a bare `Id` is any string, converts in freely; an id of another kind does not). */
export type Id<K extends Kind = never> = [K] extends [never] ? string : string & { readonly __kind?: K }

/** Display labels per item id (derived, see `labels.ts`). */
export type Labels = Record<Id, string>

export interface Base<K extends Kind, Parent extends string = string> {
  id: Id<K>
  /** Parent in the item's tree (null = root). Flat kinds use it for their owner where noted. */
  parent: Parent | null
  /** Sibling order; kept normalised to 0..n-1 by the operations. */
  rank: number
  title: string
  /** Rich text; may contain `@[id]` references. */
  description: string
  notes: string
  status: Status
  tags: string[]
}

export const STATUSES = ['draft', 'review', 'approved'] as const

export type Status = (typeof STATUSES)[number]

export const KIND_NAMES: Record<Kind, string> = {
  loss: 'Loss',
  hazard: 'Hazard',
  constraint: 'System constraint',
  requirement: 'Requirement',
  assumption: 'Assumption',
  entity: 'Entity',
  operation: 'Operation',
  definition: 'Definition',
  relationship: 'Relationship',
  variable: 'Variable',
  node: 'Control structure element',
  ca: 'Control action',
  feedback: 'Feedback',
  information: 'Information',
  uca: 'Unsafe control action',
  scenario: 'Loss scenario',
}

/** Plural of a noun phrase ("Loss" → "Losses", "Entity" → "Entities", uncountable "Feedback" stays). */
const pluralOf = (noun: string): string =>
  /^(feedback|information)$/i.test(noun) ? noun : /(s|x|ch|sh)$/i.test(noun) ? noun + 'es' : /[^aeiou]y$/i.test(noun) ? noun.slice(0, -1) + 'ies' : noun + 's'

/** "1 loss", "3 losses". */
export const count = (n: number, noun: string): string => `${n} ${n === 1 ? noun : pluralOf(noun)}`

export const KIND_PLURALS = Object.fromEntries((Object.keys(KIND_NAMES) as Kind[]).map((k) => [k, pluralOf(KIND_NAMES[k])])) as Record<Kind, string>

