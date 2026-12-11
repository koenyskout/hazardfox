import { makeItem } from '../model/project/create'
import { computeLabels, DELETED } from '../model/project/labels'
import { listRefs, optionalRefs, requiredRefs, singleRefs, textFields } from '../model/project/refs'
import { mention, replaceMentions } from '../model/base/mention'
import { parentKinds } from '../model/project/tree'
import { checkError } from '../model/lang/typing'
import { parseExpr } from '../model/lang/text/parse'
import { printExpr } from '../model/lang/text/print'
import { type Expr, isEventItem } from '../model/expr/ast'
import { VARIABLE_TYPES, type VariableType } from '../model/types/typeSpec'
import { normSym } from '../model/types/symbolic'
import { Lane } from '../model/trace/lane'
import { GUIDE_WORDS } from '../model/stpa/controlStructure'
import { CAUSES, SCENARIO_TYPES, STRIDE } from '../model/stpa/scenario'
import { type Rule, VARIABLE_LAYERS } from '../model/domain/variable'
import { type Id, type Item, type Kind, specOf, STATUSES } from '../model/base/ids'
import type { Project } from '../model/project/item'
import { type Trace, TRACE_EVENTS, type TraceEventKind } from '../model/trace/types'



type Rec = Record<string, unknown>

/** Fields the agent may not set (managed by the model or purely visual). */
const HIDDEN = new Set(['id', 'kind', 'rank', 'nudge', 'bend', 'labelShift', 'wide', 'tall'])

/** Allowed target kinds of a reference field (`null` = any item), from the kind's spec. */
const targetsOf = (kind: Kind, f: string): readonly Kind[] | null | undefined => (specOf(kind)?.targets as Record<string, readonly Kind[] | null> | undefined)?.[f]
const enumOf = (kind: Kind, f: string): readonly string[] | undefined => (specOf(kind)?.enums as Record<string, readonly string[]> | undefined)?.[f]

const WHEN = 'string in the expression language over variable labels, e.g. "V-3 = open and V-4 < 5 and some t1 in E-2: V-5@t1 = stopped" (comparisons = ≠ < ≤ > ≥, x between a and b, x in {a, b}, and / or / not, quantifiers some|all|no <name> in <entity>: <body>, variable@name for the instance of a many-instance entity, heldFor(<condition>) ≥ 5 s, since(<ca or feedback>) < 200 ms, text("a condition in words"), + − × min max abs prev succ pred); ill-typed conditions are rejected'

const refFields = (kind: Kind): string[] => [...singleRefs(kind), ...listRefs(kind), ...(parentKinds(kind).length ? ['parent'] : [])]

const isText = (kind: Kind, f: string) => f === 'title' || textFields(kind).includes(f)

interface FieldInfo { type: string; values?: readonly string[]; targets?: string; required?: boolean }

