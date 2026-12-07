import { Base, Id } from '../base/ids'
import { Expr } from '../expr/ast'

export const VARIABLE_TYPES = ['enum', 'boolean', 'range', 'symbolic'] as const

export type VariableType = (typeof VARIABLE_TYPES)[number]

export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = { enum: 'Enumeration (named states)', boolean: 'Boolean (true / false)', range: 'Numeric range', symbolic: 'Symbolic (opaque values)' }

/** Where a variable lives (formalization: actual state x, observation o, process-model belief x̂, controller-internal state q). */
export const VARIABLE_LAYERS = ['domain', 'signal', 'belief', 'internal'] as const

export type VariableLayer = (typeof VARIABLE_LAYERS)[number]

export const VARIABLE_LAYER_LABELS: Record<VariableLayer, string> = {
  domain: 'World (actual process state)',
  signal: 'Signal (observation carried by a feedback)',
  belief: 'Belief (process model of a controller)',
  internal: 'Controller internal state (mode, timer, memory)',
}

export const LAYER_SHORT: Record<VariableLayer, string> = { domain: 'World', signal: 'Signal', belief: 'Belief', internal: 'Internal' }

export const CONDITION_OPS = ['=', '≠', 'in', 'not in', '<', '≤', '>', '≥', 'between', 'not between'] as const

export type ConditionOp = (typeof CONDITION_OPS)[number]

/** A comparison with a constant: `state` is the compared value, `to` the upper bound of `between`, `set` the states of `in` / `not in`. */
export interface Comparison { op: ConditionOp; state: string; to?: string; set?: string[] }

/** What an assumption is: a plain `note`, a formal domain `invariant` (a law that holds in every state) or the `initial` condition (holds at the start). */
export const ASSUMPTION_ROLES = ['note', 'invariant', 'initial'] as const

export type AssumptionRole = (typeof ASSUMPTION_ROLES)[number]

export interface Assumption extends Base<'assumption'> {
  kind: 'assumption'
  about: Id[]
  role: AssumptionRole
  /** Formal condition for an `invariant` / `initial` assumption: only domain laws (what is physically or contractually true), never goals the design should achieve. */
  when: Expr | null
}

/** Predefined multiplicities of a relationship end (`*` = zero or more); other text from older files is kept as is. */
export const CARDINALITIES = ['1', '0..1', '*', '1..*'] as const

/** What a child entity is to its parent: a `specialisation` (is-a: it inherits the parent's attributes and operations) or a `part` (part-of: composition). Meaningful only for a nested entity; default `specialisation`. */
export const ENTITY_RELATIONS = ['specialisation', 'part'] as const

export type EntityRelation = (typeof ENTITY_RELATIONS)[number]

/** Domain model entity (tree: a child may be a specialisation or part of its parent, or just grouped under it). Its attributes are its world variables V(e). */
export interface Entity extends Base<'entity', Id<'entity'>> {
  kind: 'entity'
  /** How this entity relates to its parent (see `EntityRelation`); ignored for a root entity. */
  relation: EntityRelation
  /** Several instances of this entity exist (e.g. trains); conditions on its variables then say for which instances they hold. false = one instance. */
  many: boolean
  /** Manual layout nudge in the domain diagram, relative offset applied on top of the auto layout */
  nudge: Offset | null
}

