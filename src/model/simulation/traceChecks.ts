import { applying } from '../trace/applying'
import type { Project } from '../project/item'
import { UNKNOWN, type Trace } from '../trace/types'
import type { Id, ItemOf } from '../base/ids'
import { idOf, Lane } from '../trace/lane'
import { stepProperties, type StepWhy } from '../domain/stepProperties'
import { asBool, bareEnv, evalExpr } from '../lang/eval'
import { replay, type Replay } from './replay'
import { allTimed, stepTimes } from './schedule'
import { applyPost } from '../operation/postcondition'
import { isOccurrence, type Op, operationOf, operationOfCa } from '../operation/operations'
import { itemsOfKind } from '../project/tree'
import type { Expr } from '../expr/ast'
import { walk } from '../expr/walk'
import { parseTime } from '../expr/time'
import { eq, param, val } from '../expr/build'
import { check } from '../lang/typing'
import { allParams } from '../operation/operations'
import { paramCtx } from '../stpa/actionParams'
import { computedOf, rulesOf } from '../domain/variable'
import { existenceProblems } from '../operation/precondition'


/** Event arguments that name no parameter of the control action or its operation (a typo is otherwise silently ignored), or whose value does not fit the control action's parameter. */
export function argIssues(p: Project, t: Trace): { step: number; on: Id; name: string; msg: string }[] {
  const out: ReturnType<typeof argIssues> = []
  t.steps.forEach((s, step) => s.events.forEach((e) => {
    const ca = p.items[e.on]?.kind === 'ca' ? p.items[e.on] as ItemOf<'ca'> : null
    const o = operationOf(p, e.on)
    const own = new Map((ca?.params ?? []).map((x) => [x.name, x])), opNames = new Set(o ? allParams(o).map((x) => x.name) : [])
    for (const [name, value] of Object.entries(e.args ?? {})) {
      if (!own.has(name) && !opNames.has(name)) { out.push({ step, on: e.on, name, msg: `${name} is not a parameter of ${p.items[e.on]?.title || 'the event'}` }); continue }
      if (!ca || !own.has(name) || value === '') continue
      const bad = check(paramCtx(p, ca), eq(param(name), val(value))).find((d) => d.msg !== 'incomplete')
      if (bad) out.push({ step, on: e.on, name, msg: `${name} = ${value}: ${bad.msg}` })
    }
  }))
  return out
}

/** Where a trace disagrees with an operation that occurred: its precondition is false in the old state, or the postcondition: a constraint row that is false, or a value set at the same step for a variable of the operation's instances that no row assigns (it should stay unchanged). */
export function postIssues(p: Project, t: Trace, r: Replay = replay(p, t)): { step: number; op: Id; msg: string; pre?: boolean }[] {
  const out: ReturnType<typeof postIssues> = []
  const opName = (op: Op) => op.title || 'operation'
  const varName = (lane: Lane) => p.items[idOf(lane)]?.title || 'a variable'
  t.steps.forEach((s, step) => {
    const { applied, preFailed } = r.step(step).log
    const add = (op: Op | undefined, msg: string, pre?: boolean) => out.push({ step, op: op?.id ?? (''), msg, ...(pre ? { pre } : {}) })
    for (const { op } of preFailed) add(op, `${opName(op)}: precondition does not hold, it cannot happen in this state`, true)
    // the occurrences whose rows apply, and what those rows assign or allow
    const acting = applied.filter((a) => (a.phase === 'post' ? a.op.post : a.op.interrupt).length)
    const choices = new Map(acting.flatMap((a) => [...a.choices]))
    for (const a of acting) for (const k of a.failed) add(a.op, `${opName(a.op)}: ${a.phase === 'post' ? 'postcondition' : 'interrupt'} row ${k + 1} does not hold`)
    for (const [lane, v] of s.values) {
      if (v === UNKNOWN) continue
      const owner = acting.find((x) => x.choices.has(lane))?.op
      const allowed = choices.get(lane)
      if (allowed && allowed.every((x) => x !== '') && !allowed.includes(v)) add(owner, `${varName(lane)} is ${v}, but ${owner ? opName(owner) : 'the operation'} allows only ${allowed.join(', ')}`)
      const by = acting.find((x) => x.assigned.has(lane) && !x.choices.has(lane)), want = by?.assigned.get(lane)
      if (by && want && want !== v) add(by.op, `${varName(lane)} is ${v}, but ${opName(by.op)} sets it to ${want}`)
    }
  })
  return out
}