/** Machine-readable description of the fields of a kind, derived from the model defaults and ref registry. */
export function describeKind(kind: Kind): Record<string, FieldInfo> {
  const defaults = (kind === 'variable' ? Object.assign({}, ...VARIABLE_LAYERS.map((layer) => makeItem('variable', { layer }))) : kind === 'scenario' ? Object.assign({}, ...SCENARIO_TYPES.map((scenarioType) => makeItem('scenario', { scenarioType }))) : makeItem(kind)) as unknown as Rec
  const out: Record<string, FieldInfo> = {}
  for (const f of Object.keys(defaults)) {
    if (HIDDEN.has(f) || (f === 'parent' && !parentKinds(kind).length)) continue
    const v = defaults[f]
    const refs = refFields(kind)
    const target = f === 'parent' ? parentKinds(kind) : targetsOf(kind, f)
    const info: FieldInfo = { type: Array.isArray(v) ? 'string[]' : typeof v === 'object' && v !== null ? 'object' : typeof v }
    if (f === 'parent') info.type = 'ref | null'
    else if (refs.includes(f)) info.type = Array.isArray(v) ? 'ref[]' : 'ref'
    if (f === 'notApplicable') info.type = '{guide: not-provided | provided | too-early-late | stopped-too-soon, reason?: string}[]'
    if (f === 'params' && kind === 'ca') info.type = '{name: string (unique), type: enum | boolean | range | symbolic, states?: string[] (enum, in increasing order if ordered), min?: number, max?: number, unit?: string (range), ordered? (enum: the order of states ranks the values; symbolic), unique?, monotonic?, sequential?, time?: boolean (symbolic, default none), enumType?: string, rangeType?: string, symbolicType?: string (names of project types)}[] (typed parameters the control action carries, e.g. a dose)'
    if (f === 'params' && kind === 'operation') info.type = '{name: string (unique), entity?: ref (entity or relationship typed instance parameter), data?: {type, states?, min?, max?, unit?, ...} (value parameter, instead of entity)}[]'
    if (f === 'derived') info.type = '{name: string (unique, not a parameter name), entity: ref (entity), from: parameter name, rel: ref (relationship)}[]: instances found from a parameter by following a relationship whose far end is single ("the House of opening"); not part of the signature, callers never supply them; rows and conditions may use the name like an instance parameter'
    if (f === 'params' && kind === 'definition') info.type = '{name: string (unique), entity: ref (entity)}[]: instance parameters of a named condition'
    if (f === 'body') info.type = `${WHEN}, or null: what a named condition says, over its parameters (instance names) and the world variables; call it from any condition as "@[DEF-1](o)" with instance names in scope`
    if (f === 'reading') info.type = 'string: how the relationship reads, with the ends as {1}, {2}, … (default "{1} <title> {2}"), e.g. "{1} is approaching {2}"'
    if (f === 'ends') info.type = '{entity: ref (entity), role?: string (name of this end, default the entity title), card?: string (1, 0..1, *, 1..*)}[] (at least two ends; a relationship is a predicate over its ends, e.g. [{entity: Train, card: "*"}, {entity: Crossing, card: "1"}] with title "approaches"; required)'
    if (f === 'pre') info.type = `${WHEN}, or null: precondition of an operation, when it is possible at all (not when it is safe); old values only, any all-of / any-of / not / some / if shape`
    if (f === 'computed') info.type = 'string | null: defined value of a world variable, an expression over other world variables (old values) that holds in every state, e.g. "if @[V-1] = running then @[V-2] else 0"; operations then need not repeat it (takes precedence over rules)'
    if (f === 'interrupt') info.type = 'string[]: rows like post, applied instead of post when the operation is interrupted (trace event "interrupted" while it is under way); empty = the trace says what the state is'
    if (f === 'latency') info.type = 'string: explicit actuation only: the longest time from the command to its effect, a number with a time unit ("200 ms"), empty = unspecified'
    if (f === 'duration' && kind === 'operation') info.type = 'string: how long the operation takes, a number with a time unit ("3 s"), empty = instantaneous; the postcondition then applies at the first trace step at or after start + duration (only when step times are numeric)'
    if (f === 'post') info.type = 'string[]: postcondition rows (order does not matter), TLA+ style: "@[V-1]\' = closed" assigns the new value (a name without \' is the old value; any row may read a new value that some row defines by = or in; circular definitions are errors), "UNCHANGED @[V-2]", "if c then a else b", constraints like "@[V-3]\' <= 10"; parameters are instance names or $value; variables of the parameters\' instances that no row assigns stay unchanged'
    if (f === 'argsWhen') info.type = 'string | null: condition on the parameters of the UCA\'s control action only, e.g. "$dose > 5 and $mode = manual" (plain numbers in the parameter\'s own unit; and / or / not allowed)'
    if (f === 'when') info.type = kind === 'assumption' ? `${WHEN}, or null: only for role "law" (a domain law that holds in every state) or "initial" (true at the start). Only laws of the domain (physics, contract), never goals or safety conditions: a too-strong law hides real findings` : `${WHEN}, or null`
    if (f === 'rules') info.type = `{state: string (a value of this variable), when: ${WHEN} over lower-level world variables}[] (refinement of a world variable: the first rule whose condition holds gives its value, else otherwise)`
    if (f === 'min' || f === 'max') info.type = 'number | null'
    if (f === 'stride') info.type = 'string[]'
    if (f === 'trace') info.type = '{lanes: ref[] (variables, or "text:<text>" for a condition in words), steps: {t: string, note: string, values: {<variable ref>: value, or "?" = unknown from this step on}, events: {on: ref (ca | feedback | operation), what: occurs | absent | lost, args?: {<parameter name>: instance or value} (of the operation, and on a control action also its own parameters, e.g. {dose: "8"}; the UCA argsWhen is checked against them)}[]}[]} (values carry forward to later steps; events are complete: an event not listed did not happen, "absent" marks a deliberate non-occurrence)'
    if (f === 'severity' || f === 'likelihood') info.type = 'integer 0..5 (0 = unrated)'
    if (f === 'tags') info.type = 'string[]'
    if (f === 'status') info.values = STATUSES
    if (f === 'stride') info.values = STRIDE
    if (f === 'cause') info.values = [...new Set(Object.values(CAUSES).flat().map((c) => c.value))]
    if (enumOf(kind, f)) info.values = enumOf(kind, f)!
    if (target) info.targets = target.join(' | ')
    else if (target === null) info.targets = 'any item'
    if (requiredRefs(kind).includes(f)) info.required = true
    out[f] = info
  }
  return out
}

