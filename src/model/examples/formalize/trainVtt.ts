import { Lane } from '../../trace/lane'
import { ownerEnds } from '../../lang/typing'
import { type Builder, projectBuilder } from '../builder/build'
import { itemsOfKind } from '../../project/tree'
import { varsOf } from '../../lang/literals'
import type { Id, Item, ItemOf } from '../../base/ids'
import type { Project } from '../../project/item'
import type { Variable } from '../../domain/variable'
import { and, eq, every, inWords, is, isNot, ite, none, oneOf, or, primed, some, val } from '../../expr/build'
import { mapChildren } from '../../expr/walk'
import { check } from '../../lang/typing'
import type { Expr } from '../../expr/ast'



/**
 * Formalizes the published examples `pub-train-door` and `pub-vtt-am` as far as the model allows: domain model (entities with
 * several instances, relationship predicates, typed world variables, one refined variable each), conditions on every leaf
 * hazard and UCA, signals and beliefs for the world variables a UCA context uses. Pure, idempotent, adds only what is missing.
 * See docs/formalize-train-vtt.md for what was formal before, what was added and what could not be expressed.
 */
export function formalizeTrainVtt(id: 'pub-train-door' | 'pub-vtt-am', p: Project): Project {
  return id === 'pub-train-door' ? train(p) : vtt(p)
}

const named = <T extends Item>(xs: T[], title: string) => xs.find((x) => x.title.trim() === title)
const all_ = (cs: Expr[]): Expr => (cs.length > 1 ? and(...cs) : cs[0])
const isEmpty = (e: Expr | null) => !e
const world = (b: Builder, ids: Id[]) => ids.filter((v) => b.project.items[v]?.kind === 'variable')

/** Gives the first condition on a variable of `many` entity `e` the name, later ones refer to it (`same`): all describe one instance. */
function oneInstance(e: Expr | null, vars: Id[], name: string, entity: Id<'entity'>): Expr | null {
  if (!e) return e
  let hit = false
  const go = (x: Expr): Expr => { const m = mapChildren(x, go); if (m.k === 'var' && vars.includes(m.id) && !m.at?.some(Boolean)) { hit = true; return { ...m, at: [name] } } return m }
  const out = go(e)
  return hit ? some(name, entity, out) : e
}

function signalFor(b: Builder, fbTitle: string, worlds: Id[]) {
  const fb = named(itemsOfKind(b.project, 'feedback'), fbTitle)
  if (!fb) return
  for (const w of worlds) b.signal(fb.id, w)
}

/* ------------------------------------------------------------------ train door */

