import type { Lane } from './types'
import { laneEntries, laneKeys, laneLike, laneOf, laneParts, laneText, textLane } from './variables'
import { dropRef, mapRefs, refsOf as exprRefs, usesNames } from './lang'
import { rulesOf, computedOf } from './types'
import type { Expr } from './lang'
import type { Id, Item, ItemOf, Kind, Project, Scenario, Trace } from './types'

/** Names of the fields of kind K whose value type is V. */
type Fields<K extends Kind, V> = ItemOf<K> extends infer I ? I extends unknown ? { [F in keyof I]-?: I[F] extends V ? F : never }[keyof I] & string : never : never
type Registry<V> = { [K in Kind]?: readonly Fields<K, V>[] }

/** Required single references: if the target disappears, the item is deleted too (besides the entities at the ends of a relationship). */
export const REQUIRED_REFS: Registry<Id> = {
  ca: ['from', 'to'],
  feedback: ['from', 'to'],
  information: ['from', 'to'],
  uca: ['ca'],
}
/** Optional single references: cleared when the target disappears. */
export const OPTIONAL_REFS: Registry<Id | null> = {
  variable: ['about'],
  ca: ['operation'],
  uca: ['refines'],
  scenario: ['uca', 'ca', 'element'],
}
/** List references: entries are removed when the target disappears. */
export const LIST_REFS: Registry<Id[]> = {
  hazard: ['lossLinks', 'lossExclude', 'variables'],
  constraint: ['hazards'],
  requirement: ['sources'],
  assumption: ['about'],
  node: ['entities'],
  ca: ['affects'],
  uca: ['hazards'],
  scenario: ['hazards'],
}
/** Free-text fields (besides description and notes) that may contain `@[id]` mentions. */
export const TEXT_FIELDS: Registry<string> = {
  variable: ['definition'],
  uca: ['context', 'override', 'constraint'],
  scenario: ['threat'],
}

export const requiredRefs = (kind: Kind): readonly string[] => REQUIRED_REFS[kind] ?? []
export const optionalRefs = (kind: Kind): readonly string[] => OPTIONAL_REFS[kind] ?? []
export const singleRefs = (kind: Kind) => [...requiredRefs(kind), ...optionalRefs(kind)]
export const listRefs = (kind: Kind): readonly string[] => LIST_REFS[kind] ?? []
export const textFields = (kind: Kind): readonly string[] => ['description', 'notes', ...(TEXT_FIELDS[kind] ?? [])]

/** Dynamic field access by a registry field name; the only untyped view on items. */
export const getField = (it: Item, f: string): unknown => (it as unknown as Record<string, unknown>)[f]
export const setField = (it: Item, f: string, v: unknown) => {
  ;(it as unknown as Record<string, unknown>)[f] = v
}
export const getList = (it: Item, f: string) => (getField(it, f) as Id[] | undefined) ?? []

const MENTION_RE = /@\[([^\]]+)\]/g
export const mention = (id: Id) => `@[${id}]`
/** Ids mentioned as `@[id]` in a text. */
export const mentions = (text: string): Id[] => [...text.matchAll(MENTION_RE)].map((m) => m[1])
/** Text split into plain strings and `@[id]` references. */
export const splitMentions = (text: string): (string | { id: Id })[] =>
  text.split(/(@\[[^\]]+\])/).filter(Boolean).map((part) => { const m = /^@\[([^\]]+)\]$/.exec(part); return m ? { id: m[1] } : part })
export const replaceMentions = (text: string, f: (id: Id, whole: string) => string) =>
  text.replace(MENTION_RE, (whole, id: string) => f(id, whole))

/** The UCA (type 'uca') or control action (type 'ca') a scenario explains. */
/** The UCA a type 'uca' scenario explains. */
export const ucaOf = (s: Scenario): Id | null => (s.scenarioType === 'uca' ? s.uca : null)
export const scenarioTarget = (s: Scenario): Id | null => (s.scenarioType === 'uca' ? s.uca : s.ca)

/** All ids an item refers to (excluding its tree parent). */
export function refsOf(it: Item): Id[] {
  const out: Id[] = []
  for (const f of singleRefs(it.kind)) {
    const v = getField(it, f)
    if (typeof v === 'string' && v) out.push(v)
  }
  for (const f of listRefs(it.kind)) out.push(...getList(it, f))
  if ((it.kind === 'uca' || it.kind === 'hazard') && it.when) out.push(...exprRefs(it.when))
  if (it.kind === 'relationship') out.push(...it.ends.map((e) => e.entity).filter(Boolean))
  if (it.kind === 'operation') out.push(...it.params.map((x) => x.entity).filter(Boolean), ...it.params.flatMap((x) => (x.via ? [x.via.rel] : [])))
  if (it.kind === 'operation' && it.pre) out.push(...exprRefs(it.pre))
  if (it.kind === 'definition') out.push(...it.params.map((x) => x.entity).filter(Boolean), ...(it.body ? exprRefs(it.body) : []))
  if (it.kind === 'operation') for (const r of [...it.post, ...it.interrupt]) out.push(...exprRefs(r))
  if (it.kind === 'variable') for (const r of rulesOf(it)) out.push(...exprRefs(r.when))
  if (it.kind === 'variable' && computedOf(it)) out.push(...exprRefs(computedOf(it)!))
  if (it.kind === 'scenario') out.push(...traceRefs(it.trace))
  for (const f of textFields(it.kind)) out.push(...mentions(getField(it, f) as string))
  return out
}