class RefError extends Error {}

/** Maps labels (case-insensitive), ids and batch aliases (`$name`) to item ids. */
export class Resolver {
  private byLabel = new Map<string, Id>()
  labels: Record<Id, string>
  aliases: Record<string, Id> = {}
  constructor(public p: Project) {
    this.labels = computeLabels(p)
    for (const [id, l] of Object.entries(this.labels)) this.byLabel.set(l.toLowerCase(), id)
  }
  /** Register a freshly created item (labels of the item itself are recomputed by the caller via `refresh`). */
  refresh(p: Project) {
    this.p = p
    this.byLabel.clear()
    this.labels = computeLabels(p)
    for (const [id, l] of Object.entries(this.labels)) this.byLabel.set(l.toLowerCase(), id)
  }
  resolve(s: unknown): Id {
    if (typeof s !== 'string' || !s.trim()) throw new RefError(`Expected an item label like "H-1", an id or a unique title, got ${JSON.stringify(s)}`)
    const t = s.trim()
    if (t.startsWith('$')) {
      const a = this.aliases[t.slice(1)]
      if (!a) throw new RefError(`Unknown alias "${t}" (aliases must be defined by an earlier item of the same call)`)
      return a
    }
    if (this.p.items[t]) return t
    const id = this.byLabel.get(t.toLowerCase())
    if (id) return id
    const byTitle = Object.values(this.p.items).filter((i) => i.title.trim().toLowerCase() === t.toLowerCase())
    if (byTitle.length === 1) return byTitle[0].id
    if (byTitle.length > 1) throw new RefError(`Title "${t}" is ambiguous (${byTitle.map((i) => this.labels[i.id]).join(', ')}); use a label`)
    const near = [...this.byLabel.keys()].filter((l) => l.startsWith(t.toLowerCase().replace(/[.\-\d]+$/, ''))).slice(0, 6)
    throw new RefError(`No item "${t}"${near.length ? `; similar labels: ${near.join(', ').toUpperCase()}` : ''}`)
  }
  /** Replace labels inside `@[...]` mentions by ids. */
  internalText(t: string): string {
    return replaceMentions(t, (x, m) => {
      try { return mention(this.resolve(x)) } catch { return m }
    })
  }
  externalText(t: string): string {
    return replaceMentions(t, (id) => mention(this.labels[id] ?? id))
  }
  label = (id: Id | null | undefined) => (id ? this.labels[id] ?? DELETED : null)
}

const isStr = (v: unknown): v is string => typeof v === 'string'

