/** Item id; `Id<K>` is an id of an item of kind K (a bare `Id` is any string, converts in freely; an id of another kind does not). */
export type Id<K extends Kind = never> = [K] extends [never] ? string : string & { readonly __kind?: K }
/** Display labels per item id (derived, see `labels.ts`). */
export type Labels = Record<Id, string>

export const GUIDE_WORDS = [
  'not-provided',
  'provided',
  'too-early-late',
  'stopped-too-soon',
] as const
export type GuideWord = (typeof GUIDE_WORDS)[number]

export const GUIDE_WORD_LABELS: Record<GuideWord, string> = {
  'not-provided': 'Not provided',
  provided: 'Provided causes hazard',
  'too-early-late': 'Too early / too late / wrong order',
  'stopped-too-soon': 'Stopped too soon / applied too long',
}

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

/** How a control action relates to the operation it realizes: `ideal` (the command is its effect: sending it is the operation occurring) or `explicit` (the command and the effect are separate events; the actuator is an assumption that can fail: no effect, a late one, or an effect nobody commanded). */
export const ACTUATIONS = ['ideal', 'explicit'] as const
export type Actuation = (typeof ACTUATIONS)[number]
export const ACTUATION_LABELS: Record<Actuation, string> = { ideal: 'Ideal (the command is its effect)', explicit: 'Explicit (the actuator may fail or lag)' }
export const DURATIONS = ['continuous', 'instantaneous'] as const
export type Duration = (typeof DURATIONS)[number]
export const DURATION_LABELS: Record<Duration, string> = {
  continuous: 'Continuous (has a duration)',
  instantaneous: 'Instantaneous / discrete (no duration)',
}

export const STRIDE = [
  'Spoofing',
  'Tampering',
  'Repudiation',
  'Information disclosure',
  'Denial of service',
  'Elevation of privilege',
] as const
export type Stride = (typeof STRIDE)[number]

export const STATUSES = ['draft', 'review', 'approved'] as const
export type Status = (typeof STATUSES)[number]

/** Sensors and actuators are not nodes: they are attached to feedback (`sensor`) and control action (`actuator`) arrows. */
export const NODE_ROLES = ['controller', 'process', 'external'] as const
export type NodeRole = (typeof NODE_ROLES)[number]

export const REQUIREMENT_TYPES = ['requirement', 'mitigation'] as const
export type RequirementType = (typeof REQUIREMENT_TYPES)[number]

/** Manual layout offset in px. */
export interface Offset { dx: number; dy: number }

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

export interface Loss extends Base<'loss', Id<'loss'>> {
  kind: 'loss'
}
export interface Hazard extends Base<'hazard', Id<'hazard'>> {
  kind: 'hazard'
  /** Explicit loss links (in addition to inherited ones). */
  lossLinks: Id<'loss'>[]
  /** Inherited loss links that are switched off for this hazard. */
  lossExclude: Id<'loss'>[]
  /** World (domain) variables describing the system state or environment conditions that make this a hazard. */
  variables: Id<'variable'>[]
  /** Logical definition of the hazardous state over world variables (`null` = none given). */
  when: Expr | null
  /** STPA-Sec: hazard is caused by / relevant for adversarial actions. */
  security: boolean
}
export interface Constraint extends Base<'constraint', Id<'constraint'>> {
  kind: 'constraint'
  hazards: Id<'hazard'>[]
}
export interface Requirement extends Base<'requirement', Id<'requirement'>> {
  kind: 'requirement'
  /** constraints, scenarios or UCAs this requirement / mitigation derives from */
  sources: Id<'constraint' | 'scenario' | 'uca' | 'hazard' | 'assumption'>[]
  type: RequirementType
}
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
  /** Postcondition, TLA+ style: ordered rows over the old state (x) and the new one (x'). A row `x' = e` assigns (later rows may read it); any other row (e.g. `x' ≤ 10`) is a constraint that is checked. Empty says nothing; with rows, the variables of the instances named by the parameters that no row assigns stay unchanged, other variables are unconstrained. */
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