function train(p0: Project): Project {
  const b = projectBuilder({}, { from: p0, reuse: true })
  const vars = itemsOfKind(b.project, 'variable')
  const v = (t: string, layer: Variable['layer'] = 'domain') => vars.find((x) => x.title === t && x.layer === layer)!.id
  const trainE = named(itemsOfKind(b.project, 'entity'), 'Train')!.id
  const doorE = named(itemsOfKind(b.project, 'entity'), 'Door')!.id
  const motion = v('Train motion'), pos = v('Train position'), em = v('Emergency'), doorPos = v('Door position'), way = v('Door state')

  // A train has several doors: conditions on door variables say which door.
  if (!(b.project.items[doorE] as ItemOf<'entity'>).many) b.set(doorE, { many: true })
  const doorVars = [doorPos, way]
  const d1 = 'do1'

  // Named condition: is it unsafe to open the doors (hazard H2 is "moving OR not aligned")? Only an abbreviation, nobody senses or believes it as such.
  const unsafeOpen: Expr = { k: 'call', def: b.definition('unsafe for opening', { description: 'Opening the doors is unsafe while the train is moving or not aligned with a platform.', params: [], body: or(is(motion, 'moving'), is(pos, 'not aligned with platform')) }), args: [] }

  // The existing UCA conditions on door variables are about the door the controller drives: one named instance.
  for (const u of itemsOfKind(b.project, 'uca')) {
    const w = oneInstance(u.when, doorVars, d1, (b.project.items[doorVars[0]] as Variable).parent as Id<'entity'>)
    if (w !== u.when) b.set(u.id, { when: w })
  }

  // Operations. Preconditions are only what makes an operation possible, never what makes it safe (that is what the UCAs say). (`pre` is checked on the old state; `x' = e` rows are the postcondition).
  const dp = [{ name: 'door', entity: doorE }], tp = [{ name: 'train', entity: trainE }]
  const opOpen = b.operation('Open', { params: dp, post: [eq(primed(doorPos, 'door'), val('fully open'))] })
  const opClose = b.operation('Close', { params: dp, post: [eq(primed(doorPos, 'door'), ite(is(way, 'person in doorway', 'door'), val('partially open'), val('fully closed')))] })
  b.operation('Person steps into doorway', { params: dp, pre: isNot(doorPos, 'fully closed', 'door'), post: [eq(primed(way, 'door'), val('person in doorway'))], spontaneous: true })
  b.operation('Person leaves doorway', { params: dp, post: [eq(primed(way, 'door'), val('person not in doorway'))], spontaneous: true })
  b.operation('Train departs', { params: tp, pre: is(motion, 'stopped'), post: [eq(primed(motion), val('moving'))], spontaneous: true })
  b.operation('Train stops', { params: tp, pre: is(motion, 'moving'), post: [eq(primed(motion), val('stopped')), oneOf(primed(pos), 'aligned with platform', 'not aligned with platform')], spontaneous: true })
  // One row for every door of the train: no parameter, the doors the trace names are all released.
  b.operation('Release all doors', { post: [every('d', doorE, eq(primed(doorPos, 'd'), val('fully open')))], spontaneous: true })
  b.set(opClose, { duration: '3 s', interrupt: [eq(primed(doorPos, 'door'), val('partially open'))] })
  for (const [t, o] of [['Open door', opOpen], ['Close door', opClose]] as const) {
    const ca = named(itemsOfKind(b.project, 'ca'), t)
    if (ca && !ca.operation) b.set(ca.id, { operation: o, actuation: 'explicit', latency: '500 ms' })
  }
  // The hand-written traces send the command; the actuator answers with the effect on the next step (except in actuator-failure scenarios).
  for (const s of itemsOfKind(b.project, 'scenario')) {
    const t = s.trace
    if (!t) continue
    const failed = s.scenarioType === 'ca' && s.cause === 'actuator'
    // the traces were written for one door: their door lanes are about door do1
    const named1 = (l: Lane): Lane => { if (l.kind !== 'var') return l; const w = b.project.items[l.id]; return w?.kind === 'variable' && ownerEnds(b.project, w)[0]?.many && !l.at[0] ? Lane.variable(l.id, [d1]) : l }
    const steps = t.steps.map((x) => ({ ...x, values: new Map([...x.values].map(([l, v]) => [named1(l), v])), events: [...x.events] }))
    steps.forEach((x, i) => x.events.forEach((e) => {
      const c = b.project.items[e.on]
      if (c?.kind === 'ca' && c.actuation === 'explicit' && c.operation && e.what === 'occurs' && i + 1 < steps.length && !steps[i + 1].events.some((y) => y.on === c.operation)) steps[i + 1].events.push({ on: c.operation, args: { door: d1 }, what: failed ? 'absent' : 'occurs' })
    }))
    const step = named(itemsOfKind(b.project, 'operation'), 'Person steps into doorway')
    if (step && steps.some((x) => x.events.some((e) => e.on === opClose || (b.project.items[e.on] as ItemOf<'ca'>).operation === opClose)) && steps[1] && !steps[1].events.some((y) => y.on === step.id)) steps[1].events.push({ on: step.id, args: { door: d1 }, what: 'occurs' })
    // every trace is about door do1: one that names no door yet gets its doorway lane (left blank)
    const lanes = t.lanes.map(named1), doorLane = Lane.variable(way, [d1])
    b.set(s.id, { trace: { ...t, lanes: lanes.some((l) => l.kind === 'var' && l.at.includes(d1)) ? lanes : [...lanes, doorLane], steps } })
  }

  const [h1, h2, h3] = ['Doors close on a person in the doorway', 'Doors open when the train is moving or not aligned with a platform', 'Passengers or personnel are unable to exit the train during an emergency']
    .map((t) => named(itemsOfKind(b.project, 'hazard'), t)!)
  const hz: [typeof h1, Expr][] = [
    [h1, some(d1, doorE, and(is(way, 'person in doorway', d1), isNot(doorPos, 'fully open', d1)))],
    [h2, some(d1, doorE, and(unsafeOpen, isNot(doorPos, 'fully closed', d1)))],
    [h3, none('do1', doorE, and(is(em, 'evacuation required'), is(doorPos, 'fully open', 'do1')))],
  ]
  for (const [h, when] of hz) if (isEmpty(h.when)) b.set(h.id, { when, ...(h.variables.length ? {} : { variables: world(b, [...new Set(varsOf(when, b.project))]) }) })
  return b.project
}

