import { elideAt } from '../model/lang/instances'
import { effectiveLosses, hazardScope, hazardTrace, scenarioHazards } from '../model/stpa/hazards'
import { CAUSE_LABELS, type Scenario, scenarioTarget } from '../model/stpa/scenario'
import { GUIDE_WORD_LABELS } from '../model/stpa/controlStructure'
import { byLabel, computeLabels, DELETED, renderText } from '../model/project/labels'
import { endName, relName, shortName, variableName } from '../model/domain/names'
import { LIFETIME_TEXT, readRel } from '../model/domain/relationship'
import { inheritedOperations, operationsOf } from '../model/operation/operations'
import { opCtx } from '../model/operation/precondition'
import { witness } from '../model/simulation/diagnosis'
import { replay } from '../model/simulation/replay'
import { Lane, type State } from '../model/trace/lane'
import { flatten, itemsOfKind } from '../model/project/tree'
import { generateUcaText } from '../model/uca/ucaText'
import { paramSummary } from '../model/stpa/actionParams'
import { describeStates } from '../model/types/typeSpec'
import { attributesOf, isPredicate, variablesIn } from '../model/domain/relations'
import { beliefsOf, controlledBy, signalsOf } from '../model/stpa/processModel'
import { iconMark } from './icons'
import { formatExpr, KW_CLOSE, KW_OPEN, plainKw, type Reader } from '../model/lang/text/print'
import type { Expr } from '../model/expr/ast'
import { aboutOf, computedOf, LAYER_SHORT, otherwiseOf, rulesOf, structOf, type Variable } from '../model/domain/variable'
import { type Id, type Item, type Kind, type Status, STATUSES } from '../model/base/ids'
import type { Project } from '../model/project/item'
import { TRACE_EVENT_LABELS } from '../model/trace/types'



export const SECTIONS = [
  ['summary', 'Summary'],
  ['domain', 'Domain model'],
  ['step1', 'Losses, hazards, system constraints'],
  ['structure', 'Control structure'],
  ['ucas', 'Unsafe control actions'],
  ['scenarios', 'Loss scenarios'],
  ['requirements', 'Requirements & mitigations'],
  ['assumptions', 'Assumptions'],
  ['trace', 'Traceability'],
] as const
export type SectionKey = (typeof SECTIONS)[number][0]
interface Chapter { key: string; title: string; img?: 'domain' | 'structure'; tables: Table[] }
/** Report order: the two diagrams sit in their narrative place; the domain and structure element tables form a catalog at the end. */
export function chapters(tables: Table[], o: ExportOptions): Chapter[] {
  const on = (k: string) => o.sections.includes(k as SectionKey)
  const out: Chapter[] = []
  for (const [key, title] of SECTIONS) {
    if (key === 'summary' || !on(key)) continue
    out.push(key === 'domain' || key === 'structure' ? { key, title, img: key, tables: [] } : { key, title, tables: tables.filter((t) => t.section === key && !t.sheetOnly) })
  }
  const order = ['Entities', 'Relationships', 'Variables', 'Signals', 'Beliefs', 'Definitions', 'Operations']
  const rank = (t: Table) => (t.section === 'domain' ? Math.max(0, order.indexOf(t.name)) : order.length)
  const cat = tables.filter((t) => (t.section === 'domain' || t.section === 'structure') && on(t.section)).sort((a, b) => rank(a) - rank(b))
  if (cat.length) out.push({ key: 'catalog', title: 'Element catalog', tables: cat })
  return out
}

export interface ExportOptions {
  sections: SectionKey[]
  statuses: Status[]
  tag: string
}
export const defaultOptions = (): ExportOptions => ({ sections: SECTIONS.map((s) => s[0]), statuses: [...STATUSES], tag: '' })

