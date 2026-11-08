import { createItem, defineRangeType, updateItem } from '../../core/ops'
import { addBelief, addSignal } from '../../formal/formal'
import { beliefsAbout } from '../../core/relations'
import { itemsOfKind } from '../../core/tree'
import { varsOf } from '../../lang/atoms'
import { typeSpec } from '../../core/create'
import { and, div, eq, is, lt, gt, mul, num, or, param, primed, some, val, variable } from '../../core/expr'
import { type Expr } from '../../core/types'
import type { Entity, Hazard, Id, ItemOf, Patch, Project, Uca, Variable } from '../../core/types'

/**
 * Adds the formal layers (domain model, typed world variables, `many` entities, conditions on leaf hazards and UCAs,
 * beliefs and signals) to the published examples `pub-aeb` and `pub-thomas-msiv`. Pure and idempotent: it only adds
 * what is missing and never touches the text. Gaps are listed in docs/formalize-aeb-msiv.md.
 */
type Ctx = { p: Project }
const kit = (c: Ctx) => {
  const find = <T extends { title: string; parent: Id | null }>(items: T[], title: string, parent: Id | null) => items.find((i) => i.title === title && i.parent === parent)
  const entity = (title: string, patch: Patch<'entity'> = {}): Id<'entity'> => {
    const have = find(itemsOfKind(c.p, 'entity'), title, null)
    if (have) return have.id
    const r = createItem(c.p, 'entity', { title, ...patch }); c.p = r.project; return r.id
  }
  const world = (owner: Id<'entity' | 'relationship'>, title: string, patch: Patch<'variable'>): Id<'variable'> => {
    const have = find(itemsOfKind(c.p, 'variable').filter((v) => v.layer === 'domain'), title, owner)
    if (have) return have.id
    const r = createItem(c.p, 'variable', { layer: 'domain', parent: owner, title, ...patch }); c.p = r.project; return r.id
  }
  const rng = (owner: Id<'entity' | 'relationship'>, title: string, unit: string, definition = '') => world(owner, title, { type: 'range', min: 0, max: null, unit, definition })
  const set = (id: Id, patch: Patch) => { c.p = updateItem(c.p, id, patch) }
  /** An operation by title (created with its pre/post when missing; an existing one is left as it is). */
  const operation = (title: string, pre: Expr | null, post: Expr[], source: 'controller' | 'environment' = 'controller', params: ItemOf<'operation'>['params'] = []): Id<'operation'> => {
    const have = itemsOfKind(c.p, 'operation').find((o) => o.title === title)
    if (have) return have.id
    const r = createItem(c.p, 'operation', { title, pre, post, source, params }); c.p = r.project; return r.id
  }
  const hazard = (title: string): Hazard => { const h = itemsOfKind(c.p, 'hazard').find((x) => x.title === title); if (!h) throw new Error('hazard not found: ' + title); return h }
  const node = (title: string) => { const n = itemsOfKind(c.p, 'node').find((x) => x.title.startsWith(title)); if (!n) throw new Error('node not found: ' + title); return n.id }
  const feedback = (title: string, from: Id<'node'>, to: Id<'node'>) => { const f = itemsOfKind(c.p, 'feedback').find((x) => x.title.startsWith(title) && x.from === from && x.to === to); if (!f) throw new Error('feedback not found: ' + title); return f.id }
  /** Replace a hazard's / UCA's conditions when it has none yet (never overwrites what is there); hazards also list their world variables. */
  const hazardConditions = (h: Hazard, when: Expr) => {
    const have = c.p.items[h.id] as Hazard
    set(h.id, { ...(have.when ? {} : { when }), variables: [...new Set([...have.variables, ...varsOf(when)])] })
  }
  /** Add the conditions the UCA does not yet have (matched by variable and instance), before the existing ones. */
  const ucaConditions = (u: Uca, conditions: Expr[], context = '') => {
    const have = (c.p.items[u.id] as Uca)
    const had = new Set(varsOf(have.when))
    const missing = conditions.filter((x) => !had.has(varsOf(x)[0]))
    const parts = [missing.length > 1 ? and(...missing) : missing[0], have.when].filter((x): x is Expr => !!x)
    set(u.id, { when: parts.length > 1 ? and(...parts) : parts[0] ?? null, ...(context && !have.context.trim() ? { context } : {}) })
  }
  const belief = (ctrl: Id<'node'>, w: Id<'variable'>) => { if (!beliefsAbout(c.p, ctrl, w).length) c.p = addBelief(c.p, ctrl, w).project }
  const signal = (fb: Id<'feedback'>, w: Id<'variable'>) => { c.p = addSignal(c.p, fb, w).project }
  return { find, entity, operation, world, rng, set, hazard, node, feedback, hazardConditions, ucaConditions, belief, signal }
}
function aeb(c: Ctx) {
  const k = kit(c)
  const av = k.entity('Autonomous vehicle (AV)')
  const fmo = k.entity('Forward mobile object (FMO)', { many: true, description: 'Any mobile object ahead of the AV that it could hit (vehicle, cyclist, pedestrian); there can be several at once.' })
  const pa = k.entity('Prohibited area (PA)', { many: true, description: 'An area the AV must not enter or touch (kerb, wall, lane marking of a closed lane, ...); there can be several.' })
  const speed = k.rng(av, 'Speed', 'm/s')
  const brake = k.rng(av, 'Braking deceleration', 'm/s²', 'Deceleration actually applied by the brakes. 0 when the braking force command is disengaged.')
  const msd = k.rng(av, 'Minimum safe distance (MSD)', 'm', 'Smallest distance to an object at which the AV can still be considered safe (depends on speed, source gives no formula).')
  const aMax = k.rng(av, 'Maximum braking deceleration', 'm/s²', 'Strongest deceleration the brakes can apply (a property of the AV; the source gives no value).')
  const cibd = k.rng(av, 'Collision imminent braking distance (CIBd)', 'm', 'Distance to an object at which only immediate full braking still avoids the collision: speed² / (2 × maximum deceleration). The source gives no formula; this is the stopping distance.')
  k.set(cibd, { computed: div(mul(variable(speed), variable(speed)), mul(num(2), variable(aMax))) })
  const rdr = k.rng(av, 'Required deceleration rate (RDR)', 'm/s²', 'Deceleration needed to stop before the object.')
  const g = k.rng(av, 'Occupant g-force', 'g')
  const gMax = k.rng(av, 'Occupant g-force safety threshold', 'g', 'Safety threshold of the AV (the source gives no value).')
  const dF = k.rng(fmo, 'Distance to AV', 'm', 'Distance along the AV path to the object.')
  const dP = k.rng(pa, 'Distance to AV', 'm', 'Distance along the AV path to the prohibited area.')
  const within = k.world(av, 'Object within CIBd', {
    type: 'boolean',
    definition: 'Some forward mobile object or some prohibited area is closer to the AV than the collision imminent braking distance.',
    rules: [{ state: 'true', when: or(some('fmo1', fmo, lt( variable(dF, 'fmo1'), variable(cibd))), some('pa1', pa, lt( variable(dP, 'pa1'), variable(cibd)))) }],
    otherwise: 'false',
  })

  // hazards: distance below the minimum safe distance (FMO / PA) and too high g-force
  k.hazardConditions(k.hazard('AV does not maintain minimum safe distance (MSD) from a forward mobile object (FMO)'), some('fmo1', fmo, lt( variable(dF, 'fmo1'), variable(msd))))
  k.hazardConditions(k.hazard('AV does not maintain MSD from a prohibited area (PA)'), some('pa1', pa, lt( variable(dP, 'pa1'), variable(msd))))
  k.hazardConditions(k.hazard('AV occupants are exposed to unhealthy g-forces exceeding the safety threshold of the AV'), gt( variable(g), variable(gMax)))

  // UCAs: no BFC / too weak BFC while an object is inside the collision imminent braking distance
  const ucas = itemsOfKind(c.p, 'uca')
  for (const u of ucas) {
    if (u.guide === 'provided') k.ucaConditions(u, [is(within, 'true')], 'the commanded braking force is below the required deceleration rate (RDR)')
    else k.ucaConditions(u, [is(within, 'true')])
  }

  // control structure: which entities the nodes stand for, what BFC affects
  k.set(k.node('Vehicle'), { entities: [av] })
  k.set(k.node('Environment'), { entities: [fmo, pa] })
  for (const ca of itemsOfKind(c.p, 'ca')) k.set(ca.id, { affects: [brake] })

  // operations: the braking force command sets the deceleration (0 = disengaged); objects closing in are the environment's doing
  const decel = { name: 'decel', entity: '' as Id<'entity'>, data: typeSpec({ type: 'range', states: [], min: 0, max: null, unit: 'm/s²', rangeType: 'Deceleration' }) }
  c.p = defineRangeType(c.p, 'Deceleration', { min: 0, max: null, unit: 'm/s²' })
  c.p = defineRangeType(c.p, 'Distance', { min: 0, max: null, unit: 'm' })
  const opBrake = k.operation('Brake', null, [eq(primed(brake), param('decel'))], 'controller', [decel])
  k.operation('Release brake', gt(variable(brake), num(0)), [eq(primed(brake), num(0))])
  k.operation('Object closes in', lt(param('to'), variable(dF, 'fmo')), [eq(primed(dF, 'fmo'), param('to'))], 'environment',
    [{ name: 'fmo', entity: fmo }, { name: 'to', entity: '' as Id<'entity'>, data: typeSpec({ type: 'range', states: [], min: 0, max: null, unit: 'm', rangeType: 'Distance' }) }])
  k.operation('Prohibited area comes closer', lt(param('to'), variable(dP, 'pa')), [eq(primed(dP, 'pa'), param('to'))], 'environment',
    [{ name: 'pa', entity: pa }, { name: 'to', entity: '' as Id<'entity'>, data: typeSpec({ type: 'range', states: [], min: 0, max: null, unit: 'm', rangeType: 'Distance' }) }])
  for (const ca of itemsOfKind(c.p, 'ca')) if (!ca.operation) k.set(ca.id, { operation: opBrake })

  // information flow: sensors -> state estimator -> AEB controller; the AEB needs beliefs about everything its contexts use
  const aebN = k.node('AEB controller'), estN = k.node('State estimator'), vehN = k.node('Vehicle'), envN = k.node('Environment')
  const fVeh = k.feedback('Vehicle sensor data', vehN, estN), fAd = k.feedback('AD sensor data', envN, estN), fEst = k.feedback('State estimate', estN, aebN)
  for (const w of [speed, brake]) k.signal(fVeh, w)
  for (const w of [dF, dP]) k.signal(fAd, w)
  for (const w of [speed, dF, dP]) k.signal(fEst, w)
  for (const w of [cibd, msd, rdr, within]) k.belief(aebN, w)
}

