import { relEnds } from '../../core/create'
import { addSignal } from '../../formal/formal'
import { predicateOf } from '../../core/relations'
import { createItem, updateItem } from '../../core/ops'
import { itemsOfKind } from '../../core/tree'
import { varsOf } from '../../lang/atoms'
import type { Id, Item, ItemOf, Project, Variable } from '../../core/types'
import { and, eq, every, oneOf, inWords, is, isNot, ite, mapChildren, none, or, primed, some, val } from '../../core/expr'
import { check } from '../../lang/typing'
import { type Expr } from '../../core/types'

/**
 * Formalizes the published examples `pub-train-door` and `pub-vtt-am` as far as the model allows: domain model (entities with
 * several instances, relationship predicates, typed world variables, one refined variable each), conditions on every leaf
 * hazard and UCA, signals and beliefs for the world variables a UCA context uses. Pure, idempotent, adds only what is missing.
 * See docs/formalize-train-vtt.md for what was formal before, what was added and what could not be expressed.
 */
export function formalizeTrainVtt(id: 'pub-train-door' | 'pub-vtt-am', p: Project): Project {
  return id === 'pub-train-door' ? train(p) : vtt(p)
}

type Box = { p: Project }
const all = (b: Box) => Object.values(b.p.items)
const named = <T extends Item>(xs: T[], title: string) => xs.find((x) => x.title.trim() === title)
function ensure<K extends 'entity' | 'relationship' | 'variable' | 'operation' | 'definition'>(b: Box, kind: K, title: string, init: Record<string, unknown>, owner?: Id): Id {
  const have = all(b).find((i) => i.kind === kind && i.title.trim() === title && (!owner || i.parent === owner || (i.kind === 'relationship' && i.ends[0]?.entity === owner)))
  if (have) return have.id
  const r = createItem(b.p, kind, { title, ...init } as never)
  b.p = r.project
  return r.id
}
const set = (b: Box, id: Id, patch: Record<string, unknown>) => { b.p = updateItem(b.p, id, patch as never) }
const all_ = (cs: Expr[]): Expr => (cs.length > 1 ? and(...cs) : cs[0])
const isEmpty = (e: Expr | null) => !e
const world = (b: Box, ids: Id[]) => ids.filter((v) => b.p.items[v]?.kind === 'variable')

/** Gives the first condition on a variable of `many` entity `e` the name, later ones refer to it (`same`): all describe one instance. */
function oneInstance(e: Expr | null, vars: Id[], name: string, entity: Id<'entity'>): Expr | null {
  if (!e) return e
  let hit = false
  const go = (x: Expr): Expr => { const m = mapChildren(x, go); if (m.k === 'var' && vars.includes(m.id) && !m.at?.some(Boolean)) { hit = true; return { ...m, at: [name] } } return m }
  const out = go(e)
  return hit ? some(name, entity, out) : e
}

function signalFor(b: Box, fbTitle: string, worlds: Id[]) {
  const fb = named(itemsOfKind(b.p, 'feedback'), fbTitle)
  if (!fb) return
  for (const w of worlds) b.p = addSignal(b.p, fb.id, w).project
}

/* ------------------------------------------------------------------ train door */

