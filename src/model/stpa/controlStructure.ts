import { Base, defineKind, Has, hasTrait, Id, type ItemOf, type KindsWith } from '../base/ids'
import { Offset } from '../base/geometry'
import { TypeSpec } from '../types/typeSpec'
import { dropNames, refsOf, renameName, reref } from '../expr/walk'
import type { Expr } from '../expr/ast'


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

/** Control action edge. */
export interface ControlAction extends Base<'ca'>, Has<'event' | 'arrow'> {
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
  /** The control algorithm, formally: when the issuing controller sends it, over its beliefs and internal variables (null: not formalized). Optional; reachability then only sends it where it holds, and a trace that sends it elsewhere is flagged. */
  algorithm: Expr | null
  /** Guide words that make no sense for this control action (with a reason); not to be analysed */
  notApplicable: { guide: GuideWord; reason: string }[]
  /** Declared: no scenarios for improper execution of this action are needed (silences `ca-no-scenarios`), with the reason */
  noScenarios: boolean
  noScenariosReason: string
  bend: Offset | null
  /** Manual label offset from its automatic place beside the arrow */
  labelShift: Offset | null
}

export interface Feedback extends Base<'feedback'>, Has<'event' | 'arrow'> {
  kind: 'feedback'
  from: Id<'node'>
  to: Id<'node'>
  /** Sensor that produces this feedback (name; an attribute of the arrow, not a node) */
  sensor: string
  /** Optional operation this feedback realizes (sensing: its rows set the signals, a controller's beliefs or internal state); its occurrence is that operation occurring */
  operation: Id<'operation'> | null
  bend: Offset | null
  labelShift: Offset | null
}

/** Other information exchanged between two controllers outside a control / feedback relationship (Handbook, Fig. 2.13): drawn as a horizontal arrow leaving and arriving at the sides of the boxes. */
export interface Information extends Base<'information'>, Has<'event' | 'arrow'> {
  kind: 'information'
  from: Id<'node'>
  to: Id<'node'>
  /** Optional operation this information realizes (like a feedback's) */
  operation: Id<'operation'> | null
  bend: Offset | null
  labelShift: Offset | null
}

/** A typed parameter of a control action (e.g. a dose, a target temperature): typed like a variable, optionally following a named range / enum type. */
export interface Param extends TypeSpec { name: string }

/** How a control action relates to the operation it realizes: `ideal` (the command is its effect: sending it is the operation occurring) or `explicit` (the command and the effect are separate events; the actuator is an assumption that can fail: no effect, a late one, or an effect nobody commanded). */
export const ACTUATIONS = ['ideal', 'explicit'] as const

export type Actuation = (typeof ACTUATIONS)[number]

export const ACTUATION_LABELS: Record<Actuation, string> = { ideal: 'Ideal (the command is its effect)', explicit: 'Explicit (the actuator may fail or lag)' }

const DURATIONS = ['continuous', 'instantaneous'] as const

export type Duration = (typeof DURATIONS)[number]

export const DURATION_LABELS: Record<Duration, string> = {
  continuous: 'Continuous (has a duration)',
  instantaneous: 'Instantaneous / discrete (no duration)',
}

/** Sensors and actuators are not nodes: they are attached to feedback (`sensor`) and control action (`actuator`) arrows. */
const NODE_ROLES = ['controller', 'process', 'external'] as const

export type NodeRole = (typeof NODE_ROLES)[number]

declare module '../base/ids' {
  interface ItemKinds { node: CsNode; ca: ControlAction; feedback: Feedback; information: Information }
}

defineKind<'node'>({ kind: 'node', name: 'Control structure element', targets: { entities: ['entity'] }, enums: { role: NODE_ROLES }, tree: true, prefix: 'CS', defaults: () => ({ role: 'controller', entities: [], nudge: null, wide: 0, tall: 0 }), list: ['entities'] })
defineKind<'ca'>({
  kind: 'ca', name: 'Control action', traits: { event: true, arrow: true }, targets: { from: ['node'], to: ['node'], affects: ['variable'], operation: ['operation'] }, enums: { duration: DURATIONS, actuation: ACTUATIONS }, prefix: 'CA',
  defaults: () => ({ from: '', to: '', duration: 'continuous', affects: [], params: [], operation: null, actuation: 'ideal', latency: '', actuator: '', algorithm: null, notApplicable: [], noScenarios: false, noScenariosReason: '', bend: null, labelShift: null }),
  required: ['from', 'to'], optional: ['operation'], list: ['affects'],
  refs: (c) => (c.algorithm ? refsOf(c.algorithm) : []),
  rewrite: (c, from, to) => { if (c.algorithm) c.algorithm = reref(c.algorithm, from, to) },
  // renaming a parameter renames it in the UCAs' parameter conditions, removing one drops the comparisons that mention it
  onUpdate: (d, ca, before, patch) => {
    if (!('params' in patch)) return
    const names = before.params.map((x) => x.name), now = ca.params.map((x) => x.name)
    const rename = new Map(names.flatMap((n, i) => (now.length === names.length && now[i] !== n ? [[n, now[i]] as const] : [])))
    const gone = names.filter((n) => !now.includes(n) && !rename.has(n))
    for (const u of Object.values(d.items)) if (u.kind === 'uca' && u.ca === ca.id && u.argsWhen) {
      const renamed = [...rename].reduce((e, [from, to]) => renameName(e, from, to), u.argsWhen)
      u.argsWhen = gone.length ? dropNames(renamed, gone) : renamed
    }
  },
})
defineKind<'feedback'>({ kind: 'feedback', name: 'Feedback', traits: { event: true, arrow: true }, targets: { from: ['node'], to: ['node'], operation: ['operation'] }, prefix: 'FB', defaults: () => ({ from: '', to: '', sensor: '', operation: null, bend: null, labelShift: null }), required: ['from', 'to'], optional: ['operation'] })
defineKind<'information'>({ kind: 'information', name: 'Information', traits: { event: true, arrow: true }, targets: { from: ['node'], to: ['node'], operation: ['operation'] }, prefix: 'INF', defaults: () => ({ from: '', to: '', operation: null, bend: null, labelShift: null }), required: ['from', 'to'], optional: ['operation'] })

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

declare module '../base/ids' { interface Traits { /** drawn as an arrow between two nodes; its placement may be adjusted by hand (`bend`, `labelShift`) */ arrow: true } }
/** The items with the `arrow` trait. */
export type Arrow = ItemOf<KindsWith<'arrow'>>
export const isArrow = (i: { kind: string } | undefined | null): i is Arrow => hasTrait(i, 'arrow')