/** Values a trace sets that contradict the rules of a refined variable or the definition of a computed one: the step, the lane, the value set and the computed value. */
export const ruleConflicts = (p: Project, t: Trace, r: Replay = replay(p, t)): { step: number; lane: Lane; value: string; expected: string }[] => r.steps().flatMap((s) => s.ruleConflicts().map((c) => ({ step: s.i, ...c })))

/** Steps where a symbolic lane repeats an earlier value of a `unique` type (the other symbolic flags are step properties, `propertyIssues`). */
export function symbolViolations(p: Project, t: Trace, r: Replay = replay(p, t)): { step: number; id: Id; property: 'unique'; value: string; previous: string }[] {
  const out: ReturnType<typeof symbolViolations> = []
  for (const lane of t.lanes) {
    if (lane.kind !== 'var') continue
    const id = lane.id, v = p.items[id]
    if (v?.kind !== 'variable' || v.type !== 'symbolic' || !v.unique) continue
    const seen: string[] = []
    t.steps.forEach((_, i) => {
      const x = r.step(i).carried.get(lane)
      const prev = seen[seen.length - 1]
      if (x === undefined || x === UNKNOWN || x === prev) return
      if (prev !== undefined && seen.includes(x)) out.push({ step: i, id, property: 'unique', value: x, previous: prev })
      seen.push(x)
    })
  }
  return out
}

/** Steps where a trace breaks a step property (`stepProperties`: written properties, relationship lifetimes, monotonic / sequential symbolic types), for each instance of its parameters; `lane`, `value`, `previous` for those about one variable. Unknown is not reported, so a property with `prev` is not checked at the first step. */
export function propertyIssues(p: Project, t: Trace, r: Replay = replay(p, t)): { step: number; source: Id; why: StepWhy; end?: number; bind: Record<string, string>; lane?: Lane; value?: string; previous?: string }[] {
  const props = stepProperties(p)
  const out: ReturnType<typeof propertyIssues> = []
  if (!props.length) return out
  for (let i = 0; i < t.steps.length; i++) {
    const st = r.step(i), env = st.env
    for (const q of props) {
      const ctx = { p, bindings: Object.fromEntries(q.params.map((x) => [x.name, x.entity])) }
      const binds = q.params.reduce<Record<string, string>[]>((bs, x) => bs.flatMap((b) => env.instances(x.entity).map((j) => ({ ...b, [x.name]: j }))), [{}])
      for (const bind of binds) {
        if (asBool(evalExpr(ctx, q.expr, env, bind)) !== false) continue
        const lane = q.variable && q.at ? Lane.variable(q.variable, q.at.map((n) => (n ? bind[n] : ''))) : undefined
        out.push({ step: i, source: q.source, why: q.why, bind, ...(q.end !== undefined ? { end: q.end } : {}), ...(lane ? { lane, value: st.state.get(lane), previous: i ? r.step(i - 1).state.get(lane) : undefined } : {}) })
      }
    }
  }
  return out
}

/** Steps where a control action with a formal control algorithm is sent although the algorithm is false there (the controller's beliefs and internal state at that step say not to send it). Unknown is not reported. */
export function algorithmIssues(p: Project, t: Trace, r: Replay = replay(p, t)): { step: number; ca: Id<'ca'> }[] {
  const out: { step: number; ca: Id<'ca'> }[] = []
  t.steps.forEach((s, i) => {
    for (const e of s.events) {
      const ca = p.items[e.on]
      if (e.what === 'occurs' && ca?.kind === 'ca' && ca.algorithm && r.step(i).holds(ca.algorithm) === false) out.push({ step: i, ca: ca.id })
    }
  })
  return out
}

