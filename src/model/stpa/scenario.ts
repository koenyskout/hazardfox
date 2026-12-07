import { produce } from 'immer'
import { Base, defineKind, Id } from '../base/ids'
import { mention, mentions } from '../base/mention'
import { Lane, type LaneJSON } from '../trace/lane'
import { Trace } from '../trace/types'
import type { Project } from '../project/item'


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

export const STRIDE = [
  'Spoofing',
  'Tampering',
  'Repudiation',
  'Information disclosure',
  'Denial of service',
  'Elevation of privilege',
] as const

export type Stride = (typeof STRIDE)[number]

/** Variables, control actions and feedback a trace mentions. */
const traceRefs = (t: Trace): Id[] => [...new Set([...t.lanes, ...t.steps.flatMap((s) => [...s.values.keys(), ...s.events.map((e) => Lane.variable(e.on))])])].flatMap((k) => (k.kind === 'text' ? mentions(k.text) : [k.id as Id]))

declare module '../base/ids' {
  interface ItemKinds { scenario: Scenario }
}

defineKind<'scenario'>({
  kind: 'scenario', name: 'Loss scenario', targets: { uca: ['uca'], ca: ['ca'], hazards: ['hazard'], element: ['node'] }, enums: { scenarioType: SCENARIO_TYPES }, prefix: 'LS',
  defaults: () => ({
    scenarioType: 'uca', uca: null, ca: null, hazards: [], cause: '', element: null,
    stride: [], threat: '', adversarial: false, severity: 0, likelihood: 0, trace: { lanes: [], steps: [] },
  }),
  group: (s) => `scenario:${s.scenarioType === 'ca' ? s.ca : s.uca}`,
  optional: ['uca', 'ca', 'element'], list: ['hazards'], text: ['threat'],
  refs: (s) => traceRefs(s.trace),
  rewrite: (s, from, to) => {
    const t = s.trace
    if (!traceRefs(t).includes(from)) return
    // lanes of single instances ("<variable>@t1") follow their variable
    const move = (k: Lane): Lane | null => (k.kind === 'text' ? (to ? Lane.text(k.text.split(mention(from)).join(mention(to))) : k) : k.id !== from ? k : to ? k.like(to) : null)
    t.lanes = [...new Set(t.lanes.flatMap((x) => move(x) ?? []))]
    for (const st of t.steps) {
      st.values = new Map([...st.values].flatMap(([k, v]) => { const m = move(k); return m ? [[m, v] as [Lane, string]] : [] }))
      st.events = st.events.flatMap((e) => (e.on !== from ? [e] : to ? [{ ...e, on: to }] : []))
    }
  },
  dependsOn: (s) => [scenarioTarget(s) ?? ''],
  revive: (s) => {
    s.trace.lanes = (s.trace.lanes as unknown as LaneJSON[]).map(Lane.fromJSON)
    for (const st of s.trace.steps) st.values = new Map((st.values as unknown as { lane: LaneJSON; value: string }[]).map((x) => [Lane.fromJSON(x.lane), x.value]))
  },
  finish: (it) => { if (it.scenarioType === 'uca') { delete it.ca; delete it.hazards } else delete it.uca },
})

/** Turn a scenario into one of the other type, pointing at `target` (a UCA or control action); the fields of the old type are dropped, hazards start empty. */
export const setScenarioType = (p: Project, id: Id, type: ScenarioType, target: Id | null): Project =>
  produce(p, (d) => {
    const s = d.items[id]
    if (s?.kind !== 'scenario') return
    const { uca: _u, ca: _c, hazards: _h, ...rest } = s as typeof s & { uca?: Id | null; ca?: Id | null; hazards?: Id[] }
    d.items[id] = type === 'uca' ? { ...rest, scenarioType: 'uca', uca: target } : { ...rest, scenarioType: 'ca', ca: target, hazards: [] }
  })