function msiv(c: Ctx) {
  const k = kit(c)
  const sg = itemsOfKind(c.p, 'entity').find((e: Entity) => e.title === 'Steam generator system')
  if (!sg) throw new Error('steam generator entity not found')
  const wv = (title: string) => { const v = itemsOfKind(c.p, 'variable').find((x: Variable) => x.layer === 'domain' && x.parent === sg.id && x.title === title); if (!v) throw new Error('variable not found: ' + title); return v.id }
  const sgtr = wv('Steam generator tube'), fw = wv('Main feedwater pipe'), sl = wv('Main steam line'), sup = wv('Other support systems (CVCS, SI, ECCS, ...)'), press = wv('SG pressure')
  // abstractions of the three leak variables (a UCA context is a conjunction, so "SGTR or leak" needs one variable)
  const leak = k.world(sg.id, 'Rupture or leak', {
    type: 'boolean',
    definition: 'A rupture in the SG tube, a leak in the main feedwater pipe or a leak in the main steam line.',
    rules: [{ state: 'true', when: or(is(sgtr, 'ruptured'), is(fw, 'leak'), is(sl, 'leak')) }], otherwise: 'false',
  })
  const secLeak = k.world(sg.id, 'Secondary-side leak', {
    type: 'boolean',
    definition: 'A leak in the main feedwater pipe or in the main steam line (not a tube rupture).',
    rules: [{ state: 'true', when: or(is(fw, 'leak'), is(sl, 'leak')) }], otherwise: 'false',
  })

  // domain model of the hazard states
  const rcs = k.entity('Primary system', { description: 'Reactor coolant system with the radioactive inventory.' })
  const reactor = k.entity('Reactor')
  const equip = k.entity('Plant equipment', { many: true, description: 'Reactor components and other plant equipment; each has its own safe and design limits.' })
  const msivE = k.entity('MSIV', { description: 'Main steam isolation valve of the (generic) steam line.' })
  const rad = k.world(rcs, 'Radioactive material', { type: 'enum', states: ['released outside primary system', 'contained'], definition: 'Any release outside the primary system, regardless of quantity.' })
  const temp = k.world(reactor, 'Reactor temperature', { type: 'enum', states: ['too high', 'acceptable'], definition: '"Too high" in relation to NRC standards and operating guidelines.' })
  const op = k.world(reactor, 'Reactor operation', { type: 'enum', states: ['operating', 'planned shutdown', 'unplanned shutdown'] })
  const eqOp = k.world(equip, 'Operation', { type: 'enum', states: ['within limits', 'beyond limits'], definition: 'Beyond safe limits (reactor damage) or beyond design limits (other equipment).' })
  const pos = k.world(msivE, 'Position', { type: 'enum', states: ['open', 'closed'] })

  k.hazardConditions(k.hazard('Release of radioactive materials'), is(rad, 'released outside primary system'))
  k.hazardConditions(k.hazard('Reactor temperature too high'), is(temp, 'too high'))
  k.hazardConditions(k.hazard('Equipment operated beyond limits'), some('eq1', equip, is(eqOp, 'beyond limits', 'eq1')))
  k.hazardConditions(k.hazard('Reactor shut down'), is(op, 'unplanned shutdown'))

  // UCAs (matched by the "(SC n)" in their constraint)
  const byScn = (n: number) => { const u = itemsOfKind(c.p, 'uca').find((x) => x.constraint.includes(`(SC ${n})`)); if (!u) throw new Error('UCA SC ' + n); return u }
  k.ucaConditions(byScn(1), [is(leak, 'true')])
  k.ucaConditions(byScn(2), [is(secLeak, 'true'), is(sgtr, 'not ruptured')])
  k.ucaConditions(byScn(5), [is(leak, 'true')], 'the Close MSIV command comes later than the time the operator has to stop the release into the secondary loop (the source gives no time bound)')

  // control structure
  k.set(k.node('MSIV'), { entities: [msivE] })
  for (const ca of itemsOfKind(c.p, 'ca').filter((x) => x.title.startsWith('Close MSIV') && (c.p.items[x.to] as { title: string }).title.match(/^(PM|MSIV)/))) k.set(ca.id, { affects: [pos] })
  // operations: closing is possible while open; the failures and their consequences are environment events
  const opClose = k.operation('Close MSIV', is(pos, 'open'), [eq(primed(pos), val('closed'))])
  for (const ca of itemsOfKind(c.p, 'ca')) if (ca.title.startsWith('Close MSIV') && ca.affects.includes(pos) && !ca.operation) k.set(ca.id, { operation: opClose })
  k.operation('Steam generator tube ruptures', is(sgtr, 'not ruptured'), [eq(primed(sgtr), val('ruptured')), eq(primed(press), val('high'))], 'environment')
  k.operation('Main steam line leaks', is(sl, 'no leak'), [eq(primed(sl), val('leak'))], 'environment')
  k.operation('Main feedwater pipe leaks', is(fw, 'no leak'), [eq(primed(fw), val('leak'))], 'environment')
  k.operation('Radioactive material is released', and(is(sgtr, 'ruptured'), is(pos, 'open')), [eq(primed(rad), val('released outside primary system'))], 'environment')
  k.operation('Reactor temperature rises', is(temp, 'acceptable'), [eq(primed(temp), val('too high'))], 'environment')
  k.operation('Equipment exceeds its limits', is(eqOp, 'within limits', 'eq'), [eq(primed(eqOp, 'eq'), val('beyond limits'))], 'environment', [{ name: 'eq', entity: equip }])
  const opN = k.node('Operator')
  for (const w of [leak, secLeak]) k.belief(opN, w)
  // feedback to the operator: process indications and outside information (loose: indications only hint at the leak state)
  const fProc = k.feedback('SG pressure, SG water level', k.node('Secondary cooling'), opN), fOut = k.feedback('Outside information', k.node('Other plant'), opN)
  for (const w of [press, sgtr, fw, sl]) k.signal(fProc, w)
  k.signal(fOut, sup)
}

/** The published example `id` with its formal layers added. */
export function formalizeAebMsiv(id: 'pub-aeb' | 'pub-thomas-msiv', p: Project): Project {
  const c: Ctx = { p }
  if (id === 'pub-aeb') aeb(c)
  else msiv(c)
  return c.p
}