function train(p0: Project): Project {
  const b: Box = { p: p0 }
  const vars = itemsOfKind(b.p, 'variable')
  const v = (t: string, layer: Variable['layer'] = 'domain') => vars.find((x) => x.title === t && x.layer === layer)!.id
  const trainE = named(itemsOfKind(b.p, 'entity'), 'Train')!.id
  const doorE = named(itemsOfKind(b.p, 'entity'), 'Door')!.id
  const motion = v('Train motion'), pos = v('Train position'), em = v('Emergency'), doorPos = v('Door position'), way = v('Door state')

  // A train has several doors: conditions on door variables say which door.
  if (!(b.p.items[doorE] as ItemOf<'entity'>).many) set(b, doorE, { many: true })
  const doorVars = [doorPos, way]
  const d1 = 'do1'

  // Named condition: is it unsafe to open the doors (hazard H2 is "moving OR not aligned")? Only an abbreviation, nobody senses or believes it as such.
  const unsafeOpen: Expr = { k: 'call', def: ensure(b, 'definition', 'unsafe for opening', { description: 'Opening the doors is unsafe while the train is moving or not aligned with a platform.', params: [], body: or(is(motion, 'moving'), is(pos, 'not aligned with platform')) }), args: [] }

  // The existing UCA conditions on door variables are about the door the controller drives: one named instance.
  for (const u of itemsOfKind(b.p, 'uca')) {
    const w = oneInstance(u.when, doorVars, d1, (b.p.items[doorVars[0]] as Variable).parent as Id<'entity'>)
    if (w !== u.when) set(b, u.id, { when: w })
  }

  // Operations. Preconditions are only what makes an operation possible, never what makes it safe (that is what the UCAs say). (`pre` is checked on the old state; `x' = e` rows are the postcondition).
  const dp = [{ name: 'door', entity: doorE }], tp = [{ name: 'train', entity: trainE }]
  const op = (title: string, params: { name: string; entity: Id }[], pre: Expr | null, post: Expr[], spontaneous = false) => {
    const id = ensure(b, 'operation', title, { params, pre, post, spontaneous })
    if (!(b.p.items[id] as ItemOf<'operation'>).post.length) set(b, id, { pre, post, spontaneous })
    return id
  }
  const opOpen = op('Open', dp, null, [eq(primed(doorPos, 'door'), val('fully open'))])
  const opClose = op('Close', dp, null, [eq(primed(doorPos, 'door'), ite(is(way, 'person in doorway', 'door'), val('partially open'), val('fully closed')))])
  op('Person steps into doorway', dp, isNot(doorPos, 'fully closed', 'door'), [eq(primed(way, 'door'), val('person in doorway'))], true)
  op('Person leaves doorway', dp, null, [eq(primed(way, 'door'), val('person not in doorway'))], true)
  op('Train departs', tp, is(motion, 'stopped'), [eq(primed(motion), val('moving'))], true)
  op('Train stops', tp, is(motion, 'moving'), [eq(primed(motion), val('stopped')), oneOf(primed(pos), 'aligned with platform', 'not aligned with platform')], true)
  // One row for every door of the train: no parameter, the doors the trace names are all released.
  op('Release all doors', [], null, [every('d', doorE, eq(primed(doorPos, 'd'), val('fully open')))], true)
  set(b, opClose, { duration: '3 s', interrupt: [eq(primed(doorPos, 'door'), val('partially open'))] })
  for (const [t, o] of [['Open door', opOpen], ['Close door', opClose]] as const) {
    const ca = named(itemsOfKind(b.p, 'ca'), t)
    if (ca && !ca.operation) set(b, ca.id, { operation: o, actuation: 'explicit', latency: '500 ms' })
  }
  // The hand-written traces send the command; the actuator answers with the effect on the next step (except in actuator-failure scenarios).
  for (const s of itemsOfKind(b.p, 'scenario')) {
    const t = s.trace
    if (!t) continue
    const failed = s.scenarioType === 'ca' && s.cause === 'actuator'
    const steps = t.steps.map((x) => ({ ...x, events: [...x.events] }))
    steps.forEach((x, i) => x.events.forEach((e) => {
      const c = b.p.items[e.on]
      if (c?.kind === 'ca' && c.actuation === 'explicit' && c.operation && e.what === 'occurs' && i + 1 < steps.length && !steps[i + 1].events.some((y) => y.on === c.operation)) steps[i + 1].events.push({ on: c.operation, what: failed ? 'absent' : 'occurs' })
    }))
    const step = named(itemsOfKind(b.p, 'operation'), 'Person steps into doorway')
    if (step && steps.some((x) => x.events.some((e) => e.on === opClose || (b.p.items[e.on] as ItemOf<'ca'>).operation === opClose)) && steps[1] && !steps[1].events.some((y) => y.on === step.id)) steps[1].events.push({ on: step.id, what: 'occurs' })
    set(b, s.id, { trace: { ...t, steps } })
  }

  const [h1, h2, h3] = ['Doors close on a person in the doorway', 'Doors open when the train is moving or not aligned with a platform', 'Passengers or personnel are unable to exit the train during an emergency']
    .map((t) => named(itemsOfKind(b.p, 'hazard'), t)!)
  const hz: [typeof h1, Expr][] = [
    [h1, some(d1, doorE, and(is(way, 'person in doorway', d1), isNot(doorPos, 'fully open', d1)))],
    [h2, some(d1, doorE, and(unsafeOpen, isNot(doorPos, 'fully closed', d1)))],
    [h3, none('do1', doorE, and(is(em, 'evacuation required'), is(doorPos, 'fully open', 'do1')))],
  ]
  for (const [h, when] of hz) if (isEmpty(h.when)) set(b, h.id, { when, ...(h.variables.length ? {} : { variables: world(b, [...new Set(varsOf(when, b.p))]) }) })
  return b.p
}

