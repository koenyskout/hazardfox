import { type Builder, projectBuilder } from '../builder/build'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'
import { and, between, cmp as cmpE, gt, is, isNot, not, num, oneOf, or, quant, variable } from '../../expr/build'
import type { CmpOp, Expr, Quantifier } from '../../expr/ast'


/**
 * Formalization experiments for the hazard-only Handbook examples (hb-nuclear, hb-aircraft, hb-radiation, hb-military, hb-automotive):
 * a domain model (entities, relationships, typed world variables, `many` where several instances matter) and, for each leaf hazard, `conditions`.
 * Where the model is too weak the closest expressible condition is used; the gaps are listed in docs/formalize-hazards.md.
 */
const refined = (b: Builder, v: Id<'variable'>, rules: [state: string, when: Expr][], otherwise: string) => b.set(v, { rules: rules.map(([state, when]) => ({ state, when })), otherwise })
const hazardTitled = (b: Builder, title: string) => b.find('hazard', (h) => h.title.startsWith(title))
/** The conjunction `cs` with the instance names `decls` (name, entity, quantifier) quantified around it, first one outermost. */
const conditions = (b: Builder, title: string, decls: Decl[], ...cs: Expr[]) => {
  const body = cs.length === 1 ? cs[0] : and(...cs)
  b.set(hazardTitled(b, title), { when: decls.reduceRight((e, [name, entity, q = 'some']) => quant(q, name, entity, e), body) })
}
type Decl = [name: string, entity: Id<'entity'>, q?: Quantifier]

const isIn = (v: Id<'variable'>, set: string[], ...at: string[]): Expr => oneOf(variable(v, ...at), ...set)
const notIn = (v: Id<'variable'>, set: string[], ...at: string[]): Expr => not(isIn(v, set, ...at))
const above = (v: Id<'variable'>, n: number, ...at: string[]): Expr => gt(variable(v, ...at), num(n))
const outside = (v: Id<'variable'>, lo: number, hi: number, ...at: string[]): Expr => not(between(variable(v, ...at), num(lo), num(hi)))
/** `variable op other`, both read at the instances `at` (same names for both). */
const cmp = (v: Id<'variable'>, op: CmpOp, other: Id<'variable'>, ...at: string[]): Expr => cmpE(op, variable(v, ...at), variable(other, ...at))

const REGIONS = ['head', 'neck', 'thorax', 'abdomen', 'pelvis', 'limbs']

function nuclear(b: Builder) {
  const reactor = b.entity('Reactor core')
  const material = b.entity('Radioactive material', { many: true })
  const equipment = b.entity('Plant equipment', { many: true })
  const temp = b.range(reactor, 'temperature', '°C', { max: 3000 })
  const tmax = b.range(reactor, 'maximum safe temperature', '°C', { max: 3000, definition: 'Limit above which fuel or core structures are damaged.' })
  const state = b.enumeration(reactor, 'operating state', ['operating', 'shut down'])
  const needed = b.boolean(reactor, 'shutdown required', { definition: 'A condition of the plant (safety demand) requires the reactor to be shut down.' })
  const where = b.enumeration(material, 'location', ['inside containment', 'outside containment'])
  const util = b.range(equipment, 'utilization', '%', { max: 300, definition: 'Load as a percentage of the rated limit (temperature, pressure, flow, speed, ...).' })
  conditions(b, 'Release', [['rm1', material]], is(where, 'outside containment', 'rm1'))
  conditions(b, 'Reactor temperature', [], cmp(temp, '>', tmax))
  conditions(b, 'Equipment operated', [['eq1', equipment]], above(util, 100, 'eq1'))
  conditions(b, 'Reactor shut down', [], is(state, 'shut down'), is(needed, 'false'))
}

