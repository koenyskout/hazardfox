import { defineType } from '../../domain/namedTypes'
import { type Builder, projectBuilder } from '../builder/build'
import { itemsOfKind } from '../../project/tree'
import { varsOf } from '../../lang/literals'
import { typeSpec } from '../../types/typeSpec'
import { and, div, eq, gt, is, lt, mul, num, or, param, primed, some, val, variable } from '../../expr/build'
import type { Expr } from '../../expr/ast'
import type { Entity } from '../../domain/entity'
import type { Variable } from '../../domain/variable'
import type { Uca } from '../../stpa/uca'
import type { Hazard } from '../../stpa/hazard'
import type { Project } from '../../project/item'
import type { Id } from '../../base/ids'



/**
 * Adds the formal layers (domain model, typed world variables, `many` entities, conditions on leaf hazards and UCAs,
 * beliefs and signals) to the published examples `pub-aeb` and `pub-thomas-msiv`. Pure and idempotent: it only adds
 * what is missing and never touches the text. Gaps are listed in docs/formalize-aeb-msiv.md.
 */
type B = Builder
const hazardConditions = (b: B, title: string, when: Expr) => {
  const id = b.find('hazard', title)
  const have = b.project.items[id] as Hazard
  b.set(id, { ...(have.when ? {} : { when }), variables: [...new Set([...have.variables, ...varsOf(when)])] })
}
/** Add the conditions the UCA does not yet have (matched by variable and instance), before the existing ones. */
const ucaConditions = (b: B, uca: Uca, conditions: Expr[], context = '') => {
  const have = b.project.items[uca.id] as Uca
  const had = new Set(varsOf(have.when))
  const missing = conditions.filter((x) => !had.has(varsOf(x)[0]))
  const parts = [missing.length > 1 ? and(...missing) : missing[0], have.when].filter((x): x is Expr => !!x)
  b.set(uca.id, { when: parts.length > 1 ? and(...parts) : parts[0] ?? null, ...(context && !have.context.trim() ? { context } : {}) })
}
const startsWith = (prefix: string) => (x: { title: string }) => x.title.startsWith(prefix)
function aeb(b: B) {
  const av = b.entity('Autonomous vehicle (AV)')
  const fmo = b.entity('Forward mobile object (FMO)', { many: true, description: 'Any mobile object ahead of the AV that it could hit (vehicle, cyclist, pedestrian); there can be several at once.' })
  const pa = b.entity('Prohibited area (PA)', { many: true, description: 'An area the AV must not enter or touch (kerb, wall, lane marking of a closed lane, ...); there can be several.' })
  const speed = b.range(av, 'Speed', 'm/s')
  const brake = b.range(av, 'Braking deceleration', 'm/s²', { definition: 'Deceleration actually applied by the brakes. 0 when the braking force command is disengaged.' })
  const msd = b.range(av, 'Minimum safe distance (MSD)', 'm', { definition: 'Smallest distance to an object at which the AV can still be considered safe (depends on speed, source gives no formula).' })
  const aMax = b.range(av, 'Maximum braking deceleration', 'm/s²', { definition: 'Strongest deceleration the brakes can apply (a property of the AV; the source gives no value).' })
  const cibd = b.range(av, 'Collision imminent braking distance (CIBd)', 'm', { definition: 'Distance to an object at which only immediate full braking still avoids the collision: speed² / (2 × maximum deceleration). The source gives no formula; this is the stopping distance.' })
  b.set(cibd, { computed: div(mul(variable(speed), variable(speed)), mul(num(2), variable(aMax))) })
  const rdr = b.range(av, 'Required deceleration rate (RDR)', 'm/s²', { definition: 'Deceleration needed to stop before the object.' })
  const g = b.range(av, 'Occupant g-force', 'g')
  const gMax = b.range(av, 'Occupant g-force safety threshold', 'g', { definition: 'Safety threshold of the AV (the source gives no value).' })
  const dF = b.range(fmo, 'Distance to AV', 'm', { definition: 'Distance along the AV path to the object.' })
  const dP = b.range(pa, 'Distance to AV', 'm', { definition: 'Distance along the AV path to the prohibited area.' })
  const within = b.variable(av, 'Object within CIBd', {
    type: 'boolean',
    definition: 'Some forward mobile object or some prohibited area is closer to the AV than the collision imminent braking distance.',
    rules: [{ state: 'true', when: or(some('fmo1', fmo, lt( variable(dF, 'fmo1'), variable(cibd))), some('pa1', pa, lt( variable(dP, 'pa1'), variable(cibd)))) }],
    otherwise: 'false',
  })

  // hazards: distance below the minimum safe distance (FMO / PA) and too high g-force
  hazardConditions(b, 'AV does not maintain minimum safe distance (MSD) from a forward mobile object (FMO)', some('fmo1', fmo, lt( variable(dF, 'fmo1'), variable(msd))))
  hazardConditions(b, 'AV does not maintain MSD from a prohibited area (PA)', some('pa1', pa, lt( variable(dP, 'pa1'), variable(msd))))
  hazardConditions(b, 'AV occupants are exposed to unhealthy g-forces exceeding the safety threshold of the AV', gt( variable(g), variable(gMax)))

  // UCAs: no BFC / too weak BFC while an object is inside the collision imminent braking distance
  const ucas = itemsOfKind(b.project, 'uca')
  for (const u of ucas) {
    if (u.guide === 'provided') ucaConditions(b, u, [is(within, 'true')], 'the commanded braking force is below the required deceleration rate (RDR)')
    else ucaConditions(b, u, [is(within, 'true')])
  }

  // control structure: which entities the nodes stand for, what BFC affects
  b.set(b.find('node', startsWith('Vehicle')), { entities: [av] })
  b.set(b.find('node', startsWith('Environment')), { entities: [fmo, pa] })
  for (const ca of itemsOfKind(b.project, 'ca')) b.set(ca.id, { affects: [brake] })

  // operations: the braking force command sets the deceleration (0 = disengaged); objects closing in are the environment's doing
  const decel = { name: 'decel', entity: '' as Id<'entity'>, data: typeSpec({ type: 'range', states: [], min: 0, max: null, unit: 'm/s²', rangeType: 'Deceleration' }) }
  b.update((p) => defineType(p, 'range', 'Deceleration', { min: 0, max: null, unit: 'm/s²' }))
  b.update((p) => defineType(p, 'range', 'Distance', { min: 0, max: null, unit: 'm' }))
  const opBrake = b.operation('Brake', { post: [eq(primed(brake), param('decel'))], params: [decel] })
  b.operation('Release brake', { pre: gt(variable(brake), num(0)), post: [eq(primed(brake), num(0))] })
  b.operation('Object closes in', { pre: lt(param('to'), variable(dF, 'fmo')), post: [eq(primed(dF, 'fmo'), param('to'))], spontaneous: true, params: [{ name: 'fmo', entity: fmo }, { name: 'to', entity: '' as Id<'entity'>, data: typeSpec({ type: 'range', states: [], min: 0, max: null, unit: 'm', rangeType: 'Distance' }) }] })
  b.operation('Prohibited area comes closer', { pre: lt(param('to'), variable(dP, 'pa')), post: [eq(primed(dP, 'pa'), param('to'))], spontaneous: true, params: [{ name: 'pa', entity: pa }, { name: 'to', entity: '' as Id<'entity'>, data: typeSpec({ type: 'range', states: [], min: 0, max: null, unit: 'm', rangeType: 'Distance' }) }] })
  for (const ca of itemsOfKind(b.project, 'ca')) if (!ca.operation) b.set(ca.id, { operation: opBrake })

  // information flow: sensors -> state estimator -> AEB controller; the AEB needs beliefs about everything its contexts use
  const aebN = b.find('node', startsWith('AEB controller')), estN = b.find('node', startsWith('State estimator')), vehN = b.find('node', startsWith('Vehicle')), envN = b.find('node', startsWith('Environment'))
  const fVeh = b.find('feedback', (x) => x.title.startsWith('Vehicle sensor data') && x.from === vehN && x.to === estN), fAd = b.find('feedback', (x) => x.title.startsWith('AD sensor data') && x.from === envN && x.to === estN), fEst = b.find('feedback', (x) => x.title.startsWith('State estimate') && x.from === estN && x.to === aebN)
  for (const w of [speed, brake]) b.signal(fVeh, w)
  for (const w of [dF, dP]) b.signal(fAd, w)
  for (const w of [speed, dF, dP]) b.signal(fEst, w)
  for (const w of [cibd, msd, rdr, within]) b.belief(aebN, w)
}