/* ------------------------------------------------------------------ VTT autonomous machine */

function vtt(p0: Project): Project {
  const b: Box = { p: p0 }
  const E = (title: string, init: Record<string, unknown> = {}) => ensure(b, 'entity', title, init)
  const am = E('Autonomous machine'), person = E('Person', { many: true }), thing = E('Vehicle or object', { many: true }), env = E('Environment')
  const V = (title: string, owner: Id, states: string[], definition: string) => ensure(b, 'variable', title, { layer: 'domain', parent: owner, states, definition }, owner)
  const motion = V('AM motion', am, ['stationary', 'moving'], 'Whether the AM is driving.')
  const loc = V('AM location', am, ['inside operating area', 'outside operating area'], 'Whether the AM is within the area where it is intended to operate.')
  const prog = V('Route progress', am, ['at a route point', 'on the path to a route point'], 'Whether the AM is standing at a route point or already driving along the path between two.')
  const cnd = V('Environmental condition', env, ['normal', 'extraordinary'], 'Extraordinary environmental conditions are those where the AM must change its driving parameters (the source lists no values).')
  const rel = (title: string, from: Id) => { const id = ensure(b, 'relationship', title, { ends: relEnds(from, am, '*', '1') }, from); return predicateOf(b.p, id)!.id }
  const near = rel('near', person), inWay = rel('in the way of', thing)

  // Named conditions: used by the operational context below and by two hazards.
  const call = (def: Id): Expr => ({ k: 'call', def, args: [] })
  const personNear = call(ensure(b, 'definition', 'person nearby', { description: 'Some person is near the machine.', params: [], body: some('pe1', person, is(near, 'true', 'pe1')) }))
  const thingInWay = call(ensure(b, 'definition', 'object in the way', { description: 'Some vehicle or other object is in the way of the machine.', params: [], body: some('ve1', thing, is(inWay, 'true', 've1')) }))

  // Named condition: the operational context the drive command has to be adjusted to (people near, objects in the way, extraordinary environment).
  const ctx = call(ensure(b, 'definition', 'adjusted driving required', { description: 'The drive command must be adjusted: people nearby, vehicles or objects in the way or extraordinary environmental conditions.', params: [], body: or(personNear, thingInWay, is(cnd, 'extraordinary')) }))

  // Elements know their entities; the movement control action changes the AM's world state.
  const node = (t: string) => named(itemsOfKind(b.p, 'node'), t)
  for (const [t, es] of [['AM movement in the operating area', [am]], ['Other traffic and items (people, manual vehicles, traffic lights)', [person, thing]], ['Environmental conditions', [env]]] as [string, Id[]][]) {
    const n = node(t)
    if (n && !n.entities.length) set(b, n.id, { entities: es })
  }
  const move = named(itemsOfKind(b.p, 'ca'), 'Movement')
  if (move && !move.affects.length) set(b, move.id, { affects: [motion, loc, prog] })

  // Signals reaching the traffic and mission control system (and its beliefs about them).
  signalFor(b, 'Status / diagnostic data', [motion])
  signalFor(b, 'Machine location', [loc, prog])
  signalFor(b, 'Locations of tagged entities within range', [near, inWay])
  signalFor(b, 'Environmental conditions', [cnd])

  // Operations: the drive command makes the AM drive along a path; people, objects and the weather are the environment's doing.
  const op = (title: string, params: { name: string; entity: Id }[], pre: Expr | null, post: Expr[], spontaneous = false) => {
    const id = ensure(b, 'operation', title, { params, pre, post, spontaneous })
    if (!(b.p.items[id] as ItemOf<'operation'>).post.length) set(b, id, { pre, post, spontaneous })
    return id
  }
  const opDrive = op('Start driving', [], is(motion, 'stationary'), [eq(primed(motion), val('moving')), eq(primed(prog), val('on the path to a route point'))])
  op('Arrive at route point', [], is(prog, 'on the path to a route point'), [eq(primed(motion), val('stationary')), eq(primed(prog), val('at a route point'))])
  op('Leave the operating area', [], is(loc, 'inside operating area'), [eq(primed(loc), val('outside operating area'))], true)
  op('Return to the operating area', [], is(loc, 'outside operating area'), [eq(primed(loc), val('inside operating area'))], true)
  const pp = [{ name: 'person', entity: person }], tp = [{ name: 'thing', entity: thing }]
  op('Person comes near', pp, is(near, 'false', 'person'), [eq(primed(near, 'person'), val('true'))], true)
  op('Person moves away', pp, is(near, 'true', 'person'), [eq(primed(near, 'person'), val('false'))], true)
  op('Object gets in the way', tp, is(inWay, 'false', 'thing'), [eq(primed(inWay, 'thing'), val('true'))], true)
  op('Object clears the way', tp, is(inWay, 'true', 'thing'), [eq(primed(inWay, 'thing'), val('false'))], true)
  op('Extraordinary conditions begin', [], is(cnd, 'normal'), [eq(primed(cnd), val('extraordinary'))], true)
  op('Extraordinary conditions end', [], is(cnd, 'extraordinary'), [eq(primed(cnd), val('normal'))], true)
  // The movement itself: one operation with several effects, each a choice (what the AM does on the path is not decided by the command alone).
  const opMove = op('Move', [], is(motion, 'moving'), [oneOf(primed(motion), 'moving', 'stationary'), oneOf(primed(loc), 'inside operating area', 'outside operating area'), oneOf(primed(prog), 'on the path to a route point', 'at a route point')])
  if (move && !move.operation) set(b, move.id, { operation: opMove })
  const drive = named(itemsOfKind(b.p, 'ca'), 'Drive command to route point')
  if (drive && !drive.operation) set(b, drive.id, { operation: opDrive })

  const hz = (re: RegExp) => itemsOfKind(b.p, 'hazard').find((h) => re.test(h.title))!
  const hzs: [ReturnType<typeof hz>, Expr][] = [
    [hz(/people nearby/), and(is(motion, 'moving'), personNear)],
    [hz(/vehicles or other objects/), and(is(motion, 'moving'), thingInWay)],
    [hz(/leaves the area/), is(loc, 'outside operating area')],
  ]
  for (const [h, when] of hzs) if (isEmpty(h.when)) set(b, h.id, { when, ...(h.variables.length ? {} : { variables: world(b, [...new Set(varsOf(when, b.p))]) }) })

  const uca = (ca: string, guide: string, re = /./) => itemsOfKind(b.p, 'uca').find((u) => (b.p.items[u.ca] as { title: string }).title === ca && u.guide === guide && re.test(u.override))!
  const ucs: [ReturnType<typeof uca>, Expr[]][] = [
    [uca('Drive command to route point', 'provided', /incorrect route point/), [inWords('the route point in the drive command is not the intended one')]],
    [uca('Drive command to route point', 'provided', /not adjusted/), [ctx, inWords('the drive command is not adjusted to this operational context')]],
    [uca('Drive command to route point', 'not-provided'), [is(prog, 'on the path to a route point')]],
    [uca('Environmental data', 'provided'), [is(motion, 'moving'), inWords('the environmental data does not match the actual environmental condition')]],
    [uca('Environmental data', 'not-provided'), [is(cnd, 'extraordinary')]],
    [uca('Environmental data', 'too-early-late'), [is(motion, 'moving'), is(cnd, 'extraordinary')]],
  ]
  for (const [u, cs] of ucs) if (isEmpty(u.when)) set(b, u.id, { when: all_(cs) })
  return b.p
}

/** What is wrong with a condition (empty, unfinished, ill-typed), or null (used by the tests). */
export const problem = (p: Project, e: Expr | null): string | null => (e ? check({ p }, e).find((d) => d.level === 'error' || d.msg === 'incomplete')?.msg ?? null : 'empty')