/** Something that can happen in the domain (e.g. lower the gate, a train enters the crossing). Free-standing, with typed parameters and a postcondition on world variables. A control action may realize it, and traces apply its postcondition when it occurs. */
export interface Operation extends Base<'operation'> {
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

/** A named condition: a boolean expression over instance parameters (`paid in full(o)`), written once and called by name from any condition (`call` in `Expr`). It is inlined wherever the condition is evaluated or solved, so it never changes what a condition means, only how it reads. */
export interface Definition extends Base<'definition'> {
  kind: 'definition'
  /** Instance parameters: a name and the entity each stands for. */
  params: DefParam[]
  /** What it says (boolean) over the parameters (as `name` expressions) and the world variables; null = not yet written. */
  body: Expr | null
}

export interface DefParam { name: string; entity: Id<'entity'> }

/** `entity` types an instance parameter; a value parameter has no entity (`''`) and a datatype `data` instead (typed like a control-action parameter). `via` is only the internal form of a `Derived` (see `allParams`). */
export interface OpParam { name: string; entity: Id<'entity' | 'relationship'>; data?: TypeSpec; via?: { from: string; rel: Id<'relationship'> } }

/** An instance of `entity` found from the instance named `from` (a parameter) by following relationship `rel`: the related one, as the relationship's predicate holds in the state before. */
export interface Derived { name: string; entity: Id<'entity'>; from: string; rel: Id<'relationship'> }

/** One end of a relationship: the entity, the role it plays (empty: the entity's title) and its cardinality. */
export interface RelEnd { entity: Id<'entity'>; role: string; card: string }

/** A relationship R(end1, end2, …) between entities; whether it holds over time is its predicate, a boolean world variable it owns (see `predicateOf`). */
export interface Relationship extends Base<'relationship'> {
  kind: 'relationship'
  /** `title` is the relationship name; the ends in order (at least two; the editor offers two) */
  ends: RelEnd[]
  /** How it reads, a sentence with the ends as {1}, {2}, … (empty: "{1} title {2} …"); see `readRel` */
  reading: string
  /** Implicit "has part" relationship of this part entity (managed by `syncParts`, hidden from the Relationships table); empty for ordinary ones */
  part: Id<'entity'> | ''
  /** Manual layout nudge of its box in the domain diagram */
  nudge: Offset | null
}

/** The value type shared by variables, control-action parameters and struct fields: enum `states`, boolean, range (`min`/`max`/`unit`) or symbolic; optionally following a named range / enum type. */
export interface TypeSpec {
  type: VariableType; states: string[]; unit: string; min: number | null; max: number | null; rangeType: string; enumType: string
  /** symbolic: values are opaque symbolic constants ("t1", "id7"); every symbolic type supports = / ≠, `ordered` also < ≤ > ≥ (natural order of the symbols). enum: `ordered` = the order of `states` ranks the values (s < m < l) */
  ordered: boolean
  /** symbolic, more properties: every new value differs from all earlier ones / never decreases / each change is to the successor (implies ordered) */
  unique: boolean
  monotonic: boolean
  sequential: boolean
  /** Name of the project's `symbolicTypes` entry that `ordered` / `unique` / … follow ('' = own properties) */
  symbolicType: string
}

/** What every variable has, whatever its layer. The owner (`parent`) depends on the layer: domain → entity / relationship, signal → feedback, belief / internal → controller node. */
interface VariableBase extends Base<'variable', Id<'entity' | 'relationship' | 'feedback' | 'information' | 'node'>>, TypeSpec {
  kind: 'variable'
  /** Rich text. domain: abstraction of other variables (e.g. moving := |@speed| > ε); signal: interface semantics; belief: world predicate it designates; internal: meaning */
  definition: string
}

/** A world variable x. Set on variables generated from a struct type: `struct` = the instance (`id`, `name`), the root type and the field `path`; the variable follows the type. Refinement ρ: the value as a function of lower-level world variables; the first rule whose condition tree holds gives the value, else `otherwise` ('' = undefined). */
export interface WorldVariable extends VariableBase {
  layer: 'domain'
  struct?: { id: string; type: string; name: string; path: string }
  rules: Rule[]
  otherwise: string
  /** Defined value: an expression over other world variables (old values) that gives this variable's value in every state, like a spreadsheet cell (`Flow = if running then Rate else 0`). null = set directly in traces / by operations. */
  computed: Expr | null
}

/** An observed signal o (of a feedback) or a belief x̂ (of a controller): `about` is the world variable it observes / stands for (designation δ). */
export interface SignalVariable extends VariableBase { layer: 'signal'; about: Id<'variable'> | null }

export interface BeliefVariable extends VariableBase { layer: 'belief'; about: Id<'variable'> | null }

/** A controller's internal variable q, not about the world. */
export interface InternalVariable extends VariableBase { layer: 'internal' }

export type Variable = WorldVariable | SignalVariable | BeliefVariable | InternalVariable

export const isWorld = (v: Variable): v is WorldVariable => v.layer === 'domain'

/** The world variable a signal or belief is about; null for other layers or when unset. */
export const aboutOf = (v: Variable): Id<'variable'> | null => ('about' in v ? v.about : null)

/** A world variable's refinement rules, `otherwise` value and struct instance; empty on other layers. */
export const rulesOf = (v: Variable): Rule[] => (isWorld(v) ? v.rules : [])

export const computedOf = (v: Variable): Expr | null => (isWorld(v) ? v.computed : null)

export const otherwiseOf = (v: Variable): string => (isWorld(v) ? v.otherwise : '')

export const structOf = (v: Variable) => (isWorld(v) ? v.struct : undefined)

/** A reusable numeric type: bounds and unit shared by every variable that uses it. */
export interface RangeType { min: number | null; max: number | null; unit: string }

/** A reusable opaque type (Timestamp: ordered; ID: no properties): properties shared by every symbolic variable that uses it. */
/** A reusable list of states; `ordered`: the list order is the order of the values (first = lowest), so conditions may compare them with < ≤ > ≥. */
export interface EnumType { states: string[]; ordered: boolean }

export interface SymbolicType { ordered: boolean; unique?: boolean; monotonic?: boolean; sequential?: boolean }

/** A field of a struct type: a name and a variable type, optionally sharing a named range / enum type. */
export interface StructField extends TypeSpec { name: string; /** name of another struct type this field is an instance of ('' = plain field) */ structType?: string }

/** A reusable composite (e.g. Position: x, y): applying it to an owner creates one world variable per field, titled "<name>.<field>". */
export interface StructType { fields: StructField[] }

/** The refined variable has value `state` when `when` holds. */
export interface Rule { state: string; when: Expr }

/** Manual layout offset in px. */
export interface Offset { dx: number; dy: number }

declare module '../base/ids' {
  interface ItemKinds {
    assumption: Assumption
    entity: Entity
    operation: Operation
    definition: Definition
    relationship: Relationship
    variable: Variable
  }
}
