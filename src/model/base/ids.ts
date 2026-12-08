/** Registry of item kinds (kind → item type). Empty here: every concept declares its own kinds next to their types (`declare module '../base/ids' { interface ItemKinds { … } }`), so this layer knows no concrete item. */
export interface ItemKinds {}
export type Kind = keyof ItemKinds
/** All registered kinds, in registration order (see `schema/register.ts`: Step 1 → Step 4). */
export const KINDS: Kind[] = []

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

/** What a kind is called ("Control action"): its spec's `name`. */
export const kindName = (k: Kind): string => specOf(k)?.name ?? k

/** Plural of a noun phrase ("Loss" → "Losses", "Entity" → "Entities", uncountable "Feedback" stays). */
const pluralOf = (noun: string): string =>
  /^(feedback|information)$/i.test(noun) ? noun : /(s|x|ch|sh)$/i.test(noun) ? noun + 'es' : /[^aeiou]y$/i.test(noun) ? noun.slice(0, -1) + 'ies' : noun + 's'

/** "1 loss", "3 losses". */
export const count = (n: number, noun: string): string => `${n} ${n === 1 ? noun : pluralOf(noun)}`

export const kindPlural = (k: Kind): string => pluralOf(kindName(k))

/** Any item: the union of everything registered in `ItemKinds`. */
export type Item = ItemKinds[Kind]

export type ItemOf<K extends Kind> = Extract<Item, { kind: K }>

/** Changeable fields of an item of kind K (distributes over unions of kinds). */
export type Patch<K extends Kind = Kind> = K extends Kind ? ItemOf<K> extends infer I ? I extends unknown ? Partial<Omit<I, 'id' | 'kind'>> : never : never : never

/** Named data the project file stores next to its items (e.g. reusable types); each concept declares its own fields here, as it does for `ItemKinds`. */
export interface ProjectData {}

/** What the kernel's edit hooks may touch: the items and the named data (the part of `Project` that kind modules know). */
export interface ProjectBase extends ProjectData { items: Record<Id, Item> }

/** Names of the fields of kind K whose value type is V. */
export type Fields<K extends Kind, V> = ItemOf<K> extends infer I ? I extends unknown ? { [F in keyof I]-?: I[F] extends V ? F : never }[keyof I] & string : never : never

/** Names of all fields of kind K (any member of a union). */
export type FieldOf<K extends Kind> = ItemOf<K> extends infer I ? I extends unknown ? keyof I & string : never : never

/** Capabilities a concept grants to kinds ("event": can happen in a trace). The kernel knows none: a concept declares its own (`declare module '../base/ids' { interface Traits { event: true } }`) and a kind that has it says so twice, which the compiler holds together: its item interface extends `Has<'event'>` (what the types see: `KindsWith`, `EventId`) and its spec lists `traits: { event: true }` (what runs: `kindsWith`, `hasTrait`). Neither can be missing or differ, and no list of kinds exists anywhere. */
export interface Traits {}
export type Trait = keyof Traits
/** Marks an item interface as having traits: `interface Operation extends Base<'operation'>, Has<'event'>`. Type-only. */
export interface Has<T extends Trait> { readonly __traits?: T }
/** The traits an item type declares. */
export type TraitsOf<K extends Kind> = ItemKinds[K] extends { readonly __traits?: infer T } ? (unknown extends T ? never : T & Trait) : never
/** The kinds whose items declare the trait. */
export type KindsWith<T extends Trait> = { [K in Kind]: T extends TraitsOf<K> ? K : never }[Kind]
/** A spec's `traits`: exactly the ones its item type declares (required when there are any). */
type SpecTraits<K extends Kind> = [TraitsOf<K>] extends [never] ? { traits?: undefined } : { traits: { [T in TraitsOf<K>]: true } }