function aircraft(b: Builder) {
  const ac = b.entity('Aircraft', { many: true })
  const person = b.entity('Person', { many: true })
  const terrain = b.entity('Terrain or obstacle', { many: true })
  const area = b.entity('Movement area', { many: true, description: 'Designated taxiway, runway or apron.' })
  const obj = b.entity('Ground object', { many: true, description: 'Other aircraft, vehicles, buildings, people on the ground.' })
  const near = b.relationship('flies near', ac, ac, '*', '*')
  const hsep = b.range(near, 'horizontal separation', 'NM')
  const vsep = b.range(near, 'vertical separation', 'ft')
  const hreq = b.range(near, 'required horizontal separation', 'NM', { definition: 'Minimum standard for the airspace and aircraft pair.' })
  const vreq = b.range(near, 'required vertical separation', 'ft')
  const over = b.relationship('flies over', ac, terrain, '*', '*')
  const clearance = b.range(over, 'clearance', 'ft')
  const minClear = b.range(over, 'minimum safe clearance', 'ft')
  const control = b.enumeration(ac, 'control', ['controlled', 'lost'], { definition: 'Aircraft follows the intended trajectory within its flight envelope.' })
  const phase = b.enumeration(ac, 'flight phase', ['ground', 'takeoff', 'climb', 'cruise', 'descent', 'approach', 'landing'])
  const load = b.range(ac, 'structural load', '%', { max: 300, definition: 'Percentage of the design limit load.' })
  const fire = b.boolean(ac, 'fire in airframe')
  const damage = b.boolean(ac, 'structural damage')
  const integrity = b.enumeration(ac, 'airframe integrity', ['intact', 'lost'])
  refined(b, integrity, [['lost', or(above(load, 100), is(fire, 'true'), is(damage, 'true'))]], 'intact')
  const alt = b.range(ac, 'cabin pressure altitude', 'ft', { max: 50000 })
  const smoke = b.boolean(ac, 'smoke or toxic fumes in cabin')
  const ctemp = b.range(ac, 'cabin temperature', '°C', { min: -50, max: 100 })
  const cabin = b.enumeration(ac, 'cabin air', ['safe', 'harmful'])
  refined(b, cabin, [['harmful', or(above(alt, 10000), is(smoke, 'true'), outside(ctemp, 5, 40))]], 'safe')
  const aboard = b.relationship('is aboard', person, ac, '*', '1')
  const onArea = b.relationship('carries', area, ac, '*', '*')
  const tooClose = b.relationship('is close to', ac, obj, '*', '*')
  const dist = b.range(tooClose, 'distance', 'm')
  const minDist = b.range(tooClose, 'minimum safe distance', 'm', { definition: 'Depends on aircraft size and the object (wingspan, speed, ...).' })
  conditions(b, 'Aircraft violate', [['ac1', ac], ['ac2', ac]],
    is(b.predicate(near), 'true', 'ac1', 'ac2'),
    cmp(hsep, '<', hreq, 'ac1', 'ac2'),
    cmp(vsep, '<', vreq, 'ac1', 'ac2'))
  conditions(b, 'Controlled flight', [['ac3', ac], ['te1', terrain]],
    is(b.predicate(over), 'true', 'ac3', 'te1'),
    cmp(clearance, '<', minClear, 'ac3', 'te1'),
    is(control, 'controlled', 'ac3'),
    notIn(phase, ['ground', 'landing'], 'ac3'))
  conditions(b, 'Loss of aircraft control', [['ac4', ac]], isNot(phase, 'ground', 'ac4'), is(control, 'lost', 'ac4'))
  conditions(b, 'Aircraft airframe', [['ac8', ac]], is(integrity, 'lost', 'ac8'))
  conditions(b, 'Aircraft environment', [['pe1', person], ['ac5', ac]],
    is(b.predicate(aboard), 'true', 'pe1', 'ac5'),
    is(cabin, 'harmful', 'ac5'))
  conditions(b, 'Aircraft departs', [['ac6', ac], ['ar1', area, 'none']],
    is(phase, 'ground', 'ac6'),
    is(b.predicate(onArea), 'true', 'ar1', 'ac6'))
  conditions(b, 'Aircraft comes too close', [['ac7', ac], ['ob1', obj]],
    is(phase, 'ground', 'ac7'),
    is(b.predicate(tooClose), 'true', 'ac7', 'ob1'),
    cmp(dist, '<', minDist, 'ac7', 'ob1'))
}