/** Data type of a control-action or value parameter: type, enum states, range bounds, named types, symbolic properties. */
function paramData(x: Rec) {
  if (!(VARIABLE_TYPES as readonly string[]).includes(x.type as string)) throw new Error(`type must be one of ${VARIABLE_TYPES.join(', ')}`)
  const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : null)
  return { type: x.type as VariableType, states: Array.isArray(x.states) ? x.states.filter(isStr) : [], min: num(x.min), max: num(x.max), unit: isStr(x.unit) ? x.unit : '', rangeType: isStr(x.rangeType) ? x.rangeType : '', enumType: isStr(x.enumType) ? x.enumType : '', ...(x.type === 'enum' ? { ordered: x.ordered === true } : {}), ...(x.type === 'symbolic' || x.type === 'period' ? { symbolicType: isStr(x.symbolicType) ? x.symbolicType : '', ...normSym({ ordered: x.ordered === true, unique: x.unique === true, monotonic: x.monotonic === true, sequential: x.sequential === true, time: x.time === true }) } : {}) }
}

/** What converting one field needs: the resolver, the kind, all supplied fields (a field may read its siblings) and the current item (update). */
interface Conv { r: Resolver; kind: Kind; fields: Rec; current?: Item; errors: string[] }
type Convert = (v: unknown, c: Conv, f: string) => unknown

const blank = (v: unknown) => v === null || v === ''
const rowsOf = (v: unknown, ok: (x: Rec) => boolean, expected: string): Rec[] => {
  if (!Array.isArray(v) || v.some((x: Rec) => !ok(x))) throw new Error(expected)
  return v
}
const uniqueNames = (v: Rec[]) => { if (new Set(v.map((x) => (x.name as string).trim())).size !== v.length) throw new Error('parameter names must be unique') }
const named = (x: Rec) => isStr(x?.name) && !!x.name.trim()
const checkKind = (c: Conv, id: Id, f: string) => {
  const allowed = f === 'parent' ? parentKinds(c.kind) : targetsOf(c.kind, f)
  const got = c.r.p.items[id]?.kind
  if (allowed && got && !allowed.includes(got)) c.errors.push(`${f}: ${c.r.labels[id]} is a ${got}, expected ${allowed.join(' | ')}`)
}
const parseWhen = (c: Conv, w: unknown): Expr => {
  if (!isStr(w) || !w.trim()) throw new Error('expected a condition string')
  const e = parseExpr(c.r.p, c.r.internalText(w))
  const bad = checkError({ p: c.r.p }, e)
  if (bad) throw new Error(bad)
  return e
}
const condition: Convert = (v, c) => (blank(v) ? null : parseExpr(c.r.p, c.r.internalText(String(v))))
const instanceOf = (c: Conv, label: unknown, kind: Kind): Id => {
  const id = c.r.resolve(label)
  if (c.r.p.items[id]?.kind !== kind) throw new Error(`${c.r.labels[id]} is not ${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`)
  return id
}

/** A scenario trace: lanes (variables, or `text:` conditions in words), steps with values, events and notes. */
const trace: Convert = (v, c) => {
  const { r } = c, t = v as Rec
  // A lane "text:<condition in words>" is a boolean for that condition, not a variable.
  const lane = (x: unknown): Lane => { if (isStr(x) && x.startsWith('text:')) return Lane.parse(x); return Lane.variable(instanceOf(c, x, 'variable')) }
  if (!t || !Array.isArray(t.steps)) throw new Error('expected {lanes, steps}')
  const lanes = Array.isArray(t.lanes) ? t.lanes.map(lane) : []
  const sorts = t.sorts && typeof t.sorts === 'object' ? Object.fromEntries(Object.entries(t.sorts as Rec).map(([n, e]) => [n, instanceOf(c, e, 'entity') as Id<'entity'>])) : undefined
  return {
    ...(sorts && Object.keys(sorts).length ? { sorts } : {}),
    lanes: [...new Set(lanes)],
    steps: (t.steps as Rec[]).map((st) => ({
      t: isStr(st.t) ? st.t : '',
      note: isStr(st.note) ? r.internalText(st.note) : '',
      values: new Map(Object.entries((st.values ?? {}) as Rec).map(([k, x]) => [lane(k), String(x)])),
      events: ((st.events ?? []) as Rec[]).map((e) => {
        const on = r.resolve(e.on)
        if (!isEventItem(r.p.items[on])) throw new Error(`event on ${r.labels[on]}: expected a control action, feedback, information or operation`)
        if (!(TRACE_EVENTS as readonly unknown[]).includes(e.what ?? 'occurs')) throw new Error(`event "what" must be one of ${TRACE_EVENTS.join(', ')}`)
        const args = e.args && typeof e.args === 'object' ? Object.fromEntries(Object.entries(e.args as Rec).map(([k, x]) => [k, String(x)])) : undefined
        return { on, what: (e.what ?? 'occurs') as TraceEventKind, ...(args && Object.keys(args).length ? { args } : {}) }
      }),
    })),
  }
}