/** Variables, control actions and feedback a trace mentions. */
export const traceRefs = (t: Trace): Id[] => [...new Set([...t.lanes, ...t.steps.flatMap((s) => [...laneKeys(s.values), ...s.events.map((e) => laneOf(e.on))])])].flatMap((k) => { const w = laneText(k); return w !== null ? mentions(w) : [laneParts(k).id] })

/** Items that refer to `id` (via parent, refs or mentions). */
export function incoming(p: Project, id: Id): Item[] {
  return Object.values(p.items).filter((o) => o.id !== id && (o.parent === id || refsOf(o).includes(id)))
}

/** Items whose list references contain `id`. */
export function linkedTo(p: Project, id: Id): Item[] {
  return Object.values(p.items).filter((o) => listRefs(o.kind).some((f) => getList(o, f).includes(id)))
}

/** The condition with `from` replaced by `to`, or what refers to it removed. */
const reref = (e: Expr | null, from: Id, to: Id | null): Expr | null => (e && (to ? mapRefs(e, (id) => (id === from ? to : null)) : dropRef(e, from)))

/** Replace (to !== null) or remove (to === null) every reference to `from` in the draft item. */
export function rewriteRefs(it: Item, from: Id, to: Id | null) {
  for (const f of requiredRefs(it.kind)) if (to && getField(it, f) === from) setField(it, f, to)
  for (const f of optionalRefs(it.kind)) if (getField(it, f) === from) setField(it, f, to)
  for (const f of listRefs(it.kind)) {
    const next: Id[] = []
    for (const x of getList(it, f)) {
      const y = x === from ? to : x
      if (y && !next.includes(y)) next.push(y)
    }
    setField(it, f, next)
  }
  if (it.kind === 'uca' || it.kind === 'hazard') it.when = reref(it.when, from, to)
  if (it.kind === 'relationship' && to) it.ends = it.ends.map((e) => (e.entity === from ? { ...e, entity: to } : e))
  if (it.kind === 'operation') {
    const gone = it.params.filter((x) => x.entity === from && !to).map((x) => x.name)
    it.params = it.params.flatMap((x) => (x.entity !== from ? [x] : to ? [{ ...x, entity: to }] : [])).map((x) => (x.via?.rel === from ? { ...x, via: to && x.via ? { ...x.via, rel: to as Id<'relationship'> } : undefined } : x))
    if (it.pre) { const w = reref(it.pre, from, to); it.pre = w && !usesNames(w, gone) ? w : null }
    it.post = it.post.flatMap((r) => { const w = reref(r, from, to); return w && !usesNames(w, gone) ? [w] : [] })
    it.interrupt = it.interrupt.flatMap((r) => { const w = reref(r, from, to); return w && !usesNames(w, gone) ? [w] : [] })
  }
  if (it.kind === 'definition') {
    const gone = it.params.filter((x) => x.entity === from && !to).map((x) => x.name)
    it.params = it.params.flatMap((x) => (x.entity !== from ? [x] : to ? [{ ...x, entity: to as Id<'entity'> }] : []))
    if (it.body) { const w = reref(it.body, from, to); it.body = w && !usesNames(w, gone) ? w : null }
  }
  if (it.kind === 'variable' && it.layer === 'domain') it.rules = rulesOf(it).flatMap((r) => { const w = reref(r.when, from, to); return w ? [{ ...r, when: w }] : [] })
  if (it.kind === 'variable' && it.layer === 'domain' && it.computed) it.computed = reref(it.computed, from, to)
  if (it.kind === 'scenario' && traceRefs(it.trace).includes(from)) {
    const t = it.trace
    // lanes of single instances ("<variable>@t1") follow their variable
    const move = (k: Lane): Lane | null => { const w = laneText(k); if (w !== null) return to ? textLane(w.split(mention(from)).join(mention(to))) : k; const { id } = laneParts(k); return id !== from ? k : to ? laneLike(to, k) : null }
    t.lanes = [...new Set(t.lanes.flatMap((x) => move(x) ?? []))]
    for (const st of t.steps) {
      st.values = Object.fromEntries(laneEntries(st.values).flatMap(([k, v]) => { const m = move(k); return m ? [[m, v]] : [] }))
      st.events = st.events.flatMap((e) => (e.on !== from ? [e] : to ? [{ ...e, on: to }] : []))
    }
  }
  if (to) {
    for (const f of textFields(it.kind)) setField(it, f, (getField(it, f) as string).split(mention(from)).join(mention(to)))
  }
}

/** Replace `from` by several ids in every list reference of the draft item. */
export function replaceInLists(it: Item, from: Id, tos: Id[]) {
  for (const f of listRefs(it.kind)) {
    const list = getList(it, f)
    const at = list.indexOf(from)
    if (at >= 0) setField(it, f, [...new Set([...list.slice(0, at), ...tos, ...list.slice(at + 1)])])
  }
}

/** Ids whose required refs or owners point into `dead` (transitively) – cascade set. */
export function cascadeSet(p: Project, seed: Iterable<Id>): Set<Id> {
  const dead = new Set<Id>(seed)
  const ownerDead = (it: Item) =>
    (it.kind === 'variable' && !!it.parent && dead.has(it.parent)) ||
    (it.kind === 'scenario' && dead.has(scenarioTarget(it) ?? '')) ||
    (it.kind === 'relationship' && it.ends.some((e) => dead.has(e.entity))) ||
    requiredRefs(it.kind).some((f) => dead.has(getField(it, f) as Id))
  let changed = true
  while (changed) {
    changed = false
    for (const it of Object.values(p.items)) {
      if (dead.has(it.id) || !ownerDead(it)) continue
      dead.add(it.id)
      changed = true
    }
  }
  return dead
}