/** Control structure node; `parent` nests nodes (hierarchy / subsystems). */
export interface CsNode extends Base<'node', Id<'node'>> {
  kind: 'node'
  role: NodeRole
  /** Domain entities this node represents (a physical process may comprise several) */
  entities: Id<'entity'>[]
  /** Manual layout nudge, relative offset applied on top of the auto layout */
  nudge: Offset | null
  /** Extra width in px added to the box in the diagram (0 = automatic) */
  wide: number
  /** Extra height in px (0 = automatic). */
  tall: number
}
/** A typed parameter of a control action (e.g. a dose, a target temperature): typed like a variable, optionally following a named range / enum type. */
export interface Param extends TypeSpec { name: string }
/** A comparison with a constant: `state` is the compared value, `to` the upper bound of `between`, `set` the states of `in` / `not in`. */
export interface Comparison { op: ConditionOp; state: string; to?: string; set?: string[] }
/** A condition on a control-action parameter in a UCA ("provides Set dose with dose above 5 mg"); `param` is the parameter's name. */
export interface ArgCondition extends Comparison { param: string }
/** Control action edge. */
export interface ControlAction extends Base<'ca'> {
  kind: 'ca'
  from: Id<'node'>
  to: Id<'node'>
  /** Instantaneous (discrete) actions have no duration, so "stopped too soon / applied too long" does not apply (Handbook, step 3) */
  duration: Duration
  /** World variables this action is meant to change (controlled variables) */
  affects: Id<'variable'>[]
  /** Typed parameters the action carries (optional) */
  params: Param[]
  /** Optional domain operation this action realizes */
  operation: Id<'operation'> | null
  /** Whether sending it is the operation occurring (`ideal`), or only the command that the actuator should answer with the operation (`explicit`; no effect of its own in a trace) */
  actuation: Actuation
  /** Explicit actuation: the longest time from command to effect, a number with a time unit (`200 ms`); empty = unspecified (in a trace the effect must come at the same or a later step) */
  latency: string
  /** Actuator that carries this control action out (name; an attribute of the arrow, not a node) */
  actuator: string
  /** Guide words that make no sense for this control action (with a reason); not to be analysed */
  notApplicable: { guide: GuideWord; reason: string }[]
  bend: Offset | null
  /** Manual label offset from its automatic place beside the arrow */
  labelShift: Offset | null
}
export interface Feedback extends Base<'feedback'> {
  kind: 'feedback'
  from: Id<'node'>
  to: Id<'node'>
  /** Sensor that produces this feedback (name; an attribute of the arrow, not a node) */
  sensor: string
  bend: Offset | null
  labelShift: Offset | null
}
/** Other information exchanged between two controllers outside a control / feedback relationship (Handbook, Fig. 2.13): drawn as a horizontal arrow leaving and arriving at the sides of the boxes. */
export interface Information extends Base<'information'> {
  kind: 'information'
  from: Id<'node'>
  to: Id<'node'>
  bend: Offset | null
  labelShift: Offset | null
}