function radiation(b: Builder) {
  const beam = b.entity('Radiation beam')
  const patient = b.entity('Patient', { many: true })
  const nonpatient = b.entity('Nonpatient', { many: true, description: 'Staff, visitors, other patients.' })
  const equipment = b.entity('Treatment equipment', { many: true })
  const person = b.entity('Person', { many: true, description: 'Patient or nonpatient.' })
  const mover = b.entity('Moving equipment part', { many: true, description: 'Gantry, couch, collimator, ...' })
  const irradiates = b.relationship('irradiates', beam, patient, '1', '*')
  const dose = b.range(patient, 'delivered dose', 'Gy', { max: 100 })
  const rx = b.range(patient, 'prescribed dose', 'Gy', { max: 100 })
  const site = b.enumeration(patient, 'irradiated site', REGIONS)
  const target = b.enumeration(patient, 'target site', REGIONS, { definition: 'Body region named in the treatment plan.' })
  const scheduled = b.boolean(patient, 'is the scheduled patient', { definition: 'The patient the current treatment plan was made for.' })
  const exposes = b.relationship('irradiates', beam, nonpatient, '1', '*')
  const stress = b.range(equipment, 'utilization', '%', { max: 300, definition: 'Load as a percentage of the rated limit.' })
  const approach = b.relationship('is near', mover, person, '*', '*')
  const gap = b.range(approach, 'distance', 'cm')
  const minGap = b.range(approach, 'minimum safe distance', 'cm')
  const motion = b.enumeration(mover, 'motion', ['stationary', 'moving'])
  const sameDose = (op: '=' | '≠') => cmp(dose, op, rx, 'pa1')
  const sameSite = (op: '=' | '≠') => cmp(site, op, target, 'pa1')
  const irradiated = is(b.predicate(irradiates), 'true', '', 'pa1')
  const pt: Decl[] = [['pa1', patient]]
  conditions(b, 'Right patient, right dose', pt, irradiated, is(scheduled, 'true', 'pa1'), sameDose('='), sameSite('≠'))
  conditions(b, 'Right patient, wrong dose, right', pt, irradiated, is(scheduled, 'true', 'pa1'), sameDose('≠'), sameSite('='))
  conditions(b, 'Right patient, wrong dose, wrong', pt, irradiated, is(scheduled, 'true', 'pa1'), sameDose('≠'), sameSite('≠'))
  conditions(b, 'Wrong patient', pt, irradiated, is(scheduled, 'false', 'pa1'))
  conditions(b, 'A nonpatient', [['np1', nonpatient]], is(b.predicate(exposes), 'true', '', 'np1'))
  conditions(b, 'Equipment is subject', [['eq1', equipment]], above(stress, 100, 'eq1'))
  conditions(b, 'Persons are subjected', [['mp1', mover], ['pr1', person]],
    is(motion, 'moving', 'mp1'),
    is(b.predicate(approach), 'true', 'mp1', 'pr1'),
    cmp(gap, '<', minGap, 'mp1', 'pr1'))
}

function military(b: Builder) {
  const ac = b.entity('Own aircraft')
  const obj = b.entity('Object', { many: true, description: 'Fixed or moving: terrain, buildings, other aircraft, vehicles.' })
  const ord = b.entity('Ordnance', { many: true, description: 'Weapons and stores carried by the aircraft.' })
  const asset = b.entity('Protected asset', { many: true, description: 'Friendly forces, civilians and protected property.' })
  const near = b.relationship('is near', ac, obj, '0..1', '*')
  const sep = b.range(near, 'separation', 'm')
  const minSep = b.range(near, 'minimum separation', 'm', { definition: 'Depends on the object type and the flight rules.' })
  const control = b.enumeration(ac, 'control', ['controlled', 'lost'])
  const load = b.range(ac, 'structural load', '%', { max: 300, definition: 'Percentage of the design limit load.' })
  const fire = b.boolean(ac, 'fire in airframe')
  const damage = b.boolean(ac, 'structural damage')
  const integrity = b.enumeration(ac, 'airframe integrity', ['intact', 'lost'])
  refined(b, integrity, [['lost', or(above(load, 100), is(fire, 'true'), is(damage, 'true'))]], 'intact')
  const detCmd = b.enumeration(ord, 'detonation command', ['not commanded', 'commanded'])
  const det = b.enumeration(ord, 'detonation', ['intact', 'detonated'])
  const launchCmd = b.enumeration(ord, 'launch command', ['not commanded', 'commanded'])
  const launch = b.enumeration(ord, 'launch state', ['on aircraft', 'launched'])
  const status = b.enumeration(asset, 'status', ['friendly forces', 'civilians', 'civilian property', 'legitimate target'])
  const lethal = b.relationship('detonates within lethal radius of', ord, asset, '*', '*')
  conditions(b, 'Violation of minimum', [['ob1', obj]], is(b.predicate(near), 'true', '', 'ob1'), cmp(sep, '<', minSep, '', 'ob1'))
  conditions(b, 'Inability to control', [], is(control, 'lost'))
  conditions(b, 'Loss of airframe', [], is(integrity, 'lost'))
  conditions(b, 'Uncommanded detonation', [['or1', ord]], is(det, 'detonated', 'or1'), is(detCmd, 'not commanded', 'or1'))
  conditions(b, 'Uncommanded launch', [['or2', ord]], is(launch, 'launched', 'or2'), is(launchCmd, 'not commanded', 'or2'))
  conditions(b, 'Collateral damage', [['or3', ord], ['pa1', asset]],
    is(b.predicate(lethal), 'true', 'or3', 'pa1'),
    isNot(status, 'legitimate target', 'pa1'),
    is(det, 'detonated', 'or3'))
  conditions(b, 'Non-deployment', [['or4', ord]], is(launchCmd, 'commanded', 'or4'), is(launch, 'on aircraft', 'or4'))
}