/** What the item kernel needs to know about one kind; each concept defines its own with `defineKind` (see `schema/register.ts`). */
export interface KindSpec<K extends Kind> {
  kind: K
  /** What the kind is called in the UI and in messages ("Control action"). */
  name: string
  /** Label prefix (L, H, …). */
  prefix: string
  /** Kinds each link field may point to (`null`: any item): what tools list and validate. */
  targets?: { [F in FieldOf<K>]?: readonly Kind[] | null }
  /** The allowed values of enumerated fields. */
  enums?: { [F in FieldOf<K>]?: readonly string[] }
  /** Default values of the kind-specific fields. */
  defaults: () => Omit<ItemOf<K>, keyof Base<K> | 'kind'>
  /** Required single links: the item is deleted with its target. */
  required?: readonly Fields<K, Id>[]
  /** Optional single links: cleared with their target. */
  optional?: readonly Fields<K, Id | null>[]
  /** List links: entries are removed with their target. */
  list?: readonly Fields<K, Id[]>[]
  /** Free-text fields (besides description and notes) that may hold `@[id]` mentions. */
  text?: readonly Fields<K, string>[]
  /** Ids referred to from other fields (conditions, parameters, …). */
  refs?: (it: ItemOf<K>) => Id[]
  /** Items of this kind form their own hierarchy through `parent`. */
  tree?: boolean
  /** Kinds an item's `parent` may have, when not the item's own kind (tree kinds default to their own kind). */
  parents?: readonly Kind[]
  /** Allowed kinds of this particular item's parent, when it depends on the item. */
  ownersOf?: (it: ItemOf<K>) => readonly Kind[]
  /** Siblings share a group key (ranks are 0..n-1 within a group); default: the kind plus the parent. */
  group?: (it: ItemOf<K>) => string
  /** Ids whose deletion deletes this item (besides its required links): an owner, the target, related entities. */
  dependsOn?: (it: ItemOf<K>) => Id[]
  /** Normalise a freshly built item (drop fields that do not belong to it). */
  finish?: (it: Record<string, unknown>) => void
  /** A freshly created item has been added to the draft (e.g. a relationship owns a predicate variable). */
  onCreate?: (d: ProjectBase, it: ItemOf<K>) => void
  /** An item has been changed in the draft (`it` is the new state): keep dependent data in line (named types, referrers). */
  onUpdate?: (d: ProjectBase, it: ItemOf<K>, before: ItemOf<K>, patch: Patch<K>) => void
  /** Items of this kind were grouped under the new parent `parent` (`p` = project before, `d` = draft after). */
  onGroup?: (p: ProjectBase, d: ProjectBase, parent: Id, members: Id[]) => void
  /** Items of this kind were merged into `keep` (`p` = project before, `d` = draft after; `ids` includes `keep`). */
  onMerge?: (p: ProjectBase, d: ProjectBase, keep: Id, ids: Id[]) => void
  /** Fields copied to the parts an item is split into. */
  splitFields?: (it: ItemOf<K>) => Patch<K>
  /** Restore runtime values after loading from JSON (e.g. lane objects). */
  revive?: (it: ItemOf<K>) => void
  /** Replace (`to`) or remove (`null`) references to `from` in those other fields. */
  rewrite?: (it: ItemOf<K>, from: Id, to: Id | null) => void
}

const SPECS: { [K in Kind]?: KindSpec<K> } = {}
export const defineKind = <K extends Kind>(spec: KindSpec<K> & SpecTraits<K>): KindSpec<K> => {
  if (!SPECS[spec.kind]) KINDS.push(spec.kind)
  return ((SPECS[spec.kind] as KindSpec<K>) = spec)
}
export const specOf = <K extends Kind>(kind: K): KindSpec<K> | undefined => SPECS[kind] as KindSpec<K> | undefined

/** The link and enum facts of a spec for code that works on any kind by field name (generic editors): the one untyped read of a spec. */
export const specFields = (kind: Kind): { enums: Record<string, readonly string[]>; targets: Record<string, readonly Kind[] | null>; list: readonly string[]; required: readonly string[] } => {
  const s = (SPECS as Record<string, KindSpec<Kind> | undefined>)[kind] as unknown as { enums?: Record<string, readonly string[]>; targets?: Record<string, readonly Kind[] | null>; list?: readonly string[]; required?: readonly string[] } | undefined
  return { enums: s?.enums ?? {}, targets: s?.targets ?? {}, list: s?.list ?? [], required: s?.required ?? [] }
}

const traitsOf = (kind: string): Record<string, true> | undefined => (SPECS as Record<string, { traits?: Record<string, true> } | undefined>)[kind]?.traits
/** The registered kinds that have a trait, in registration order. */
export const kindsWith = <T extends Trait>(t: T): KindsWith<T>[] => KINDS.filter((k) => traitsOf(k)?.[t]) as KindsWith<T>[]
/** Whether the item has the trait. */
export const hasTrait = (i: { kind: string } | undefined | null, t: Trait): boolean => !!i && !!traitsOf(i.kind)?.[t]

const LOAD_HOOKS: ((p: ProjectBase) => ProjectBase)[] = []
/** Register a step that runs on every loaded project (e.g. derive implicit items). */
export const onLoad = (f: (p: ProjectBase) => ProjectBase) => void LOAD_HOOKS.push(f)
export const loadHooks = (): readonly ((p: ProjectBase) => ProjectBase)[] => LOAD_HOOKS