/** How a declared instance name ranges over the instances of a `many` entity (or links of a many-valued relationship): some of them (default), every one, none. Declarations nest in the order they occur in the context. */
export const QUANTIFIERS = ['some', 'all', 'none'] as const
export type Quantifier = (typeof QUANTIFIERS)[number]
/** How each quantifier reads in a sentence. */
export const QUANT_LABELS: Record<Quantifier, string> = { some: 'some', all: 'every', none: 'no' }
export const TIME_UNITS = ['ms', 's', 'min', 'h'] as const
export type TimeUnit = (typeof TIME_UNITS)[number]
/** Seconds per time unit. */
export const UNIT_S: Record<TimeUnit, number> = { ms: 0.001, s: 1, min: 60, h: 3600 }
/** A duration bound: "at least" (`≥`) or "less than" (`<`) `amount` of `unit`. */
export interface TimeBound { op: '≥' | '<'; amount: string; unit: TimeUnit }
export interface Uca extends Base<'uca'> {
  kind: 'uca'
  ca: Id<'ca'>
  guide: GuideWord
  /** When the action is unsafe, as one typed condition over world variables (`null` = none given). */
  when: Expr | null
  /** Conditions on the control action's parameters (optional; the action must have those parameters) */
  args: ArgCondition[]
  /** Free text refinement */
  context: string
  /** If set, replaces the generated sentence */
  override: string
  /** Leaf hazards */
  hazards: Id<'hazard'>[]
  /** Controller constraint */
  constraint: string
  /** Higher-level UCA whose context this one refines (by substituting a refined variable's rules) */
  refines: Id<'uca'> | null
}
/** Type 1: why an UCA may occur. Type 2: why a control action is not executed / improperly executed. */
export const SCENARIO_TYPES = ['uca', 'ca'] as const
export type ScenarioType = (typeof SCENARIO_TYPES)[number]
export const SCENARIO_TYPE_LABELS: Record<ScenarioType, string> = {
  uca: 'Why an unsafe control action occurs',
  ca: 'Why a control action is not executed properly',
}
/** Causal-factor categories (STPA Handbook, step 4). */
export const CAUSES = {
  uca: [
    { value: 'controller-failure', label: 'Controller failure (physical / software)' },
    { value: 'control-algorithm', label: 'Inadequate control algorithm' },
    { value: 'process-model', label: 'Incorrect / outdated process model' },
    { value: 'feedback', label: 'Missing or inadequate feedback / inputs' },
    { value: 'other-controller', label: 'Conflicting controllers / external influence' },
  ],
  ca: [
    { value: 'actuator', label: 'Actuator failure / degradation' },
    { value: 'controlled-process', label: 'Controlled process: conflicting or disturbing inputs' },
    { value: 'delivery', label: 'Control action lost, delayed or corrupted in transit' },
    { value: 'receiver', label: 'Receiver / lower-level controller does not act on it' },
    { value: 'environment', label: 'Environmental disturbance' },
  ],
} as const satisfies Record<ScenarioType, readonly { value: string; label: string }[]>
export type Cause = (typeof CAUSES)[ScenarioType][number]['value']
export const CAUSE_LABELS = Object.fromEntries(
  Object.values(CAUSES).flat().map((c) => [c.value, c.label]),
) as Record<Cause, string>
/** What happens to a control action or feedback in a trace step. */
export const TRACE_EVENTS = ['occurs', 'absent', 'lost', 'interrupted'] as const
export type TraceEventKind = (typeof TRACE_EVENTS)[number]
export const TRACE_EVENT_LABELS: Record<TraceEventKind, string> = { occurs: 'sent', absent: 'not sent', lost: 'sent but lost / not executed', interrupted: 'interrupted (an operation under way)' }
/** `args`: the instance (or, for a value parameter, the value) of each parameter of the operation (by parameter name), e.g. `{ train: 't1' }`; a relationship's two ends are "t1|c1". */
export interface TraceEvent { on: Id<'ca' | 'feedback' | 'information' | 'operation'>; what: TraceEventKind; args?: Record<string, string> }
/** A column of a trace: a variable id, `<variable>@<instances>` for one instance of a many-instance variable, or `text:<condition>` for a condition in words (build with `laneOf`/`laneAt`/`laneLike`/`textLane`, take apart with `laneParts`/`laneText`). */
export type Lane = string & { readonly __lane: true }
/** `values` sets lanes at this step (unset ones keep their previous value). */
export interface TraceStep { t: string; note: string; values: Record<Lane, string>; events: TraceEvent[] }
/** A finite run σ of the system (world, signals, beliefs, internal state) that exhibits the scenario. */
/** `instances`: entity id → instance names the trace declares up front (closed world for `all`/`none`); names in the lanes count too. */
export interface Trace { lanes: Lane[]; steps: TraceStep[]; instances?: Record<string, string[]> }

interface ScenarioBase extends Base<'scenario'> {
  kind: 'scenario'
  /** '' = unspecified */
  cause: Cause | ''
  /** Control structure element where the cause lies (optional) */
  element: Id<'node' | 'ca' | 'feedback'> | null
  stride: Stride[]
  threat: string
  adversarial: boolean
  severity: number // 1..5, 0 = unrated
  likelihood: number // 1..5, 0 = unrated
  trace: Trace
}
/** Why an unsafe control action occurs; its hazards are inherited from the UCA. */
export interface UcaScenario extends ScenarioBase { scenarioType: 'uca'; uca: Id<'uca'> | null }
/** Why a control action is not executed properly: the control action and the leaf hazards it may lead to. */
export interface CaScenario extends ScenarioBase { scenarioType: 'ca'; ca: Id<'ca'> | null; hazards: Id<'hazard'>[] }
export type Scenario = UcaScenario | CaScenario

