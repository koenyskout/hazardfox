import { Base, defineKind, Id, Kind } from '../base/ids'
import { typeSpec, TypeSpec, VARIABLE_TYPES } from '../types/typeSpec'
import { Expr } from '../expr/ast'
import { refsOf, reref } from '../expr/walk'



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
interface SignalVariable extends VariableBase { layer: 'signal'; about: Id<'variable'> | null }

interface BeliefVariable extends VariableBase { layer: 'belief'; about: Id<'variable'> | null }

/** A controller's internal variable q, not about the world. */
interface InternalVariable extends VariableBase { layer: 'internal' }

export type Variable = WorldVariable | SignalVariable | BeliefVariable | InternalVariable

export const isWorld = (v: Variable): v is WorldVariable => v.layer === 'domain'

/** The world variable a signal or belief is about; null for other layers or when unset. */
export const aboutOf = (v: Variable): Id<'variable'> | null => ('about' in v ? v.about : null)

/** A world variable's refinement rules, `otherwise` value and struct instance; empty on other layers. */
export const rulesOf = (v: Variable): Rule[] => (isWorld(v) ? v.rules : [])

export const computedOf = (v: Variable): Expr | null => (isWorld(v) ? v.computed : null)

export const otherwiseOf = (v: Variable): string => (isWorld(v) ? v.otherwise : '')

export const structOf = (v: Variable) => (isWorld(v) ? v.struct : undefined)

/** The refined variable has value `state` when `when` holds. */
export interface Rule { state: string; when: Expr }

/** Keep only the fields that belong to a variable's layer: rules / otherwise / struct on world variables, `about` on signals and beliefs. */
function layerFields(v: Record<string, unknown>) {
  const layer = v.layer
  if (layer !== 'domain') { delete v.rules; delete v.otherwise; delete v.computed; delete v.struct }
  if (layer === 'signal' || layer === 'belief') v.about ??= null
  else delete v.about
}

/** Owner kinds of a variable per layer (world variables belong to an entity, V(e), or a relationship, R(e1, e2)). */
export const VARIABLE_OWNER: Record<VariableLayer, Kind[]> = { domain: ['entity', 'relationship'], signal: ['feedback', 'information'], belief: ['node'], internal: ['node'] }

declare module '../base/ids' {
  interface ItemKinds { variable: Variable }
}

defineKind<'variable'>({
  kind: 'variable', name: 'Variable', targets: { about: ['variable'] }, enums: { type: VARIABLE_TYPES, layer: VARIABLE_LAYERS }, prefix: 'V',
  defaults: () => ({ ...typeSpec(), layer: 'domain', definition: '', rules: [], otherwise: '', computed: null }),
  optional: ['about'], text: ['definition'],
  parents: ['entity', 'relationship', 'feedback', 'information', 'node'], ownersOf: (v) => VARIABLE_OWNER[v.layer],
  group: (v) => `variable:${v.parent}`,
  refs: (v) => [...rulesOf(v).flatMap((r) => refsOf(r.when)), ...(computedOf(v) ? refsOf(computedOf(v)!) : []), ...(v.instanceOf ? [v.instanceOf as Id] : [])],
  rewrite: (v, from, to) => {
    if (v.instanceOf === from) v.instanceOf = to ?? ''
    if (v.layer !== 'domain') return
    v.rules = v.rules.flatMap((r) => { const w = reref(r.when, from, to); return w ? [{ ...r, when: w }] : [] })
    if (v.computed) v.computed = reref(v.computed, from, to)
  },
  dependsOn: (v) => (v.parent ? [v.parent] : []),
  finish: layerFields,
})


