import { Base, Id } from '../base/ids'
import { Expr } from '../expr/ast'
import { Comparison, Offset, TypeSpec } from '../domain/types'
import { Trace } from '../trace/types'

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

/** Sensors and actuators are not nodes: they are attached to feedback (`sensor`) and control action (`actuator`) arrows. */
export const NODE_ROLES = ['controller', 'process', 'external'] as const

export type NodeRole = (typeof NODE_ROLES)[number]

export const REQUIREMENT_TYPES = ['requirement', 'mitigation'] as const

export type RequirementType = (typeof REQUIREMENT_TYPES)[number]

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

/** The UCA a type 'uca' scenario explains (its id, or the item). */
export const ucaOf = (s: Scenario): Id | null => (s.scenarioType === 'uca' ? s.uca : null)

/** The UCA (type 'uca') or control action (type 'ca') a scenario explains. */
export const scenarioTarget = (s: Scenario): Id | null => (s.scenarioType === 'uca' ? s.uca : s.ca)