export type Item =
  | Loss
  | Hazard
  | Constraint
  | Requirement
  | Assumption
  | Entity
  | Operation
  | Definition
  | Relationship
  | Variable
  | CsNode
  | ControlAction
  | Feedback
  | Information
  | Uca
  | Scenario

export type Kind = Item['kind']
export type ItemOf<K extends Kind> = Extract<Item, { kind: K }>
/** Changeable fields of an item of kind K (distributes over unions of kinds). */
export type Patch<K extends Kind = Kind> = K extends Kind ? ItemOf<K> extends infer I ? I extends unknown ? Partial<Omit<I, 'id' | 'kind'>> : never : never : never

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
/** All kinds, in canonical order (Step 1 → Step 4). */
export const KINDS = Object.keys(KIND_NAMES) as Kind[]

export interface SavedReview { key: string; p: Record<string, number> }

export interface Project {
  schema: 2
  meta: { name: string; description: string; author: string; strideEnabled: boolean }
  items: Record<Id, Item>
  /** Saved AI-check results per item (`key` = hash of what was checked); outside undo history. */
  reviews?: Record<Id, SavedReview>
  /** Named numeric types (min / max / unit) that range variables can share. */
  rangeTypes?: Record<string, RangeType>
  /** Named reusable state lists for enum variables */
  enumTypes?: Record<string, EnumType>
  /** Named opaque types (ordered / unique / …) for symbolic variables */
  symbolicTypes?: Record<string, SymbolicType>
  /** Named composite types that can be applied to entities and relationships */
  structTypes?: Record<string, StructType>
  /** Mentioned tags registry is derived; nothing stored. */
}

// ---- conditions (the expression language; typing, evaluation and text are in lang/)

export const CMP_OPS = ['=', '≠', '<', '≤', '>', '≥'] as const
export type CmpOp = (typeof CMP_OPS)[number]
export const FNS = ['+', '−', '×', '÷', 'min', 'max', 'abs', 'prev', 'succ', 'pred', 'since', 'heldFor'] as const
export type Fn = (typeof FNS)[number]
const QUANTS = ['some', 'all', 'none'] as const
export type Quant = (typeof QUANTS)[number]
export type EventId = Id<'ca' | 'feedback' | 'operation'>

export type Expr =
  /** A number, state or symbol; its type comes from the context. `unit` marks a duration ("5 s"). */
  | { k: 'const'; v: string; unit?: TimeUnit }
  /** A variable's value; `at[i]` names the instance of the i-th end of its owner ('' = all instances alike). */
  | { k: 'var'; id: Id<'variable'>; at?: string[]; /** the value after the operation (x'), only in postconditions */ next?: boolean }
  | { k: 'name'; name: string }
  | { k: 'param'; name: string }
  | { k: 'app'; fn: Fn; args: Expr[] }
  | { k: 'cmp'; op: CmpOp; l: Expr; r: Expr }
  | { k: 'between'; e: Expr; lo: Expr; hi: Expr }
  | { k: 'in'; e: Expr; set: Expr[] }
  | { k: 'not'; e: Expr }
  | { k: 'and'; of: Expr[] }
  | { k: 'or'; of: Expr[] }
  /** if c then a else b: both branches of one type; the guard may read old or new values. */
  | { k: 'ite'; c: Expr; a: Expr; b: Expr }
  /** case on an enum value: the arm listing the state of `on` gives the result. Every state must be in exactly one arm (validated, so a state added to the enum later is flagged); all results of one type. */
  | { k: 'case'; on: Expr; arms: { vs: string[]; e: Expr }[] }
  /** if a then b (implication): holds unless a holds and b does not. */
  | { k: 'imp'; a: Expr; b: Expr }
  | { k: 'iff'; a: Expr; b: Expr }
  | { k: 'quant'; q: Quant; name: string; entity: Id<'entity'>; body: Expr }
  /** How many instances of a many entity satisfy the body: a number (unit-less). Unknown when a body is unknown or the trace names no instance. */
  | { k: 'count'; name: string; entity: Id<'entity'>; body: Expr }
  /** A call of a named condition (`Definition`): the instance names (in scope) it is applied to, one per parameter. Inlined (`unfold`) wherever the condition is evaluated or solved. */
  | { k: 'call'; def: Id<'definition'>; args: string[] }
  | { k: 'text'; text: string }
  | { k: 'event'; id: EventId }
  | { k: 'hole' }

