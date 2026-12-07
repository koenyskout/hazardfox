import type { Project } from '../project/item'
import type { Trace, TraceEvent } from '../trace/types'
import type { Id, ItemOf } from '../base/ids'
import { idOf, Lane, setAll, type State } from '../trace/lane'
import { clockAt, envOf, getter, schedule, settle, stateAt, traceState, universe, whenHolds } from './traceState'
import { applyPost, inFootprint } from '../operation/postcondition'
import { isOccurrence, operationOf, operationOfCa } from '../operation/operations'
import { preHolds, resolveArgs } from '../operation/precondition'
import { compareSymbols, symbolAfter } from '../types/symbolic'
import { itemsOfKind } from '../project/tree'
import type { Expr } from '../expr/ast'
import { walk } from '../expr/walk'
import { parseTime } from '../expr/time'
import { eq, param, val } from '../expr/build'
import { check } from '../lang/typing'
import { allParams } from '../operation/operations'
import { paramCtx } from '../stpa/actionParams'
import { computedOf, rulesOf } from '../domain/variable'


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
export function postIssues(p: Project, t: Trace): { step: number; op: Id; msg: string; pre?: boolean }[] {
  const out: ReturnType<typeof postIssues> = []
  const raw: State = new Map()
  const sch = schedule(p, t)
  t.steps.forEach((s, i) => {
    const assigned: State = new Map()
    const choices = new Map<Lane, string[]>()
    const ops: { o: NonNullable<ReturnType<typeof operationOf>>; args?: Record<string, string> }[] = []
    for (const e of s.events) {
      const o = e.what === 'occurs' ? operationOf(p, e.on) : null
      if (o && preHolds(p, e, envOf(p, getter(settle(p, raw), undefined, t.instances))) === false) out.push({ step: i, op: o.id, msg: `${o.title || 'operation'}: precondition does not hold, it cannot happen in this state`, pre: true })
    }
    for (const { e, phase } of sch[i]) {
      const o = operationOf(p, e.on)
      if (!o || !(phase === 'post' ? o.post : o.interrupt).length) continue
      const st = settle(p, raw)
      const r = applyPost(p, e, envOf(p, getter(st, undefined, t.instances)), (l) => st.get(l), phase)
      setAll(assigned, r.assigned); setAll(raw, r.assigned)
      ops.push({ o, args: resolveArgs(p, o, e.args, envOf(p, getter(st, undefined, t.instances))) })
      for (const k of r.failed) out.push({ step: i, op: o.id, msg: `${o.title || 'operation'}: ${phase === 'post' ? 'postcondition' : 'interrupt'} row ${k + 1} does not hold` })
      for (const [l, c] of r.choices) choices.set(l, c)
    }
    for (const [lane, v] of s.values) {
      const ch = choices.get(lane)
      if (ch && ch.every((x) => x !== '') && !ch.includes(v)) out.push({ step: i, op: ops[0]?.o.id ?? ('' as Id), msg: `${p.items[idOf(lane)]?.title || 'a variable'} is ${v}, but ${ops.find((x) => inFootprint(p, x.o, x.args, lane))?.o.title || 'the operation'} allows only ${ch.join(', ')}` })
      const o = ops.find((x) => !assigned.has(lane) && inFootprint(p, x.o, x.args, lane))
      if (o && raw.get(lane) !== undefined && raw.get(lane) !== v) out.push({ step: i, op: o.o.id, msg: `${p.items[idOf(lane)]?.title || 'a variable'} changes although ${o.o.title || 'the operation'} does not assign it` })
    }
    setAll(raw, s.values)
  })
  return out
}

/** Values set at step i that contradict the rules of a refined variable: [id, set value, computed value]. */
export function ruleConflicts(p: Project, t: Trace, i: number): [Lane, string, string][] {
  const st = traceState(p, t, i)
  return [...(t.steps[i]?.values ?? new Map<Lane, string>())].flatMap(([l, x]) => (st.get(l) !== undefined && st.get(l) !== x ? [[l, x, st.get(l)!] as [Lane, string, string]] : []))
}

/** Steps where a symbolic lane breaks its type's properties: a repeated value (unique), a decrease (monotonic) or a jump (sequential). */
export function symbolViolations(p: Project, t: Trace): { step: number; id: Id; property: 'unique' | 'monotonic' | 'sequential'; value: string; previous: string }[] {
  const out: ReturnType<typeof symbolViolations> = []
  for (const lane of t.lanes) {
    if (lane.kind !== 'var' || lane.at.length) continue
    const id = lane.id as Id, v = p.items[id]
    if (v?.kind !== 'variable' || v.type !== 'symbolic' || !(v.unique || v.monotonic || v.sequential)) continue
    const seen: string[] = []
    t.steps.forEach((_, i) => {
      const x = stateAt(t, i).get(lane)
      const prev = seen[seen.length - 1]
      if (x === undefined || x === prev) return
      if (prev !== undefined) {
        if (v.unique && seen.includes(x)) out.push({ step: i, id, property: 'unique', value: x, previous: prev })
        if (v.monotonic && compareSymbols(x, prev) < 0) out.push({ step: i, id, property: 'monotonic', value: x, previous: prev })
        if (v.sequential && x !== symbolAfter(prev)) out.push({ step: i, id, property: 'sequential', value: x, previous: prev })
      }
      seen.push(x)
    })
  }
  return out
}

