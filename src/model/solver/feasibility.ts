import { satisfiable, type SmtResult } from './satisfiable'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'
import type { Expr } from '../expr/ast'
import { instanceName, type SmtPart } from './lowering'
import { diffLayouts, type Forbidden, instanceLayout, markDiff } from '../diagram/instanceLayout'
import { Lane } from '../trace/lane'
import { bareEnv, type Env, evalExpr } from '../lang/eval'
import { unfold } from '../lang/unfold'
import { and, eq, is, or, val } from '../expr/build'
import { say } from '../lang/text/sentence'
import type { DomainLayout } from '../diagram/domainLayout'
import { varsOf } from '../lang/literals'
import { computeLabels } from '../project/labels'
import { because, conflict } from './issues'
import { allParams } from '../operation/operations'
import { assignment, existence } from '../operation/postcondition'
import { opCtx, preCtx } from '../operation/precondition'
import { manyEntity, predicateOf } from '../domain/relations'
import { itemsOfKind } from '../project/tree'


type Wit = Extract<SmtResult, { status: 'sat' }>['witness']

/** The names a condition gives to the instances of the state found: each `some x in E` binder names an instance of E where its body holds (first free one), so the example reads like the rule. */
function bindNames(p: Project, e: Expr, ctx: SmtPart['ctx'], witness: Wit, n: number): { names: Record<string, string>; forbidden: Forbidden[] } {
  const vals = new Map<Lane, string>()
  for (const w of witness) if (w.id && w.value !== '' && !w.label.includes('\u2032')) vals.set(Lane.variable(w.id, w.names ?? []), w.value.replace(/^#/, ''))
  const env: Env = bareEnv((l) => vals.get(l), { lanes: () => [...vals.keys()], instances: (en) => Array.from({ length: n }, (_, i) => instanceName(p, en, i)) })
  const out: Record<string, string> = {}, used = new Set<string>(), forbidden: Forbidden[] = []
  const holds = (x: Expr, c: SmtPart['ctx'], bind: Record<string, string>) => { try { return evalExpr(c, x, env, bind) === true } catch { return false } }
  const go = (x: Expr, c: SmtPart['ctx'], bind: Record<string, string>): void => {
    const u = unfold(p, x, Object.keys(c.bindings ?? {}))
    if (u.k === 'quant' && u.q === 'some') {
      const inner = { ...c, bindings: { ...c.bindings, [u.name]: u.entity } }
      for (let i = 0; i < n; i++) {
        const inst = instanceName(p, u.entity, i)
        if (used.has(inst) || Object.values(bind).includes(inst)) continue
        if (evalExpr(inner, u.body, env, { ...bind, [u.name]: inst }) === true) {
          if (u.name && !(inst in out) && !Object.values(out).includes(u.name)) { out[inst] = u.name; used.add(inst) }
          go(u.body, inner, { ...bind, [u.name]: inst })
          return
        }
      }
    } else if (u.k === 'quant' && u.q === 'none') forbidden.push({ name: u.name, entity: u.entity, body: u.body, text: say(p, u) })
    else if (u.k === 'and' || u.k === 'or') for (const m of u.of) go(m, c, bind)
    else if (u.k === 'imp') { if (holds(u.a, c, bind)) { go(u.a, c, bind); go(u.b, c, bind) } }
    else if (u.k === 'ite') { if (holds(u.c, c, bind)) { go(u.c, c, bind); go(u.a, c, bind) } else go(u.b, c, bind) }
  }
  try { go(e, ctx, {}) } catch { /* naming is a nicety */ }
  return { names: out, forbidden }
}

/** Conditions an `if` / `if…then` at the top of `e` rests on: an example where they hold is more telling than one where the rule is met by its premise failing. */
function premises(e: Expr): Expr[] {
  if (e.k === 'imp') return [e.a]
  if (e.k === 'ite') return [e.c]
  return e.k === 'and' ? e.of.flatMap(premises) : []
}

export type Feasibility =
  | { status: 'sat'; instances: number; example: { label: string; value: string }[]; diagram: DomainLayout; /** the values chosen for the value parameters the condition uses */ args: { name: string; value: string }[]; block: string }
  | { status: 'never'; why: string; core: { text: string; law?: Id<'assumption'> }[] }
  | { status: 'unknown'; reason: string }

/** Can the condition hold in some state, given the domain laws? The smallest universe (1–3 instances per many-entity) that has a state is used, and the state is listed (only the variables the condition mentions). `never` is a proof within 3 instances, with the smallest conflict found. */
export async function checkCondition(p: Project, e: Expr, ctx: SmtPart['ctx'] = { p }, stopped: () => boolean = () => false, min = 1, avoid: string[] = []): Promise<Feasibility> {
  const part = { expr: e, ctx }
  const pre = premises(e)
  const strong = pre.length ? { expr: and(e, ...pre), ctx } : null
  const blockOn = new Set<string>(varsOf(e, p))
  for (let n = min; n <= Math.max(3, min); n++) {
    let r = strong ? await satisfiable(p, [strong], { instances: n, avoid, blockOn }) : null
    if (!r || r.status !== 'sat') { if (stopped()) return { status: 'unknown', reason: 'stopped' }; r = await satisfiable(p, [part], { instances: n, avoid, blockOn }) }
    if (stopped()) return { status: 'unknown', reason: 'stopped' }
    if (r.status === 'unknown') return { status: 'unknown', reason: r.reason }
    if (r.status === 'sat') {
      const used = new Set<string>(varsOf(e, p))
      const example = r.witness.filter((x) => x.id && used.has(x.id) && !x.label.includes('\u2032') && x.value !== '').map((x) => ({ label: x.label, value: x.value }))
      const { names, forbidden } = bindNames(p, e, ctx, r.witness, n)
      const args = Object.entries(r.params).map(([name, value]) => { const t = ctx.params?.[name]; return { name, value: value + (t?.t === 'num' && t.unit ? ` ${t.unit}` : '') } })
      return { status: 'sat', instances: n, example, diagram: await instanceLayout(p, r.witness, used, names, forbidden), args, block: r.block }
    }
  }
  if (stopped()) return { status: 'unknown', reason: 'stopped' }
  if (avoid.length) return { status: 'unknown', reason: 'no other example' }
  const L = computeLabels(p), core = await conflict(p, [part], { instances: 3 })
  const why = because(p, L, core)
  return { status: 'never', why: why || 'it contradicts itself or the domain rules', core: core.map((c) => ({ text: say(p, c.expr), law: c.law })) }
}

/** The combinations of instance names, one per entity. */
const pairs = (names: string[][]): string[][] => names.reduce<string[][]>((acc, ns) => acc.flatMap((x) => ns.map((y) => [...x, y])), [[]])

export type OpFeasibility =
  | { status: 'sat'; instances: number; before: DomainLayout; after: DomainLayout; changes: string[]; /** the values chosen for the value parameters (those the conditions use) */ args: { name: string; value: string }[]; block: string }
  | { status: 'never'; why: string; core: { text: string; law?: Id<'assumption'>; from?: string }[] }
  | { status: 'unknown'; reason: string }

/** Can the operation be carried out: some state satisfies its precondition and the laws, the postcondition holds after it (other variables of its instances unchanged), and the laws hold again? The state before and after are drawn (what the operation mentions); `never` names the smallest conflict. */
export async function checkOperation(p: Project, o: ItemOf<'operation'>, stopped: () => boolean = () => false, min = 1, avoid: string[] = []): Promise<OpFeasibility> {
  const parts: (SmtPart & { from?: string })[] = [...(o.pre ? [{ expr: o.pre, ctx: preCtx(p, o), from: 'pre' }] : []), ...o.post.map((expr) => ({ expr, ctx: opCtx(p, o), from: 'post' }))]
  // the old value of every assigned variable is part of the problem (else the solver may leave it out and the 'before' view cannot show it)
  const mention = o.post.flatMap((row) => {
    const a = assignment(row), v = a && p.items[a.l.id]
    if (!a || !v || v.kind !== 'variable') return []
    const old = { ...a.l, next: undefined } as Expr
    const vals = v.type === 'boolean' ? ['true', 'false'] : v.type === 'enum' ? v.states : []
    return vals.length ? [{ expr: or(...vals.map((x) => eq(old, val(x)))), ctx: opCtx(p, o), from: 'link' }] : []
  })
  parts.push(...mention)
  for (let n = min; n <= Math.max(3, min); n++) {
    const base = new Set<string>([...varsOf(o.pre, p), ...o.post.flatMap((x) => varsOf(x, p))])
    // prefer an example in which the shown instances are related where the model has a relationship between their entities
    const owners = new Set<string>([...base].map((id) => p.items[id]?.parent ?? ''))
    // the instances the operation's parameters name are the ones shown (a repeated entity without a parameter has none to show)
    const shown = (e: Id): string[] => (manyEntity(p, e) ? allParams(o).filter((x) => x.entity === e && !x.data && x.name).map((x) => x.name) : [''])
    const rels = itemsOfKind(p, 'relationship').flatMap((rel) => {
      const pv = predicateOf(p, rel.id)
      return pv && rel.ends.length >= 2 && rel.ends.every((e) => owners.has(e.entity) && shown(e.entity).length) ? [{ rel, pv }] : []
    })
    const ctx = opCtx(p, o)
    // preferred: related instances are shown as related (a has-part link between the first shown whole and part); else the solver decides which whole a shown part has
    const first = (r: { rel: ItemOf<'relationship'> }) => r.rel.ends.map((e) => shown(e.entity)[0])
    const preferred = rels.map((r) => ({ expr: is(r.pv.id, 'true', ...first(r)), ctx, from: 'link' }))
    const free = rels.filter((r) => r.rel.part).flatMap((r) => pairs(r.rel.ends.map((e) => shown(e.entity))).map((at) => ({ expr: or(is(r.pv.id, 'true', ...at), is(r.pv.id, 'false', ...at)), ctx, from: 'link' })))
    const opts = { instances: n, frame: o, avoid, blockOn: new Set([...base, ...rels.filter((r) => r.rel.part).map((r) => r.pv.id)]) }
    const links = rels.map((r) => ({ pv: r.pv }))
    // preferred: a variable the operation sets to a constant is shown changing (the old value differs)
    const changes = o.post.flatMap((row) => { const a = assignment(row); return a && a.r.k === 'const' ? [{ expr: { k: 'cmp', op: '≠', l: { ...a.l, next: undefined }, r: a.r } as Expr, ctx, from: 'link' }] : [] })
    let r = changes.length ? await satisfiable(p, [...parts, ...preferred, ...changes], opts) : { status: 'unsat' } as SmtResult
    if (r.status !== 'sat' && !stopped()) r = rels.length ? await satisfiable(p, [...parts, ...preferred], opts) : await satisfiable(p, parts, opts)
    if (rels.length && r.status !== 'sat' && !stopped()) r = await satisfiable(p, [...parts, ...free], opts)
    if (rels.length && r.status !== 'sat' && !stopped()) r = await satisfiable(p, parts, opts)
    if (stopped()) return { status: 'unknown', reason: 'stopped' }
    if (r.status === 'unknown') return { status: 'unknown', reason: r.reason }
    if (r.status === 'sat') {
      const used = new Set<string>([...base, ...links.map((l) => l.pv.id)])
      const key = (w: { id?: string; names?: string[] }) => `${w.id}|${(w.names ?? []).join(',')}`
      const newer = new Set(r.witness.filter((w) => w.label.includes('′')).map(key))
      const set = new Set<string>(o.post.flatMap((row) => { const a = assignment(row); return a ? [a.l.id] : varsOf(row, p) }))
      const old = new Set(r.witness.filter((w) => !w.label.includes('′')).map(key))
      // the solver omits unconstrained lanes; a variable the operation does not set is the same before as after
      const before = [...r.witness.filter((w) => !w.label.includes('′')), ...r.witness.filter((w) => w.label.includes('′') && !set.has(w.id ?? '') && !old.has(key(w))).map((w) => ({ ...w, label: w.label.replace('′', '') }))]
      // a variable the operation sets is always shown before it; "?" when the solver left its old value open (it does not matter)
      for (const w of r.witness) if (w.label.includes('\u2032') && set.has(w.id ?? '') && !old.has(key(w))) before.push({ ...w, label: w.label.replace('\u2032', ''), value: '?' })
      const after = r.witness.filter((w) => w.label.includes('′') || !newer.has(key(w))).map((w) => ({ ...w, label: w.label.replace('′', '') }))
      const seen = new Map<string, number>(), named: Record<string, string> = {}, inst = new Map<string, string>()
      for (const x of allParams(o)) if (x.entity && !x.data && x.name) { const k = seen.get(x.entity) ?? 0; seen.set(x.entity, k + 1); const i = manyEntity(p, x.entity) ? instanceName(p, x.entity, k % n) : ''; named[`${x.entity}:${i}`] ??= x.name; if (i) inst.set(x.name, i) }
      // a new instance does not exist before the operation, a deleted one not after: neither is drawn there
      const created = o.params.filter((x) => x.new && inst.has(x.name)).map((x) => x.name)
      const deleted = o.post.flatMap((row) => { const ex = existence(row); return ex && !ex.exists && inst.has(ex.name) ? [ex.name] : [] })
      const without = (ws: typeof before, names: string[]) => { const gone = new Set(names.map((x) => inst.get(x)!)); return ws.filter((w) => !(w.names ?? []).some((x) => gone.has(x))) }
      // every instance parameter is drawn: before unless the operation creates it, after unless it deletes it
      const ents = allParams(o).filter((x) => x.name && !x.data && p.items[x.entity]?.kind === 'entity')
      const box = (skip: string[]) => ents.filter((x) => !skip.includes(x.name)).map((x) => ({ entity: x.entity as Id, name: inst.get(x.name) ?? '' }))
      const [b, a] = await Promise.all([instanceLayout(p, without(before, created), used, named, [], box(created)), instanceLayout(p, without(after, deleted), used, named, [], box(deleted))])
      markDiff(b, a)
      const args = allParams(o).flatMap((x) => (x.data && x.name && x.name in r.params ? [{ name: x.name, value: r.params[x.name] + (x.data.type === 'range' && x.data.unit.trim() ? ` ${x.data.unit.trim()}` : '') }] : []))
      return { status: 'sat', instances: n, before: b, after: a, args, changes: [...created.map((x) => `${x} is created`), ...deleted.map((x) => `${x} is deleted`), ...diffLayouts(b, a)], block: r.block }
    }
  }
  if (stopped()) return { status: 'unknown', reason: 'stopped' }
  if (avoid.length) return { status: 'unknown', reason: 'no other example' }
  const L = computeLabels(p), core = await conflict(p, parts, { instances: 3, frame: o })
  return { status: 'never', why: because(p, L, core) || 'it contradicts itself or the domain rules', core: core.map((c) => ({ text: say(p, c.expr), law: c.law, from: c.from })) }
}