function automotive(b: Builder) {
  const veh = b.entity('Vehicle')
  const obj = b.entity('Nearby object', { many: true, description: 'Other vehicles, pedestrians, cyclists, fixed objects.' })
  const region = b.entity('Region', { many: true, description: 'Areas of the road environment.' })
  const occupant = b.entity('Occupant', { many: true })
  const door = b.entity('Door', { many: true })
  const near = b.relationship('is near', veh, obj, '0..1', '*')
  const dist = b.range(near, 'distance', 'm')
  const safe = b.range(near, 'safe distance', 'm', { definition: 'Depends on speed, relative speed, road friction and the type of object.' })
  const inside = b.relationship('is in', veh, region, '1', '*')
  const danger = b.enumeration(region, 'danger', ['safe', 'dangerous'], { definition: 'Opposing lane, railway crossing, pedestrian zone, construction site, ...' })
  const speed = b.range(veh, 'speed', 'm/s', { max: 100 })
  const safeSpeed = b.range(veh, 'maximum safe speed', 'm/s', { max: 100, definition: 'Depends on friction, curvature, visibility, traffic.' })
  const lat = b.range(veh, 'lateral acceleration', 'm/s²', { max: 20 })
  const latMax = b.range(veh, 'maximum safe lateral acceleration', 'm/s²', { max: 20 })
  const lon = b.range(veh, 'longitudinal acceleration', 'm/s²', { max: 20 })
  const lonMax = b.range(veh, 'maximum safe longitudinal acceleration', 'm/s²', { max: 20 })
  const envelope = b.enumeration(veh, 'operating envelope', ['within', 'exceeded'])
  refined(b, envelope, [['exceeded', or(cmp(speed, '>', safeSpeed), cmp(lat, '>', latMax), cmp(lon, '>', lonMax))]], 'within')
  const fire = b.boolean(veh, 'fire in vehicle')
  const temp = b.range(veh, 'cabin temperature', '°C', { min: -50, max: 100 })
  const exit = b.boolean(veh, 'occupants can escape')
  const closing = b.relationship('closes on', door, occupant, '*', '*')
  const exposure = b.enumeration(occupant, 'exposure', ['harmless', 'harmful'])
  refined(b, exposure, [['harmful', or(is(fire, 'true'), outside(temp, 5, 40), is(exit, 'false'), quant('some', 'd', door, is(b.predicate(closing), 'true', 'd', 'this')))]], 'harmless')
  conditions(b, 'Vehicle does not maintain', [['no1', obj]], is(b.predicate(near), 'true', '', 'no1'), cmp(dist, '<', safe, '', 'no1'))
  conditions(b, 'Vehicle enters', [['re1', region]], is(b.predicate(inside), 'true', '', 're1'), is(danger, 'dangerous', 're1'))
  conditions(b, 'Vehicle exceeds', [], is(envelope, 'exceeded'))
  conditions(b, 'Vehicle occupants', [['oc1', occupant]], is(exposure, 'harmful', 'oc1'))
}

const FORMALIZERS: Record<string, (b: Builder) => void> = { 'hb-nuclear': nuclear, 'hb-aircraft': aircraft, 'hb-radiation': radiation, 'hb-military': military, 'hb-automotive': automotive }
export const FORMALIZED_HAZARD_EXAMPLES = Object.keys(FORMALIZERS)

/** The hazard-only Handbook example `id` with a domain model and conditions on its leaf hazards (pure; `p` is the unformalized example). */
export function formalizeHazardExample(id: string, p: Project): Project {
  const f = FORMALIZERS[id]
  if (!f) throw new Error(`no formalization for ${id}`)
  const b = projectBuilder({}, { from: p })
  f(b)
  return b.project
}