/** Domain laws (assumptions of role `law`) that a trace state breaks: the first step and law that fail. A law that is unknown in a state is not reported. */
export function lawIssues(p: Project, t: Trace, r: Replay = replay(p, t)): { step: number; law: Id<'assumption'> }[] {
  const laws = itemsOfKind(p, 'assumption').filter((a) => a.role === 'law' && a.when)
  const out: { step: number; law: Id<'assumption'> }[] = []
  if (!laws.length) return out
  for (let i = 0; i < t.steps.length; i++) {
    const step = r.step(i)
    for (const a of laws) if (step.holds(a.when) === false) out.push({ step: i, law: a.id })
  }
  return out
}

/** Entities that a `none`/`all` in the conditions a trace evaluates (the UCA's context, preconditions of operations that occur) ranges over, although the trace names no instance of them at any step: the quantifier is vacuous. */
export function emptyUniverses(p: Project, t: Trace, conds: (Expr | null)[], r: Replay = replay(p, t)): Id<'entity'>[] {
  const ents = new Set<Id<'entity'>>()
  for (const c of conds) if (c) walk(c, (x) => { if (x.k === 'quant' && x.q !== 'some' && p.items[x.entity]?.kind === 'entity') ents.add(x.entity) })
  if (!ents.size || !t.steps.length) return []
  return [...ents].filter((en) => !r.step(0).env.instances(en).length)
}

/** Commands at step `i` of control actions with explicit actuation whose operation does not occur (or is recorded as absent) at that step or later: what the trace should still say. */
export function unansweredCommands(p: Project, t: Trace, i: number): { ca: ItemOf<'ca'>; op: Id }[] {
  return t.steps[i].events.flatMap((e) => {
    const c = p.items[e.on]
    return c?.kind === 'ca' && c.actuation === 'explicit' && c.operation && e.what === 'occurs' && !t.steps.slice(i).some((x) => x.events.some((y) => y.on === c.operation)) ? [{ ca: c, op: c.operation }] : []
  })
}

/** Where a trace breaks the actuator's assumption "command, then effect": a command of a control action with explicit actuation that no occurrence of its operation answers (`none`: not by the end of the trace, or within the control action's `latency`), one that answers too late (`late`), or an occurrence nobody commanded (`uncommanded`, unless the operation is spontaneous). Effects are matched to commands in order; a command that is the last thing in the trace is not judged. */
export function actuationIssues(p: Project, t: Trace): { step: number; ca: Id | null; op: Id; kind: 'none' | 'late' | 'uncommanded' }[] {
  const out: ReturnType<typeof actuationIssues> = []
  const times = stepTimes(t), timed = allTimed(times)
  const cas = itemsOfKind(p, 'ca').filter((c) => c.actuation === 'explicit' && operationOfCa(p, c.id))
  for (const o of new Set(cas.map((c) => operationOfCa(p, c.id)!))) {
    const mine = cas.filter((c) => c.operation === o.id)
    const pend: { step: number; ca: Id; due: number | null }[] = []
    t.steps.forEach((s, i) => {
      for (const e of s.events) {
        const c = e.what === 'occurs' && mine.find((x) => x.id === e.on)
        if (c) { const l = timed ? parseTime(c.latency) : null; pend.push({ step: i, ca: c.id, due: l ? times[i]! + l : null }) }
      }
      for (const e of s.events) {
        if (e.on === o.id && e.what === 'absent') { pend.shift(); continue }
        if (!isOccurrence(p, e, o.id)) continue
        const c = pend.shift()
        if (!c) { if (!o.spontaneous) out.push({ step: i, ca: null, op: o.id, kind: 'uncommanded' }) }
        else if (c.due !== null && times[i]! > c.due) out.push({ step: c.step, ca: c.ca, op: o.id, kind: 'late' })
      }
    })
    const end = t.steps.length - 1
    for (const c of pend) if (c.due !== null ? times[end]! > c.due : c.step < end) out.push({ step: c.step, ca: c.ca, op: o.id, kind: 'none' })
  }
  // an operation that no explicit command causes occurs on its own only if it is spontaneous (a command with ideal actuation is the operation itself)
  if (itemsOfKind(p, 'ca').length) {
    const explicit = new Set(cas.map((c) => operationOfCa(p, c.id)!.id))
    t.steps.forEach((s, i) => s.events.forEach((e) => {
      const o = p.items[e.on]
      if (o?.kind === 'operation' && e.what === 'occurs' && !o.spontaneous && !explicit.has(o.id)) out.push({ step: i, ca: null, op: o.id, kind: 'uncommanded' })
    }))
  }
  return out.sort((a, b) => a.step - b.step)
}

