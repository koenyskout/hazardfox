import { Base, defineKind, Has, Id } from '../base/ids'
import { Expr } from '../expr/ast'
import { TypeSpec } from '../types/typeSpec'
import { refsOf, reref, usesNames } from '../expr/walk'

/** Something that can happen in the domain (e.g. lower the gate, a train enters the crossing). Free-standing, with typed parameters and a postcondition on world variables. A control action may realize it, and traces apply its postcondition when it occurs. */
export interface Operation extends Base<'operation'>, Has<'event'> {
  kind: 'operation'
  /** May occur without a command: exogenous events (a person steps in, the line gets occluded) and actuator faults. Other operations happen only as the effect of a control action realizing them. Such an operation explains changes in a trace without any command. */
  spontaneous: boolean
  /** What it acts on: named parameters typed by an entity or relationship (e.g. `gate: Gate`); an event on the operation names an instance per parameter. */
  params: OpParam[]
  /** Names for instances found from a parameter by following a to-one relationship ("the House of opening"): callers never supply them, they are not part of the signature; conditions and rows may use them like instance parameters. */
  derived: Derived[]
  /** Precondition: when the operation is possible at all, a boolean condition of any shape (all of / any of / not / quantifiers / if) over the old state and the parameters. Not when it is safe: that is what the analysis finds. null = always possible. */
  pre: Expr | null
  /** Postcondition, TLA+ style: unordered rows over the old state (x) and the new one (x'). A row `x' = e` or `x' in {…}` defines x' (any row may read it; evaluated in dependency order, circularity is an error; a read x' that no row defines is an error); any other row (e.g. `x' ≤ 10`) is a constraint that is checked. Empty says nothing; with rows, the variables of the instances named by the parameters that no row assigns stay unchanged, other variables are unconstrained. */
  post: Expr[]
  /** How long it takes, a number with a time unit (`3 s`); empty = instantaneous. Only evaluated when step times are numeric: the postcondition then applies at the first step at or after start + duration, unless the trace has an `interrupted` event on it before. */
  duration: string
  /** Rows (like `post`) applied instead of `post` when the operation is interrupted; empty = the trace says what the state is. */
  interrupt: Expr[]
}

/** `entity` types an instance parameter; a value parameter has no entity (`''`) and a datatype `data` instead (typed like a control-action parameter). `via` is only the internal form of a `Derived` (see `allParams`). */
export interface OpParam { name: string; entity: Id<'entity' | 'relationship'>; data?: TypeSpec; via?: { from: string; rel: Id<'relationship' | 'variable'> } }

/** An instance of `entity` found from the instance named `from` (a parameter) by following relationship `rel`: the related one, as the relationship's predicate holds in the state before. */
/** A parameter found from another one (`from`) by following `rel`: a relationship (the single related instance) or a reference variable of the `from` instance (its value). */
export interface Derived { name: string; entity: Id<'entity'>; from: string; rel: Id<'relationship' | 'variable'> }

declare module '../base/ids' {
  interface ItemKinds { operation: Operation }
}

defineKind<'operation'>({
  kind: 'operation', name: 'Operation', traits: { event: true }, prefix: 'OP',
  defaults: () => ({ spontaneous: false, params: [], derived: [], pre: null, post: [], duration: '', interrupt: [] }),
  refs: (o) => [
    ...o.params.map((x) => x.entity).filter(Boolean),
    ...o.derived.flatMap((x) => [x.entity, x.rel]),
    ...(o.pre ? refsOf(o.pre) : []),
    ...[...o.post, ...o.interrupt].flatMap(refsOf),
  ],
  rewrite: (o, from, to) => {
    const gone = [...o.params.filter((x) => x.entity === from && !to), ...o.derived.filter((x) => (x.entity === from || x.rel === from) && !to)].map((x) => x.name)
    o.params = o.params.flatMap((x) => (x.entity !== from ? [x] : to ? [{ ...x, entity: to }] : []))
    o.derived = o.derived.flatMap((x) => (x.entity === from || x.rel === from ? (to ? [x.entity === from ? { ...x, entity: to } : { ...x, rel: to }] : []) : [x]))
    if (o.pre) { const w = reref(o.pre, from, to); o.pre = w && !usesNames(w, gone) ? w : null }
    const keep = (r: Expr) => { const w = reref(r, from, to); return w && !usesNames(w, gone) ? [w] : [] }
    o.post = o.post.flatMap(keep)
    o.interrupt = o.interrupt.flatMap(keep)
  },
})