/** Fields with a shape of their own, by name (`kind.field` where the name means different things on different kinds). */
const NAMED: Record<string, Convert> = {
  when: (v, c) => (blank(v) ? null : parseWhen(c, v)),
  rules: (v, c) => { if (!Array.isArray(v)) throw new Error('expected an array'); return v.map((x: Rec) => ({ state: String(x?.state ?? ''), when: parseWhen(c, x?.when) })) },
  trace,
  'operation.params': (v, c) => {
    const rows = rowsOf(v, named, 'expected [{name, entity?, data?}]')
    uniqueNames(rows)
    return rows.map((x) => {
      const entity = x.entity ? c.r.resolve(x.entity) : ''
      if (entity && !['entity', 'relationship'].includes(c.r.p.items[entity]?.kind)) throw new Error(`${c.r.labels[entity]} is not an entity or relationship`)
      if (!entity && !x.data) throw new Error(`parameter ${x.name} needs an entity (instance parameter) or data (value parameter)`)
      return { name: (x.name as string).trim(), entity, ...(x.data ? { data: paramData(x.data as Rec) } : {}) }
    })
  },
  'variable.instanceOf': (v, c) => (v ? instanceOf(c, v, 'entity') : ''),
  'operation.derived': (v, c) => rowsOf(v, (x) => named(x) && !!x.entity && isStr(x.from) && !!x.rel, 'expected [{name, entity, from, rel}]').map((x) => ({
    name: (x.name as string).trim(), entity: instanceOf(c, x.entity, 'entity'), from: x.from as string, rel: (() => { const id = c.r.resolve(x.rel); if (c.r.p.items[id]?.kind !== 'variable') return instanceOf(c, x.rel, 'relationship'); return id })() as Id<'relationship' | 'variable'>,
  })),
  'definition.params': (v, c) => {
    const rows = rowsOf(v, (x) => named(x) && !!x.entity, 'expected [{name, entity}]')
    uniqueNames(rows)
    return rows.map((x) => ({ name: (x.name as string).trim(), entity: instanceOf(c, x.entity, 'entity') }))
  },
  body: (v, c) => {
    if (blank(v)) return null
    const { r } = c
    const ps = Array.isArray(c.fields.params) ? (c.fields.params as Rec[]).map((x) => [String(x.name ?? '').trim(), r.resolve(x.entity)] as const) : c.current?.kind === 'definition' ? c.current.params.map((x) => [x.name, x.entity] as const) : []
    const e = parseExpr(r.p, r.internalText(String(v)), undefined, Object.fromEntries(ps))
    const bad = checkError({ p: r.p, bindings: Object.fromEntries(ps) }, e)
    if (bad) throw new Error(bad)
    return e
  },
  ends: (v, c) => {
    if (!Array.isArray(v) || v.length < 2) throw new Error('expected at least two ends [{entity, role?, card?}]')
    return v.map((x: Rec) => {
      const entity = c.r.resolve(x?.entity)
      checkKind(c, entity, 'entity')
      return { entity, role: isStr(x.role) ? x.role.trim() : '', card: isStr(x.card) && x.card ? x.card : '1' }
    })
  },
  pre: condition,
  computed: condition,
  post: (v, c) => rowsOf(v, (x) => isStr(x) && !!x.trim(), 'expected an array of row strings, e.g. ["@[V-1]\' = closed"]').map((x) => parseExpr(c.r.p, c.r.internalText(x as unknown as string))),
  interrupt: (v, c, f) => NAMED.post(v, c, f),
  params: (v) => {
    const rows = rowsOf(v, (x) => named(x) && (VARIABLE_TYPES as readonly string[]).includes(x.type as string), `expected [{name, type}] with type among ${VARIABLE_TYPES.join(', ')}`)
    uniqueNames(rows)
    return rows.map((x) => ({ name: (x.name as string).trim(), ...paramData(x) }))
  },
  argsWhen: condition,
  notApplicable: (v) => {
    const rows = rowsOf(v, (n) => (GUIDE_WORDS as readonly string[]).includes(n?.guide as string), `expected [{guide, reason}] with guide among ${GUIDE_WORDS.join(', ')}`)
    return [...new Map(rows.map((n) => [n.guide, { guide: n.guide, reason: isStr(n.reason) ? n.reason : '' }])).values()]
  },
}