/** Domain laws (invariant assumptions) that a trace state breaks: the first step and law that fail. A law that is unknown in a state is not reported. */
export function lawIssues(p: Project, t: Trace): { step: number; law: Id<'assumption'> }[] {
  const laws = itemsOfKind(p, 'assumption').filter((a) => a.role === 'invariant' && a.when)
  const out: { step: number; law: Id<'assumption'> }[] = []
  if (!laws.length) return out
  for (let i = 0; i < t.steps.length; i++) {
    const g = getter(traceState(p, t, i), clockAt(p, t, i))
    for (const a of laws) if (whenHolds(p, a.when, g) === false) out.push({ step: i, law: a.id })
  }
  return out
}

/** Changes in a trace that no operation explains: a world variable (not computed) takes a new value at a step where no occurring operation's postcondition covers its instance. Only for projects with operations that have postconditions and traces in which an operation occurs; otherwise nothing is checked. */
/** Entities that a `none`/`all` in the conditions a trace evaluates (the UCA's context, preconditions of operations that occur) ranges over, although the trace names no instance of them at any step: the quantifier is vacuous. */
export function emptyUniverses(p: Project, t: Trace, conds: (Expr | null)[]): Id<'entity'>[] {
  const ents = new Set<Id<'entity'>>()
  for (const c of conds) if (c) walk(c, (x) => { if (x.k === 'quant' && x.q !== 'some' && p.items[x.entity]?.kind === 'entity') ents.add(x.entity) })
  if (!ents.size || !t.steps.length) return []
  const gets = t.steps.map((_, i) => getter(traceState(p, t, i), undefined, t.instances))
  return [...ents].filter((en) => gets.every((g) => !universe(p, g, en).length))
}

/** Where a trace breaks the actuator's assumption "command, then effect": a command of a control action with explicit actuation that no occurrence of its operation answers (`none`: not by the end of the trace, or within the control action's `latency`), one that answers too late (`late`), or an occurrence nobody commanded (`uncommanded`, unless the operation is spontaneous). Effects are matched to commands in order; a command that is the last thing in the trace is not judged. */
export function actuationIssues(p: Project, t: Trace): { step: number; ca: Id | null; op: Id; kind: 'none' | 'late' | 'uncommanded' }[] {
  const out: ReturnType<typeof actuationIssues> = []
  const times = t.steps.map((s) => parseTime(s.t))
  const timed = times.length > 0 && times.every((x) => x !== null)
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
  return out.sort((a, b) => a.step - b.step)
}

export function unexplained(p: Project, t: Trace): { step: number; lane: Lane }[] {
  const out: { step: number; lane: Lane }[] = []
  if (!itemsOfKind(p, 'operation').some((o) => o.post.length)) return out
  if (!t.steps.some((s) => s.events.some((e) => e.what === 'occurs' && operationOf(p, e.on)))) return out
  const raw: State = new Map()
  const sch = schedule(p, t)
  const active: { e: TraceEvent; o: NonNullable<ReturnType<typeof operationOf>>; args: Record<string, string> }[] = []
  t.steps.forEach((s, i) => {
    const ops: { o: NonNullable<ReturnType<typeof operationOf>>; args: Record<string, string> }[] = []
    const done = new Set<Lane>()
    for (const { e, phase } of sch[i]) {
      const o = operationOf(p, e.on)
      if (!o) continue
      const st = settle(p, raw), env = envOf(p, getter(st, undefined, t.instances))
      const asg = applyPost(p, e, env, (l) => st.get(l), phase).assigned
      setAll(raw, asg); asg.forEach((_, l) => done.add(l))
      ops.push({ o, args: resolveArgs(p, o, e.args, env) })
      const k = active.findIndex((x) => x.e === e)
      if (k >= 0) active.splice(k, 1)
    }
    for (const e of s.events) {
      const o = e.what === 'occurs' ? operationOf(p, e.on) : null
      if (o?.duration && !sch[i].some((y) => y.e === e)) active.push({ e, o, args: resolveArgs(p, o, e.args, envOf(p, getter(settle(p, raw), undefined, t.instances))) })
    }
    ops.push(...active.filter((x) => !ops.some((y) => y.o === x.o)))
    for (const [lane, v] of s.values) {
      const w = p.items[idOf(lane)]
      if (w?.kind !== 'variable' || w.layer !== 'domain' || computedOf(w) || rulesOf(w).length) continue
      if (raw.get(lane) !== undefined && raw.get(lane) !== v && !done.has(lane) && !ops.some((x) => x.o.post.length && inFootprint(p, x.o, x.args, lane))) out.push({ step: i, lane })
    }
    setAll(raw, s.values)
  })
  return out
}