/* ------------------------------------------------------------------ VTT autonomous machine */

function vtt(p0: Project): Project {
  const b = projectBuilder({}, { from: p0, reuse: true })
  const am = b.entity('Autonomous machine'), person = b.entity('Person', { many: true }), thing = b.entity('Vehicle or object', { many: true }), env = b.entity('Environment')
  const motion = b.enumeration(am, 'AM motion', ['stationary', 'moving'], { definition: 'Whether the AM is driving.' })
  const loc = b.enumeration(am, 'AM location', ['inside operating area', 'outside operating area'], { definition: 'Whether the AM is within the area where it is intended to operate.' })
  const prog = b.enumeration(am, 'Route progress', ['at a route point', 'on the path to a route point'], { definition: 'Whether the AM is standing at a route point or already driving along the path between two.' })
  const cnd = b.enumeration(env, 'Environmental condition', ['normal', 'extraordinary'], { definition: 'Extraordinary environmental conditions are those where the AM must change its driving parameters (the source lists no values).' })
  const near = b.predicate(b.relationship('near', person, am, '*', '1')), inWay = b.predicate(b.relationship('in the way of', thing, am, '*', '1'))

  // Named conditions: used by the operational context below and by two hazards.
  const call = (def: Id): Expr => ({ k: 'call', def, args: [] })
  const personNear = call(b.definition('person nearby', { description: 'Some person is near the machine.', params: [], body: some('pe1', person, is(near, 'true', 'pe1')) }))
  const thingInWay = call(b.definition('object in the way', { description: 'Some vehicle or other object is in the way of the machine.', params: [], body: some('ve1', thing, is(inWay, 'true', 've1')) }))

  // Named condition: the operational context the drive command has to be adjusted to (people near, objects in the way, extraordinary environment).
  const ctx = call(b.definition('adjusted driving required', { description: 'The drive command must be adjusted: people nearby, vehicles or objects in the way or extraordinary environmental conditions.', params: [], body: or(personNear, thingInWay, is(cnd, 'extraordinary')) }))

  // Elements know their entities; the movement control action changes the AM's world state.
  const node = (t: string) => named(itemsOfKind(b.project, 'node'), t)
  for (const [t, es] of [['AM movement in the operating area', [am]], ['Other traffic and items (people, manual vehicles, traffic lights)', [person, thing]], ['Environmental conditions', [env]]] as [string, Id[]][]) {
    const n = node(t)
    if (n && !n.entities.length) b.set(n.id, { entities: es })
  }
  const move = named(itemsOfKind(b.project, 'ca'), 'Movement')
  if (move && !move.affects.length) b.set(move.id, { affects: [motion, loc, prog] })

  // Signals reaching the traffic and mission control system (and its beliefs about them).
  signalFor(b, 'Status / diagnostic data', [motion])
  signalFor(b, 'Machine location', [loc, prog])
  signalFor(b, 'Locations of tagged entities within range', [near, inWay])
  signalFor(b, 'Environmental conditions', [cnd])

  // Operations: the drive command makes the AM drive along a path; people, objects and the weather are the environment's doing.
  const opDrive = b.operation('Start driving', { pre: is(motion, 'stationary'), post: [eq(primed(motion), val('moving')), eq(primed(prog), val('on the path to a route point'))] })
  b.operation('Arrive at route point', { pre: is(prog, 'on the path to a route point'), post: [eq(primed(motion), val('stationary')), eq(primed(prog), val('at a route point'))] })
  b.operation('Leave the operating area', { pre: is(loc, 'inside operating area'), post: [eq(primed(loc), val('outside operating area'))], spontaneous: true })
  b.operation('Return to the operating area', { pre: is(loc, 'outside operating area'), post: [eq(primed(loc), val('inside operating area'))], spontaneous: true })
  const pp = [{ name: 'person', entity: person }], tp = [{ name: 'thing', entity: thing }]
  b.operation('Person comes near', { params: pp, pre: is(near, 'false', 'person'), post: [eq(primed(near, 'person'), val('true'))], spontaneous: true })
  b.operation('Person moves away', { params: pp, pre: is(near, 'true', 'person'), post: [eq(primed(near, 'person'), val('false'))], spontaneous: true })
  b.operation('Object gets in the way', { params: tp, pre: is(inWay, 'false', 'thing'), post: [eq(primed(inWay, 'thing'), val('true'))], spontaneous: true })
  b.operation('Object clears the way', { params: tp, pre: is(inWay, 'true', 'thing'), post: [eq(primed(inWay, 'thing'), val('false'))], spontaneous: true })
  b.operation('Extraordinary conditions begin', { pre: is(cnd, 'normal'), post: [eq(primed(cnd), val('extraordinary'))], spontaneous: true })
  b.operation('Extraordinary conditions end', { pre: is(cnd, 'extraordinary'), post: [eq(primed(cnd), val('normal'))], spontaneous: true })
  // The movement itself: one operation with several effects, each a choice (what the AM does on the path is not decided by the command alone).
  const opMove = b.operation('Move', { pre: is(motion, 'moving'), post: [oneOf(primed(motion), 'moving', 'stationary'), oneOf(primed(loc), 'inside operating area', 'outside operating area'), oneOf(primed(prog), 'on the path to a route point', 'at a route point')] })
  if (move && !move.operation) b.set(move.id, { operation: opMove })
  const drive = named(itemsOfKind(b.project, 'ca'), 'Drive command to route point')
  if (drive && !drive.operation) b.set(drive.id, { operation: opDrive })

  const hz = (re: RegExp) => itemsOfKind(b.project, 'hazard').find((h) => re.test(h.title))!
  const hzs: [ReturnType<typeof hz>, Expr][] = [
    [hz(/people nearby/), and(is(motion, 'moving'), personNear)],
    [hz(/vehicles or other objects/), and(is(motion, 'moving'), thingInWay)],
    [hz(/leaves the area/), is(loc, 'outside operating area')],
  ]
  for (const [h, when] of hzs) if (isEmpty(h.when)) b.set(h.id, { when, ...(h.variables.length ? {} : { variables: world(b, [...new Set(varsOf(when, b.project))]) }) })

  const uca = (ca: string, guide: string, re = /./) => itemsOfKind(b.project, 'uca').find((u) => (b.project.items[u.ca] as { title: string }).title === ca && u.guide === guide && re.test(u.override))!
  const ucs: [ReturnType<typeof uca>, Expr[]][] = [
    [uca('Drive command to route point', 'provided', /incorrect route point/), [inWords('the route point in the drive command is not the intended one')]],
    [uca('Drive command to route point', 'provided', /not adjusted/), [ctx, inWords('the drive command is not adjusted to this operational context')]],
    [uca('Drive command to route point', 'not-provided'), [is(prog, 'on the path to a route point')]],
    [uca('Environmental data', 'provided'), [is(motion, 'moving'), inWords('the environmental data does not match the actual environmental condition')]],
    [uca('Environmental data', 'not-provided'), [is(cnd, 'extraordinary')]],
    [uca('Environmental data', 'too-early-late'), [is(motion, 'moving'), is(cnd, 'extraordinary')]],
  ]
  for (const [u, cs] of ucs) if (isEmpty(u.when)) b.set(u.id, { when: all_(cs) })
  return b.project
}

/** What is wrong with a condition (empty, unfinished, ill-typed), or null (used by the tests). */
export const problem = (p: Project, e: Expr | null): string | null => (e ? check({ p }, e).find((d) => d.level === 'error' || d.msg === 'incomplete')?.msg ?? null : 'empty')