/** Everything else, by the field's declared type. */
const byType = (type: string): Convert => {
  if (type === 'string[]') return (v, _c, f) => {
    if (!Array.isArray(v) || v.some((x) => !isStr(x))) throw new Error('expected an array of strings')
    if (f === 'stride' && v.some((x) => !(STRIDE as readonly string[]).includes(x))) throw new Error(`values must be among ${STRIDE.join(', ')}`)
    return v
  }
  if (type === 'number | null') return (v) => { if (v !== null && !(typeof v === 'number' && Number.isFinite(v))) throw new Error('expected a number or null'); return v }
  if (type === 'boolean') return (v) => { if (typeof v !== 'boolean') throw new Error('expected a boolean'); return v }
  if (type.startsWith('integer')) return (v) => { if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 5) throw new Error('expected an integer 0..5'); return v }
  return (v, c, f) => {
    if (!isStr(v)) throw new Error('expected a string')
    const values = describeKind(c.kind)[f].values
    if (values && !values.includes(v)) throw new Error(`must be one of ${values.join(', ')}`)
    return isText(c.kind, f) ? c.r.internalText(v) : v
  }
}

/** Links: a label (or a list of labels), checked against the kinds the field allows. */
const link = (single: boolean): Convert => (v, c, f) => {
  if (!single) {
    if (!Array.isArray(v)) throw new Error('expected an array of labels')
    return [...new Set(v.map((x) => { const id = c.r.resolve(x); checkKind(c, id, f); return id }))]
  }
  if (blank(v)) {
    if (requiredRefs(c.kind).includes(f)) c.errors.push(`${f} is required`)
    return f === 'parent' || optionalRefs(c.kind).includes(f) ? null : ''
  }
  const id = c.r.resolve(v)
  checkKind(c, id, f)
  return id
}

const convertFor = (kind: Kind, f: string, type: string): Convert =>
  type.startsWith('ref | null') || type === 'ref' ? link(true) : type === 'ref[]' ? link(false) : NAMED[`${kind}.${f}`] ?? NAMED[f] ?? byType(type)

/**
 * Validate agent-supplied fields for `kind` and convert them to the internal representation
 * (labels → ids). Throws a RefError / Error describing every problem found.
 */
export function internalize(r: Resolver, kind: Kind, fields: Rec, mode: 'create' | 'update', current?: Item): Rec {
  const info = describeKind(kind)
  const errors: string[] = []
  const out: Rec = {}
  const c: Conv = { r, kind, fields, current, errors }
  for (const [f, v] of Object.entries(fields)) {
    const spec = info[f]
    if (!spec) { errors.push(`unknown field "${f}" for ${kind}; allowed: ${Object.keys(info).join(', ')}`); continue }
    try {
      out[f] = convertFor(kind, f, spec.type)(v, c, f)
    } catch (e) {
      errors.push(`${f}: ${(e as Error).message}`)
    }
  }
  if (mode === 'create') {
    for (const f of requiredRefs(kind)) if (!out[f]) errors.push(`${f} is required`)
    if (kind === 'relationship' && !out.ends) errors.push('ends is required (at least two)')
    if (kind === 'scenario') {
      const t = (out.scenarioType as string) ?? 'uca'
      if (t === 'uca' && !out.uca) errors.push('scenarioType "uca" needs the field "uca"')
      if (t === 'ca' && !out.ca) errors.push('scenarioType "ca" needs the field "ca"')
    }
  }
  if (kind === 'scenario' && out.cause !== undefined && out.cause !== '') {
    const t = (out.scenarioType as string) ?? 'uca'
    if (!CAUSES[t as 'uca' | 'ca'].some((c) => c.value === out.cause))
      errors.push(`cause "${out.cause}" does not fit scenarioType "${t}"; use ${CAUSES[t as 'uca' | 'ca'].map((c) => c.value).join(' | ')}`)
  }
  if (errors.length) throw new Error(errors.join('; '))
  return out
}