/** `stopped` events that make no sense: on something that is no control action, on an instantaneous one (only a continuous action is applied for a while), or on one that is not being applied at that step. */
export function stopIssues(p: Project, t: Trace): { step: number; on: Id; kind: 'not-action' | 'instantaneous' | 'not-applied' }[] {
  const out: ReturnType<typeof stopIssues> = []
  const on = new Map<Id, boolean[]>()
  t.steps.forEach((s, i) => {
    for (const e of s.events) {
      if (e.what !== 'stopped') continue
      const c = p.items[e.on]
      if (c?.kind !== 'ca') { out.push({ step: i, on: e.on, kind: 'not-action' }); continue }
      if (c.duration === 'instantaneous') { out.push({ step: i, on: e.on, kind: 'instantaneous' }); continue }
      if (!on.has(e.on)) on.set(e.on, applying(t, e.on))
      if (!(i > 0 && on.get(e.on)![i - 1])) out.push({ step: i, on: e.on, kind: 'not-applied' })
    }
  })
  return out
}

/** Changes in a trace that no operation explains. The frame of a step: a lane changes only where an occurring operation defines it (a row, a choice, or a quantified row over it; an operation under way defines what its rows will), and an operation without rows is unspecified (it may change anything). A world variable (not computed) that the trace changes otherwise is reported. Only for projects with operations that have postconditions and traces in which an operation occurs; otherwise nothing is checked. */
export function unexplained(p: Project, t: Trace, r: Replay = replay(p, t)): { step: number; lane: Lane }[] {
  const out: { step: number; lane: Lane }[] = []
  if (!itemsOfKind(p, 'operation').some((o) => o.post.length)) return out
  if (!t.steps.some((s) => s.events.some((e) => e.what === 'occurs' && operationOf(p, e.on)))) return out
  t.steps.forEach((s, i) => {
    const st = r.step(i), { applied, running, mid } = st.log
    if (applied.some((a) => !(a.phase === 'post' ? a.op.post : a.op.interrupt).length) || running.some((x) => !x.op.post.length)) return
    const defined = new Set<Lane>(applied.flatMap((a) => [...a.assigned.keys(), ...a.choices.keys()]))
    for (const x of running) { const d = applyPost(p, x.e, st.env, (l) => mid.get(l)); for (const l of [...d.assigned.keys(), ...d.choices.keys()]) defined.add(l) }
    for (const [lane, v] of s.values) {
      const w = p.items[idOf(lane)]
      if (w?.kind !== 'variable' || w.layer !== 'domain' || computedOf(w) || rulesOf(w).length) continue
      if (v !== UNKNOWN && mid.get(lane) !== undefined && mid.get(lane) !== '' && mid.get(lane) !== v && !defined.has(lane)) out.push({ step: i, lane })
    }
  })
  return out
}

/** Instances used while they do not exist: an operation acts on one that is not there (`absent`) or creates one that already is (`exists`), the trace sets a value of one before it is created or after it is deleted (`value`), Only for created entities (a relationship never holds for an instance that does not exist, so a link cannot dangle). */
export function existenceIssues(p: Project, t: Trace, r: Replay = replay(p, t)): { step: number; why: 'absent' | 'exists' | 'value'; name: string; on?: Id; lane?: Lane }[] {
  const out: ReturnType<typeof existenceIssues> = []
  r.steps().forEach((s, k) => {
    const before = k > 0 ? r.state(k - 1) : r.start()
    const gone = (st: Map<Lane, string>, n: string) => !!n && st.get(Lane.exists(n)) === 'false'
    for (const e of s.data.events) {
      const op = e.what === 'occurs' ? operationOf(p, e.on) : null
      if (op) for (const x of existenceProblems(p, op, e.args, bareEnv((l) => before.get(l)))) out.push({ step: k, why: x.why, name: x.name, on: e.on })
    }
    for (const lane of s.data.values.keys()) if (lane.kind === 'var') for (const n of lane.at) if (gone(s.state, n)) out.push({ step: k, why: 'value', name: n, lane })
  })
  return out
}