function msiv(b: B) {
  const sg = itemsOfKind(b.project, 'entity').find((e: Entity) => e.title === 'Steam generator system')
  if (!sg) throw new Error('steam generator entity not found')
  const wv = (title: string) => { const v = itemsOfKind(b.project, 'variable').find((x: Variable) => x.layer === 'domain' && x.parent === sg.id && x.title === title); if (!v) throw new Error('variable not found: ' + title); return v.id }
  const sgtr = wv('Steam generator tube'), fw = wv('Main feedwater pipe'), sl = wv('Main steam line'), sup = wv('Other support systems (CVCS, SI, ECCS, ...)'), press = wv('SG pressure')
  // abstractions of the three leak variables (a UCA context is a conjunction, so "SGTR or leak" needs one variable)
  const leak = b.variable(sg.id, 'Rupture or leak', {
    type: 'boolean',
    definition: 'A rupture in the SG tube, a leak in the main feedwater pipe or a leak in the main steam line.',
    rules: [{ state: 'true', when: or(is(sgtr, 'ruptured'), is(fw, 'leak'), is(sl, 'leak')) }], otherwise: 'false',
  })
  const secLeak = b.variable(sg.id, 'Secondary-side leak', {
    type: 'boolean',
    definition: 'A leak in the main feedwater pipe or in the main steam line (not a tube rupture).',
    rules: [{ state: 'true', when: or(is(fw, 'leak'), is(sl, 'leak')) }], otherwise: 'false',
  })

  // domain model of the hazard states
  const rcs = b.entity('Primary system', { description: 'Reactor coolant system with the radioactive inventory.' })
  const reactor = b.entity('Reactor')
  const equip = b.entity('Plant equipment', { many: true, description: 'Reactor components and other plant equipment; each has its own safe and design limits.' })
  const msivE = b.entity('MSIV', { description: 'Main steam isolation valve of the (generic) steam line.' })
  const rad = b.variable(rcs, 'Radioactive material', { type: 'enum', states: ['released outside primary system', 'contained'], definition: 'Any release outside the primary system, regardless of quantity.' })
  const temp = b.variable(reactor, 'Reactor temperature', { type: 'enum', states: ['too high', 'acceptable'], definition: '"Too high" in relation to NRC standards and operating guidelines.' })
  const op = b.variable(reactor, 'Reactor operation', { type: 'enum', states: ['operating', 'planned shutdown', 'unplanned shutdown'] })
  const eqOp = b.variable(equip, 'Operation', { type: 'enum', states: ['within limits', 'beyond limits'], definition: 'Beyond safe limits (reactor damage) or beyond design limits (other equipment).' })
  const pos = b.variable(msivE, 'Position', { type: 'enum', states: ['open', 'closed'] })

  hazardConditions(b, 'Release of radioactive materials', is(rad, 'released outside primary system'))
  hazardConditions(b, 'Reactor temperature too high', is(temp, 'too high'))
  hazardConditions(b, 'Equipment operated beyond limits', some('eq1', equip, is(eqOp, 'beyond limits', 'eq1')))
  hazardConditions(b, 'Reactor shut down', is(op, 'unplanned shutdown'))

  // UCAs (matched by the "(SC n)" in their constraint)
  const byScn = (n: number) => { const u = itemsOfKind(b.project, 'uca').find((x) => x.constraint.includes(`(SC ${n})`)); if (!u) throw new Error('UCA SC ' + n); return u }
  ucaConditions(b, byScn(1), [is(leak, 'true')])
  ucaConditions(b, byScn(2), [is(secLeak, 'true'), is(sgtr, 'not ruptured')])
  ucaConditions(b, byScn(5), [is(leak, 'true')], 'the Close MSIV command comes later than the time the operator has to stop the release into the secondary loop (the source gives no time bound)')

  // control structure
  b.set(b.find('node', startsWith('MSIV')), { entities: [msivE] })
  for (const ca of itemsOfKind(b.project, 'ca').filter((x) => x.title.startsWith('Close MSIV') && (b.project.items[x.to] as { title: string }).title.match(/^(PM|MSIV)/))) b.set(ca.id, { affects: [pos] })
  // operations: closing is possible while open; the failures and their consequences are environment events
  const opClose = b.operation('Close MSIV', { pre: is(pos, 'open'), post: [eq(primed(pos), val('closed'))] })
  for (const ca of itemsOfKind(b.project, 'ca')) if (ca.title.startsWith('Close MSIV') && ca.affects.includes(pos) && !ca.operation) b.set(ca.id, { operation: opClose })
  b.operation('Steam generator tube ruptures', { pre: is(sgtr, 'not ruptured'), post: [eq(primed(sgtr), val('ruptured')), eq(primed(press), val('high'))], spontaneous: true })
  b.operation('Main steam line leaks', { pre: is(sl, 'no leak'), post: [eq(primed(sl), val('leak'))], spontaneous: true })
  b.operation('Main feedwater pipe leaks', { pre: is(fw, 'no leak'), post: [eq(primed(fw), val('leak'))], spontaneous: true })
  b.operation('Radioactive material is released', { pre: and(is(sgtr, 'ruptured'), is(pos, 'open')), post: [eq(primed(rad), val('released outside primary system'))], spontaneous: true })
  b.operation('Reactor temperature rises', { pre: is(temp, 'acceptable'), post: [eq(primed(temp), val('too high'))], spontaneous: true })
  b.operation('Equipment exceeds its limits', { pre: is(eqOp, 'within limits', 'eq'), post: [eq(primed(eqOp, 'eq'), val('beyond limits'))], spontaneous: true, params: [{ name: 'eq', entity: equip }] })
  const opN = b.find('node', startsWith('Operator'))
  for (const w of [leak, secLeak]) b.belief(opN, w)
  // feedback to the operator: process indications and outside information (loose: indications only hint at the leak state)
  const feedbackTo = (title: string, from: string) => b.find('feedback', (x) => x.title.startsWith(title) && x.from === b.find('node', startsWith(from)) && x.to === opN)
  const fProc = feedbackTo('SG pressure, SG water level', 'Secondary cooling'), fOut = feedbackTo('Outside information', 'Other plant')
  for (const w of [press, sgtr, fw, sl]) b.signal(fProc, w)
  b.signal(fOut, sup)
}

/** The published example `id` with its formal layers added. */
export function formalizeAebMsiv(id: 'pub-aeb' | 'pub-thomas-msiv', p: Project): Project {
  const b = projectBuilder({}, { from: p, reuse: true })
  if (id === 'pub-aeb') aeb(b)
  else msiv(b)
  return b.project
}