const empty = (v: unknown) => v === '' || v === null || v === false || v === 0 || (Array.isArray(v) && v.length === 0)

/** Agent-facing view of an item: labels instead of ids, empty fields left out. */
export function view(r: Resolver, it: Item, extra: Rec = {}): Rec {
  const raw = it as unknown as Rec
  const refs = new Set(refFields(it.kind))
  const out: Rec = { ref: r.labels[it.id], id: it.id, kind: it.kind }
  const whenView = (e: Expr | null) => (e ? r.externalText(printExpr(e)) : '')
  const lane = (k: Lane) => (k.kind === 'text' ? k.key : r.label(k.id))
  for (const f of Object.keys(describeKind(it.kind))) {
    const v = raw[f]
    if (f !== 'title' && empty(v)) continue
    if (f === 'status' && v === 'draft') continue
    if (f === 'parent') out.parent = r.label(v as Id)
    else if (refs.has(f)) out[f] = Array.isArray(v) ? v.map((x) => r.label(x as Id)) : r.label(v as Id)
    else if (f === 'when') out[f] = whenView(v as Expr)
    else if (f === 'argsWhen') out[f] = v ? r.externalText(printExpr(v as Expr)) : null
    else if (f === 'params' && it.kind === 'operation') out[f] = it.params.map((x) => ({ ...x, entity: x.entity ? r.label(x.entity) : '' }))
    else if (f === 'instanceOf' && it.kind === 'variable') out[f] = v ? r.label(v as Id) : ''
    else if (f === 'derived' && it.kind === 'operation') out[f] = it.derived.map((x) => ({ ...x, entity: r.label(x.entity), rel: r.label(x.rel) }))
    else if (f === 'params' && it.kind === 'definition') out[f] = it.params.map((x) => ({ name: x.name, entity: r.label(x.entity) }))
    else if (f === 'body' && it.kind === 'definition') out[f] = it.body ? r.externalText(printExpr(it.body)) : null
    else if (f === 'ends' && it.kind === 'relationship') out[f] = it.ends.map((x) => ({ entity: r.label(x.entity), ...(x.role ? { role: x.role } : {}), card: x.card }))
    else if (f === 'pre' && it.kind === 'operation') out[f] = it.pre ? r.externalText(printExpr(it.pre)) : null
    else if (f === 'computed' && it.kind === 'variable') out[f] = v ? r.externalText(printExpr(v as Expr)) : null
    else if ((f === 'post' || f === 'interrupt') && it.kind === 'operation') out[f] = (it[f] as Expr[]).map((x) => r.externalText(printExpr(x)))
    else if (f === 'rules') out[f] = (v as Rule[]).map((x) => ({ ...x, when: whenView(x.when) }))
    else if (f === 'trace') {
      const t = v as Trace
      if (!t.steps.length) continue
      out[f] = { lanes: t.lanes.map(lane), steps: t.steps.map((st) => ({ ...st, note: r.externalText(st.note), values: Object.fromEntries([...st.values].map(([k, x]) => [lane(k), x])), events: st.events.map((e) => ({ ...e, on: r.label(e.on) })) })) }
    }
    else out[f] = isStr(v) && isText(it.kind, f) ? r.externalText(v) : v
  }
  return { ...out, ...extra }
}


