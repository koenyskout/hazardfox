import type { Id, ItemOf, ProjectBase } from '../base/ids'

/** What the expression language needs to know about the model it talks about (entities, relationships, names). The language owns this interface; `domain/relations` implements it and registers it with `provideScope`, so `lang` imports nothing of the domain model. */
export interface Scope {
  /** Whether an instance of `e` is also an instance of `g` (same entity or a generalisation). */
  isA(p: ProjectBase, e: Id, g: Id): boolean
  /** Whether an entity has several instances. */
  manyEntity(p: ProjectBase, id: Id): boolean
  /** The ends of what a world variable is about (an entity variable has one, a relationship variable one per end). */
  endsOf(p: ProjectBase, v: ItemOf<'variable'>): { entity: Id; many: boolean }[]
  /** The boolean world variable that says whether a relationship holds. */
  predicateOf(p: ProjectBase, rel: Id): ItemOf<'variable'> | null
  isPredicate(p: ProjectBase, v: ItemOf<'variable'>): boolean
  /** Display names. */
  variableName(p: ProjectBase, v: ItemOf<'variable'>): string
  shortName(p: ProjectBase, v: ItemOf<'variable'>): string
  endName(p: ProjectBase, e: ItemOf<'relationship'>['ends'][number]): string
  /** A relationship as a sentence, its ends replaced by `texts`. */
  readRel(r: ItemOf<'relationship'>, texts: string[]): string
}

let impl: Scope | undefined
export const provideScope = (s: Scope) => void (impl = s)
/** The registered scope (see `schema/register.ts`): what the language knows about the model. */
export const world: Scope = new Proxy({} as Scope, {
  get: (_, k: string) => {
    if (!impl) throw new Error('expression scope is not provided (import model/schema/register)')
    return impl[k as keyof Scope]
  },
})

/** A world variable (of any layer). */
export type Var = ItemOf<'variable'>
/** The world variable a signal or belief designates. */
export const aboutOf = (v: Var): Id<'variable'> | null => ('about' in v ? v.about : null)