export interface Table {
  /** Rendered as a grid (first column = row label, other cells a mark) instead of cards. */
  matrix?: boolean
  /** Rendered as a plain grid of IDs (cells link to the items) */
  grid?: boolean
  /** In a grid: a first-column value repeating the one above is left blank in the HTML */
  group?: boolean
  section: SectionKey
  name: string
  columns: string[]
  rows: string[][]
  /** Labels shown inside another record (a signal or belief inside its world variable) → the record that holds them, with their own title */
  alias?: Record<string, { to: string; title: string }>
  /** Relative column weights for Word */
  widths?: number[]
  /** Only for spreadsheets, not for the report chapters */
  sheetOnly?: boolean
  /** Per record id: a trace shown directly below that record's card */
  traces?: Record<string, TraceGrid>
}

/** One scenario trace as a grid: a column per step, a row per state variable that has a value, grouped by layer. */
export interface TraceGrid {
  steps: { t: string; note: string; events: string[]; flags: string[] }[]
  rows: { group: string; name: string; cells: { v: string; changed: boolean; bad: boolean }[] }[]
}

/** Build all report tables with resolved, current labels – shared by the Word and Excel exports. */
export function buildTables(p: Project, o: ExportOptions, icons = false): Table[] {
  const L = computeLabels(p)
  const T = (t: string) => renderText(L, t)
  const lab = (ids: Id[]) => ids.map((i) => L[i] ?? DELETED).join(', ')
  const name = (id: Id) => (id && p.items[id] ? `${L[id]} ${p.items[id].title}`.trim() : '')
  const keep = (it: Item) => o.statuses.includes(it.status) && (!o.tag || it.tags.includes(o.tag))
  const vname = (v: { id: Id; title: string }) => `${L[v.id]} ${v.title}`
  /** A formal condition as the rule editor shows it: TLA+-style block, items by title. */
  const read: Reader = (id, at, next) => { const v = p.items[id]; const r = v?.kind === 'variable' ? p.items[v.parent ?? ''] : null; return r?.kind === 'relationship' && v && isPredicate(p, v as Variable) ? readRel(r, r.ends.map((e, i) => at[i] || endName(p, e))) + (next ? "'" : '') : null }
  const F = (e: Expr | null | undefined, bindings?: Record<string, Id<'entity'>>) => (e ? (icons ? (x: string) => x : plainKw)(formatExpr(elideAt(p, e, bindings), (id) => { const it = p.items[id]; return it?.kind === 'variable' ? variableName(p, it) || it.title : it?.title || L[id] || DELETED }, read, true)) : '')
  const kw = (w: string) => (icons ? KW_OPEN + w + KW_CLOSE : w)
  const vtype = (v: Variable) => v.type === 'boolean' ? 'boolean' : v.type === 'range' ? 'range' + (v.rangeType ? ` ${v.rangeType}` : '') : v.type === 'symbolic' ? 'symbolic' + (v.symbolicType ? ` ${v.symbolicType}` : '') : v.type === 'period' ? 'period' + (v.symbolicType ? ` of ${v.symbolicType}` : '') : v.type === 'set' ? 'set of ' + (v.enumType || `{${v.states.join(', ')}}`) : 'enum' + (v.enumType ? ` ${v.enumType}` : '')
  const common = (it: Item) => [L[it.id], it.title, T(it.description)]
  const tail = (it: Item) => [it.status, it.tags.join(', '), T(it.notes)]
  const tailH = ['Status', 'Tags', 'Notes']
  const tree = <K extends Kind>(kind: K) => flatten(p, kind).filter(({ item }) => keep(item))
  const flat = <K extends Kind>(kind: K) => itemsOfKind(p, kind).sort((a, b) => a.rank - b.rank).filter(keep)
  const out: Table[] = []
  const push = (section: SectionKey, name: string, columns: string[], rows: string[][], widths?: number[]) => out.push({ section, name, columns, rows, widths })

  push('step1', 'Losses', ['ID', 'Loss', 'Description', ...tailH], tree('loss').map(({ item }) => [...common(item), ...tail(item)]), [1, 3, 5, 1.2, 1.5, 3])
  push('step1', 'Hazards', ['ID', 'Hazard', 'Description', 'Losses', 'State variables', 'Formal condition', 'Security', ...tailH], tree('hazard').map(({ item }) => [...common(item), lab(effectiveLosses(p, item.id)), item.variables.map((v) => name(v)).join('\n'), F(item.when), item.security ? 'yes' : '', ...tail(item)]), [1, 3, 4, 1.3, 1.5, 2.5, 1, 1.2, 1.5, 2.5])
  push('step1', 'System constraints', ['ID', 'Constraint', 'Description', 'Hazards', 'Formal constraint', ...tailH], tree('constraint').map(({ item }) => [...common(item), lab(item.hazards), F(item.invariant), ...tail(item)]), [1, 3, 4, 1.3, 2, 1.2, 1.5, 2.5])

  push('domain', 'Entities', ['ID', 'Entity', 'Description', 'Relation to parent', 'Variables', 'Operations', 'Status', 'Tags'],
    tree('entity').map(({ item: e }) => [...common(e), e.parent ? e.relation : '', attributesOf(p, e.id).map((a) => `${vname(a.v)} : ${vtype(a.v)}` + (a.inherited ? ` (from ${name(a.from)})` : '')).join('\n'), [...operationsOf(p, e.id).map((o) => o.title), ...inheritedOperations(p, e.id).map(({ o, from }) => `${o.title} (from ${name(from)})`)].join('\n'), e.status, e.tags.join(', ')]), [0.8, 2, 4, 1.2, 3, 3, 1.2, 1.5])
  // world variables carry their signals and beliefs (and who controls them); internal variables and signals / beliefs about nothing shown get their own record
  const allVars = itemsOfKind(p, 'variable').sort(byLabel(L)).filter(keep)
  const folded = (v: Variable) => (v.layer === 'signal' || v.layer === 'belief') && !!aboutOf(v) && allVars.some((w) => w.id === aboutOf(v))
  const alias: Record<string, { to: string; title: string }> = {}
  const ico = (v: Variable) => (icons ? iconMark(isComputed(v) ? 'layer-computed' : `layer-${v.layer}`) : '')
  const isComputed = (v: Variable) => v.layer === 'domain' && !!computedOf(v)
  type Own = { title?: string; to?: Id } | undefined
  const ownerOf = (x: Variable) => p.items[x.parent ?? ''] as Own
  const path = (x: Variable) => { const o = ownerOf(x); return `${o?.title ?? ''}${x.layer === 'signal' && o?.to ? ` → ${p.items[o.to]?.title ?? ''}` : ''}` }
  /** On a world variable's card: just who observes / believes it; the detail is in the Signals and Beliefs tables. */
  const sub = (w: Variable, layer: string) => [...new Set(allVars.filter((x) => aboutOf(x) === w.id && x.layer === layer).map((x) => { alias[L[x.id]] = { to: L[w.id], title: x.title }; return path(x) }))].join(', ')
  const layerRows = (layer: 'signal' | 'belief') => allVars.filter((x) => x.layer === layer && folded(x)).map((x) => ({ x, key: `${path(x)}\u0000${variableName(p, p.items[aboutOf(x) as Id] as Variable)}` })).sort((a, b) => a.key.localeCompare(b.key)).map((r) => r.x)
  const aboutName = (x: Variable) => { const w = p.items[aboutOf(x) as Id] as Variable; return `${L[w.id]} ${variableName(p, w)}` }
  push('domain', 'Variables', ['ID', 'Variable', 'Description', 'Definition', 'Layer', 'Owner', 'About', 'Type', 'Values', 'Computed from', 'Signals', 'Beliefs', 'Controlled by', 'Status'],
    allVars.filter((v) => !folded(v)).map((v) => [L[v.id], ico(v) + v.title, T(v.description), T(v.definition), v.layer === 'domain' ? '' : LAYER_SHORT[v.layer], name(v.parent as Id), name(aboutOf(v) ?? ''), vtype(v) + (structOf(v) ? ` (field of ${structOf(v)!.type})` : ''), describeStates(v), (computedOf(v) ? [F(computedOf(v))] : []).concat(rulesOf(v).map((r) => `${r.state} ${kw('when')}\n${F(r.when).split('\n').map((l) => '  ' + l).join('\n')}`)).concat(rulesOf(v).length && otherwiseOf(v) ? [`${kw('otherwise')} ${otherwiseOf(v)}`] : []).join('\n'), v.layer === 'domain' ? sub(v, 'signal') : '', v.layer === 'domain' ? sub(v, 'belief') : '', v.layer === 'domain' ? lab(controlledBy(p, v.id).map((c) => c.id)) : '', v.status]), [0.8, 2, 3, 5, 0.9, 2, 2, 1.4, 2, 3, 3, 3, 2, 1])
  out[out.length - 1].alias = alias
  const dropEmpty = (t: Table, c: number) => { if (t.rows.every((r) => !r[c])) { t.columns.splice(c, 1); t.widths?.splice(c, 1); t.rows.forEach((r) => r.splice(c, 1)) } }
  out.push({ section: 'domain', name: 'Signals', grid: true, group: true, columns: ['Feedback → receiver', 'ID', 'Signal', 'About', 'Definition'], widths: [3, 1, 3, 3, 5],
    rows: layerRows('signal').map((x) => { alias[L[x.id]] = { to: L[aboutOf(x) as Id], title: x.title }; return [path(x), L[x.id], ico(x) + (x.title.trim() || variableName(p, p.items[aboutOf(x) as Id] as Variable)), aboutName(x), T(x.definition)] }) })
  out.push({ section: 'domain', name: 'Beliefs', grid: true, group: true, columns: ['Controller', 'ID', 'Belief', 'About', 'Fed by signals', 'Definition'], widths: [2.5, 1, 3, 3, 3.5, 4],
    rows: layerRows('belief').map((x) => { alias[L[x.id]] = { to: L[aboutOf(x) as Id], title: x.title }; return [ownerOf(x)?.title ?? '', L[x.id], ico(x) + (x.title.trim() || variableName(p, p.items[aboutOf(x) as Id] as Variable)), aboutName(x), allVars.filter((y) => y.layer === 'signal' && aboutOf(y) === aboutOf(x) && (p.items[y.parent ?? ''] as Own)?.to === x.parent).map((y) => `${L[y.id]} ${ownerOf(y)?.title ?? ''}`).join(', '), T(x.definition)] }) })
  dropEmpty(out[out.length - 2], 4); dropEmpty(out[out.length - 1], 5)
  push('domain', 'Operations', ['ID', 'Operation', 'Description', 'Spontaneous', 'Parameters', 'Precondition', 'Postcondition', 'Realized by', 'Duration', 'Status'],
    flat('operation').map((o) => [...common(o), o.spontaneous ? 'yes' : '', o.params.map((x) => `${x.name}: ${x.entity ? name(x.entity) : x.data ? x.data.type : ''}`).join('\n'), F(o.pre, opCtx(p, o).bindings), o.post.map((r) => F(r, opCtx(p, o).bindings)).map((t, i) => o.post.length > 1 ? (i ? kw('and') + ' ' : '    ') + t.split('\n').join('\n    ') : t).join('\n'), itemsOfKind(p, 'ca').filter((c) => c.operation === o.id).map((c) => name(c.id)).join('\n'), o.duration, o.status]), [0.8, 2, 3, 1, 2, 3, 4, 2, 1, 1])
  push('domain', 'Definitions', ['ID', 'Definition', 'Description', 'Parameters', 'Holds when', 'Status'],
    flat('definition').map((d) => [...common(d), d.params.map((x) => `${x.name}: ${name(x.entity)}`).join('\n'), F(d.body, Object.fromEntries(d.params.map((x) => [x.name, x.entity]))), d.status]), [0.8, 2, 3, 2, 6, 1])
  push('domain', 'Relationships', ['ID', 'Name', 'Description', 'Reads as', 'Ends', 'Cardinality', 'Over time'], flat('relationship').filter((r) => !r.part).map((r) => [...common(r), relName(p, r), r.ends.map((e) => endName(p, e)).join(', '), r.ends.map((e) => e.card).join(' : '), r.lifetime === 'undecided' ? '' : LIFETIME_TEXT[r.lifetime]]))

  const titles = (vs: { id: Id; title: string }[]) => vs.map((v) => `${ico(v as Variable)}${vname(v)} : ${vtype(v as Variable)}`).join('\n')
  push('structure', 'Control structure elements', ['ID', 'Element', 'Description', 'Role', 'Parent', 'Domain entities', 'Process model', 'Internal state', 'Status'],
    tree('node').map(({ item: n }) => [...common(n), n.role, n.parent ? name(n.parent) : '', n.entities.map(name).join(', '), titles(beliefsOf(p, n.id)), titles(variablesIn(p, 'internal', n.id)), n.status]))
  push('structure', 'Control actions', ['ID', 'Control action', 'Description', 'From', 'To', 'Actuator', 'Parameters', 'Affects', 'Status'], flat('ca').map((c) => [...common(c), name(c.from), name(c.to), c.actuator, c.params.map((x) => paramSummary(p, x)).join('; '), lab(c.affects), c.status]))
  push('structure', 'Feedback', ['ID', 'Feedback', 'Description', 'From', 'To', 'Sensor', 'Signals', 'Status'], flat('feedback').map((c) => [...common(c), name(c.from), name(c.to), c.sensor, titles(signalsOf(p, c.id)), c.status]))
  push('structure', 'Other information', ['ID', 'Information', 'Description', 'From', 'To', 'Status'], flat('information').map((c) => [...common(c), name(c.from), name(c.to), c.status]))

  push('ucas', 'Unsafe control actions', ['ID', 'Control action', 'Type', 'Unsafe control action', 'Formal context', 'Hazards', 'Controller constraint', 'Status', 'Tags'],
    flat('uca').sort(byLabel(L)).map((u) => [L[u.id], name(u.ca), GUIDE_WORD_LABELS[u.guide], generateUcaText(p, L, u), F(u.when), lab(u.hazards), T(u.constraint), u.status, u.tags.join(', ')]), [1, 2, 1.6, 4, 3, 1.3, 3, 1, 1.2])
  push('scenarios', 'Loss scenarios', ['ID', 'Type', 'Applies to', 'Cause', 'Scenario', 'Description', 'Hazards', 'Adversarial', 'STRIDE', 'Threat', 'Severity', 'Likelihood', 'Risk', 'Status'],
    flat('scenario').sort(byLabel(L)).map((s) => [L[s.id], s.scenarioType === 'ca' ? 'Control action not executed properly' : 'Unsafe control action', L[scenarioTarget(s) ?? ''] ?? '', s.cause ? CAUSE_LABELS[s.cause] : '', s.title, T(s.description), lab(scenarioHazards(p, s)), s.adversarial ? 'yes' : '', s.stride.join(', '), T(s.threat), s.severity ? String(s.severity) : '', s.likelihood ? String(s.likelihood) : '', s.severity && s.likelihood ? String(s.severity * s.likelihood) : '', s.status]), [1, 1.4, 1, 2, 4, 6, 1.2, 1.4, 2, 3, 1.3, 1.4, 0.9, 1.1])
  /** One trace as readable rows: per step what happens (events with their instances), what changes (old → new, world first, then signals, beliefs, internal state) and where the belief and the world part ways; the verdict of the UCA context on the step that sends / withholds the action. Only the changes are listed, derived values included. */
  const traceRows = (s: Scenario) => {
    const t = s.trace
    const wit = witness(p, s)
    const LAYERS = ['domain', 'signal', 'belief', 'internal']
    const lane = (l: Lane) => {
      if (l.kind !== 'var') return { rank: 0, text: l.kind === 'text' ? `“${l.text}”` : l.key }
      const { id, at: names } = l
      const v = p.items[id]
      return v?.kind === 'variable' ? { rank: LAYERS.indexOf(v.layer), text: `${v.layer === 'domain' ? '' : LAYER_SHORT[v.layer] + ' '}${L[id]} ${variableName(p, v) || v.title}${names.length ? ` (${names.join(', ')})` : ''}`.trim() } : { rank: 0, text: DELETED }
    }
    let prev: State = new Map()
    let seen = new Set<string>()
    const rp = replay(p, t)
    return t.steps.map((st, i) => {
      const cur = rp.state(i)
      const changes = [...cur].filter(([k, x]) => x !== '' && x !== prev.get(k)).map(([k, x]) => ({ ...lane(k), x, was: prev.get(k) })).sort((a, b) => a.rank - b.rank || a.text.localeCompare(b.text, undefined, { numeric: true }))
      prev = cur
      const ev = st.events.map((e) => `${name(e.on) || DELETED}${e.args && Object.keys(e.args).length ? ` (${Object.entries(e.args).map(([k, x]) => `${k} = ${x}`).join(', ')})` : ''}: ${TRACE_EVENT_LABELS[e.what]}`)
      const mm = rp.step(i).mismatches()
      const key = (m: { lane: Lane; value: string; actual: string }) => `${m.lane.key}\u0000${m.value}\u0000${m.actual}`
      const warn = mm.filter((m) => !seen.has(key(m))).map((m) => `${lane(m.lane).text} is “${m.value}” but ${L[m.world]} is “${m.actual}”`)
      seen = new Set(mm.map(key))
      const verdict = wit && wit.step === i ? [`${wit.ok ? '✓' : '✗'} ${wit.why}`] : []
      return [i ? '' : L[s.id], st.t || String(i), [...ev, ...warn.map((w) => '≠ ' + w), ...verdict].join('\n'), changes.map((c) => `${c.text}: ${c.was !== undefined ? c.was + ' → ' : ''}${c.x}`).join('\n'), T(st.note)]
    })
  }
  const traceGrid = (s: Scenario): TraceGrid => {
    const t = s.trace
    const wit = witness(p, s)
    const GROUPS = ['World', 'Signals', 'Beliefs', 'Internal state']
    const rp = replay(p, t)
    const states = t.steps.map((_, i) => rp.state(i))
    const info = (l: Lane) => {
      if (l.kind !== 'var') return { g: 0, group: GROUPS[0], text: l.kind === 'text' ? `“${l.text}”` : l.key }
      const { id, at: names } = l
      const v = p.items[id]
      if (v?.kind !== 'variable') return { g: 0, group: GROUPS[0], text: DELETED }
      const g = Math.max(0, ['domain', 'signal', 'belief', 'internal'].indexOf(v.layer))
      const owner = g >= 2 && v.parent ? name(v.parent) : ''
      return { g, group: owner ? `${GROUPS[g]} of ${owner}` : GROUPS[g], text: `${L[id]} ${(owner ? shortName(p, v) : variableName(p, v)) || v.title}${names.length ? ` (${names.join(', ')})` : ''}`.trim() }
    }
    const lanes = [...new Set(states.flatMap((st) => [...st].filter(([, x]) => x !== '').map(([k]) => k)))].map((k) => ({ k, ...info(k) })).sort((a, b) => a.g - b.g || a.group.localeCompare(b.group, undefined, { numeric: true }) || a.text.localeCompare(b.text, undefined, { numeric: true }))
    const bad = t.steps.map((_, i) => new Set(rp.step(i).mismatches().map((m) => m.lane)))
    return {
      steps: t.steps.map((st, i) => ({
        t: st.t || String(i), note: T(st.note),
        events: st.events.map((e) => `${name(e.on) || DELETED}${e.args && Object.keys(e.args).length ? ` (${Object.entries(e.args).map(([k, x]) => `${k} = ${x}`).join(', ')})` : ''}: ${TRACE_EVENT_LABELS[e.what]}`),
        flags: [...rp.step(i).mismatches().map((m) => `≠ ${info(m.lane).text} is “${m.value}” but ${L[m.world]} is “${m.actual}”`), ...(wit && wit.step === i ? [`${wit.ok ? '✓' : '✗'} ${wit.why}`] : [])],
      })),
      rows: lanes.map((l) => ({ group: l.group, name: l.text, cells: states.map((st, i) => ({ v: st.get(l.k) ?? '', changed: i > 0 && (st.get(l.k) ?? '') !== (states[i - 1].get(l.k) ?? ''), bad: bad[i].has(l.k) })) })),
    }
  }
  const scen = flat('scenario').sort(byLabel(L))
  push('scenarios', 'Scenario traces', ['Scenario', 'Step', 'Events', 'State changes', 'Note'], scen.flatMap(traceRows), [1, 0.8, 2, 3, 4])
  out[out.length - 1].sheetOnly = true
  const ls = out.find((x) => x.name === 'Loss scenarios')
  if (ls) ls.traces = Object.fromEntries(scen.filter((s) => s.trace.steps.length).map((s) => [L[s.id], traceGrid(s)]))
  push('requirements', 'Requirements & mitigations', ['ID', 'Requirement', 'Description', 'Type', 'Derived from', ...tailH], tree('requirement').map(({ item }) => [...common(item), item.type, lab(item.sources), ...tail(item)]))
  push('assumptions', 'Assumptions', ['ID', 'Assumption', 'Description', 'Kind', 'Formal condition', 'About', ...tailH], flat('assumption').map((a) => { const c = common(a); return [...c.slice(0, 3), a.role === 'law' ? 'Domain law' : a.role === 'initial' ? 'Initial condition' : a.role === 'property' ? 'Expected property' : 'Note', F(a.when), lab(a.about), ...tail(a)] }))

  // trace
  const ucaList = itemsOfKind(p, 'uca').sort(byLabel(L))
  const hz = flatten(p, 'hazard')
  const scopes = hz.map(({ item }) => hazardScope(p, item.id))
  const lossList = itemsOfKind(p, 'loss').sort(byLabel(L))
  out.push({ section: 'trace', name: 'Hazard × loss matrix', matrix: true, columns: ['Hazard', ...lossList.map((l) => L[l.id])],
    rows: hz.map(({ item, depth }) => { const ls = effectiveLosses(p, item.id); return ['\u00a0'.repeat(depth * 2) + L[item.id], ...lossList.map((l) => (ls.includes(l.id) ? '●' : ''))] }) })
  out.push({ section: 'trace', name: 'UCA × hazard matrix', matrix: true, columns: ['UCA', ...hz.map(({ item }) => L[item.id])],
    rows: ucaList.map((u) => [L[u.id], ...scopes.map((sc) => (u.hazards.some((h) => sc.has(h)) ? '●' : ''))]) })
  push('trace', 'Traceability per hazard', ['Hazard', 'Losses', 'Constraints', 'UCAs', 'Scenarios', 'Requirements'],
    flatten(p, 'hazard').map(({ item }) => {
      const t = hazardTrace(p, item.id)
      const ids = (xs: { id: Id }[]) => lab(xs.map((x) => x.id))
      return [name(item.id), lab(t.losses), ids(t.constraints), ids(t.ucas), ids(t.scenarios), ids(t.requirements)]
    }), [3, 1.5, 1.5, 2, 2, 2])

  return out.filter((t) => o.sections.includes(t.section)).filter((t) => t.rows.length > 0 || t.section === 'trace').map((t) => ({ ...t, rows: t.rows.filter((r) => r.length) }))
}


