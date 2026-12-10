import { typeSpec } from '../../types/typeSpec'
import { defineType } from '../../domain/namedTypes'
import { projectBuilder } from '../builder/build'
import { itemsOfKind } from '../../project/tree'
import { mention } from '../../base/mention'
import { varsOf } from '../../lang/literals'
import { and, cmp, eq, every, inWords, is, isNot, num, oneOf, or, param, primed, some, val, variable } from '../../expr/build'
import type { CmpOp, Expr } from '../../expr/ast'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'



/**
 * Formalization of the Handbook examples `hb-crew` (Table C.3) and `hb-bscu` (Table C.4): domain model, hazard conditions,
 * UCA contexts (conditions + the free-text remainder in `context`) and the controller's beliefs. Pure; items are found by title / wording.
 * Gaps (what could not be said) are listed in docs/formalize-crew-bscu.md.
 */
export function formalizeCrewBscu(id: 'hb-crew' | 'hb-bscu', p: Project): Project {
  const b = projectBuilder({}, { from: p })

  // ---- domain model -------------------------------------------------------------------------------------------------
  const aircraft = b.entity('Aircraft', { description: 'The aircraft being braked (one instance).' })
  const wbs = b.entity('Wheel braking system', { parent: aircraft, description: 'WBS: BSCU, autobrake, anti-skid and the alternate (manual) braking path.' })
  const wheel = b.entity('Wheel', { parent: aircraft, many: true, description: 'The braked wheels (main gear), several instances.' })
  const runway = b.entity('Runway', { description: 'The runway or taxiway the aircraft is on (the one in use).' })
  const object = b.entity('Object', { many: true, description: 'Other objects on the ground: aircraft, vehicles, buildings, people.' })

  const phase = b.enumeration(aircraft, 'Flight phase', ['approach', 'landing roll', 'taxi', 'lined up for takeoff', 'takeoff roll', 'rejected takeoff', 'climb-out'], { definition: 'approach: airborne before touchdown; landing roll: from touchdown until safe taxi speed; takeoff roll: normal takeoff run; rejected takeoff (RTO): takeoff aborted; climb-out: airborne after takeoff. States, not events: "touchdown", "RTO requested" are transitions between them.' })
  const speed = b.range(aircraft, 'Ground speed', 'kt')
  const accel = b.range(aircraft, 'Acceleration', 'm/s²', { min: null, definition: 'Longitudinal acceleration (negative = deceleration).' })
  const v1 = b.boolean(aircraft, 'V1 passed', { definition: 'Ground speed has reached V1, the takeoff decision speed.' })
  const taxiSpeed = b.boolean(aircraft, 'Safe taxi speed reached', { definition: 'Ground speed is at or below the safe taxi speed (TBD: no value in the Handbook).' })
  const thrust = b.enumeration(aircraft, 'Thrust mode', ['idle', 'normal', 'TOGA'], { definition: 'TOGA: take-off / go-around thrust.' })
  const location = b.enumeration(aircraft, 'Location', ['airborne', 'runway', 'active taxiway', 'clear of runway and taxiway'])
  const gear = b.enumeration(aircraft, 'Landing gear', ['extended', 'retracting', 'retracted'])
  const decelOk = b.boolean(aircraft, 'Deceleration sufficient', { definition: 'Deceleration suffices to stop the aircraft before it comes too close to other objects, given speed, distance, weight and runway condition. Derived quantity; no thresholds.' })
  const accelOk = b.boolean(aircraft, 'Acceleration sufficient', { definition: 'Acceleration suffices to reach V1 / rotation speed within the available runway.' })
  const brakeSym = b.boolean(aircraft, 'Braking symmetric', { definition: 'Left and right brake forces are equal within tolerance.' })
  const accSym = b.boolean(aircraft, 'Acceleration symmetric', { definition: 'No yawing moment from asymmetric thrust or braking drag.' })
  const force = b.range(wheel, 'Brake force', '%', { max: 100 })
  const rotating = b.boolean(wheel, 'Wheel rotating')
  const bscu = b.enumeration(wbs, 'BSCU power', ['on', 'off'])
  const behaviour = b.enumeration(wbs, 'WBS behavior', ['normal', 'abnormal'], { definition: 'Abnormal: e.g. loss of braking, unexpected braking, failure indications.' })
  const setting = b.enumeration(wbs, 'Autobrake setting', ['disarmed', 'low', 'medium', 'high', 'maximum'], { definition: 'Armed = any setting except disarmed.' })
  const abNeeded = b.boolean(wbs, 'Autobrake needed', { definition: 'Autobrake is, or is about to be, used: selected for landing (spoilers about to deploy) or for a takeoff that may be rejected.' })
  const asNeeded = b.boolean(wbs, 'Anti-skid needed', { definition: 'Anti-skid is, or will be, needed: slippery runway or high braking demand.' })
  const nbNeeded = b.boolean(wbs, 'Normal braking mode needed')
  const surface = b.enumeration(runway, 'Surface condition', ['dry', 'wet', 'contaminated'])
  // named conditions: abbreviations over the lower-level "needed" variables, only used in UCA contexts
  const def = (title: string, description: string, body: Expr): Expr => ({ k: 'call', def: b.definition(title, { description, params: [], body }), args: [] })
  const bscuNeeded = def('BSCU function needed', 'Autobrake or Anti-skid behavior is needed.', or(c(abNeeded, 'true'), c(asNeeded, 'true')))
  const brakingNeeded = def('Braking function needed', 'Normal braking mode, Autobrake or Anti-skid is to be used.', or(c(nbNeeded, 'true'), c(abNeeded, 'true'), c(asNeeded, 'true')))
  b.set(brakeSym, { definition: `Left and right brake forces (${mention(force)}) are equal within tolerance. Abstraction; two wheels' values cannot be compared in a condition.` })

  const tooClose = b.relationship('is too close to', aircraft, object, '1', '*')
  const collide = b.relationship('would collide with', aircraft, object, '1', '*')
  const closeV = b.predicate(tooClose)
  const collideV = b.predicate(collide)
  b.set(closeV, { definition: 'Clearance to the object is below the minimum separation (TBD).' })
  b.set(collideV, { definition: 'The aircraft would reach the object if braking stayed as it is.' })

  // ---- operations (what the actions do to the world; preconditions say when possible, not when safe) ----------------------
  b.update((p) => defineType(p, 'range', 'Brake force', { min: 0, max: 100, unit: '%' }))
  const opArm = b.operation('Arm autobrake', { pre: is(setting, 'disarmed'), post: [oneOf(primed(setting), 'low', 'medium', 'high', 'maximum')] })
  const opDisarm = b.operation('Disarm autobrake', { pre: isNot(setting, 'disarmed'), post: [eq(primed(setting), val('disarmed'))] })
  const opOff = b.operation('Power off BSCU', { pre: is(bscu, 'on'), post: [eq(primed(bscu), val('off'))] })
  const opOn = b.operation('Power on BSCU', { pre: is(bscu, 'off'), post: [eq(primed(bscu), val('on'))] })
  const opBrake = b.operation('Apply brakes', { params: [{ name: 'force', entity: '' as Id, data: typeSpec({ type: 'range', states: [], min: 0, max: 100, unit: '%', rangeType: 'Brake force' }) }], post: [every('w', wheel, eq(primed(force, 'w'), param('force')))] })
  b.operation('Touch down', { pre: is(phase, 'approach'), post: [eq(primed(phase), val('landing roll')), eq(primed(location), val('runway'))], spontaneous: true })
  b.operation('Reach V1', { pre: is(v1, 'false'), post: [eq(primed(v1), val('true'))], spontaneous: true })
  b.operation('Reach safe taxi speed', { pre: is(taxiSpeed, 'false'), post: [eq(primed(taxiSpeed), val('true'))], spontaneous: true })
  // changes of the surroundings nobody commands: the aircraft moves toward or away from an object, an object gets into or out of its way
  const oP = [{ name: 'o', entity: object }], moving = cmp('>', variable(speed), num(0))
  b.operation('Aircraft closes in on an object', { params: oP, pre: and(moving, is(closeV, 'false', '', 'o')), post: [eq(primed(closeV, '', 'o'), val('true'))], spontaneous: true })
  b.operation('Aircraft moves clear of an object', { params: oP, pre: is(closeV, 'true', '', 'o'), post: [eq(primed(closeV, '', 'o'), val('false'))], spontaneous: true })
  b.operation('Object gets in the aircraft\'s way', { params: oP, pre: and(moving, is(collideV, 'false', '', 'o')), post: [eq(primed(collideV, '', 'o'), val('true'))], spontaneous: true })
  b.operation('Object clears the aircraft\'s way', { params: oP, pre: is(collideV, 'true', '', 'o'), post: [eq(primed(collideV, '', 'o'), val('false'))], spontaneous: true })

  // ---- conditions ---------------------------------------------------------------------------------------------------
  const decel = ['landing roll', 'rejected takeoff', 'taxi']
  const takeoff = ['lined up for takeoff', 'takeoff roll']
  const words = inWords
  /** One instance `name` of `entity` that all of `cs` hold for. */
  const W = (name: string, entity: Id<'entity'>, ...cs: Expr[]): Expr[] => [some(name, entity, cs.length > 1 ? and(...cs) : cs[0])]
  const hazardConds: Record<string, Expr[]> = {
    'Aircraft comes too close to other objects on the ground': W('o1', object, c(closeV, 'true', '=', '', 'o1')),
    'Deceleration is insufficient upon landing, rejected takeoff, or during taxiing': [inn(phase, ...decel), c(decelOk, 'false')],
    'Asymmetric deceleration maneuvers aircraft toward other objects': W('w1', wheel, c(force, '0', '>', 'w1'), c(brakeSym, 'false')),
    'Deceleration occurs after V1 point during takeoff': W('w1', wheel, c(v1, 'true'), inn(phase, 'takeoff roll', 'rejected takeoff'), c(force, '0', '>', 'w1')),
    'Excessive acceleration provided while taxiing': [c(phase, 'taxi'), words(`${mention(accel)} exceeds the limit for taxiing (TBD)`)],
    'Asymmetric acceleration maneuvers aircraft toward other objects': [c(accSym, 'false'), inn(phase, 'taxi', 'takeoff roll')],
    'Acceleration is insufficient during takeoff': [c(phase, 'takeoff roll'), c(accelOk, 'false')],
  }

  // key: a distinctive part of the Handbook wording; value: conditions; the rest of the wording goes to `context`
  const crew: [string, Expr[], string][] = [
    ['does not provide manual braking during landing', [inn(phase, ...decel), c(decelOk, 'false')], 'Autobrake is not providing braking or is providing insufficient braking'],
    ['insufficient pedal pressure', [inn(phase, ...decel)], 'the pedal pressure is insufficient (TBD)'],
    ['excessive pedal pressure', [c(phase, 'landing roll')], 'the pedal pressure is excessive'],
    ['during normal takeoff', [c(phase, 'takeoff roll')], ''],
    ['before touchdown', [c(phase, 'approach')], ''],
    ['manual braking too late', W('o1', object, inn(phase, ...decel), c(collideV, 'true', '=', '', 'o1')), 'it is already later than TBD to avoid the collision'],
    ['before safe taxi speed', [c(taxiSpeed, 'false'), inn(phase, 'landing roll', 'rejected takeoff')], ''],
    ['manual braking too long', [c(speed, '0'), inn(location, 'runway', 'active taxiway')], ''],
    ['arm Autobrake before landing', [c(phase, 'approach'), c(setting, 'disarmed')], ''],
    ['arm Autobrake prior to takeoff', [inn(phase, 'taxi', 'lined up for takeoff'), c(setting, 'disarmed')], ''],
    ['to maximum level during takeoff', [inn(phase, ...takeoff)], 'the level armed is below maximum'],
    ['too high of a deceleration rate', [c(phase, 'approach'), inn(surface, 'wet', 'contaminated')], 'the deceleration rate armed is too high for the runway condition'],
    ['arm command too late', [c(phase, 'approach'), c(setting, 'disarmed')], 'less than TBD seconds remain before touchdown'],
    ['disarm Autobrake during TOGA', [c(thrust, 'TOGA'), c(setting, 'disarmed', '≠')], ''],
    ['disarms Autobrake during landing or RTO', [inn(phase, 'landing roll', 'rejected takeoff'), c(setting, 'disarmed', '≠')], ''],
    ['disarms Autobrake more than TBD', [c(setting, 'disarmed', '≠')], 'more than TBD seconds have passed since (a) the descent rate exceeded TBD fps, (b) visibility dropped below TBD ft, (c) etc.'],
    ['does not power off BSCU in the event', [c(bscu, 'on'), c(behaviour, 'abnormal')], ''],
    ['when Autobraking is needed and WBS', [c(bscu, 'on'), c(abNeeded, 'true'), c(behaviour, 'normal')], ''],
    ['when Autobrake is needed (or about', [c(bscu, 'on'), c(abNeeded, 'true'), c(behaviour, 'normal')], ''],
    ['Anti-Skid functionality is needed', [c(bscu, 'on'), c(asNeeded, 'true'), c(behaviour, 'normal')], ''],
    ['powers off BSCU too late', [c(bscu, 'on'), c(behaviour, 'abnormal')], 'more than TBD seconds have passed since the abnormal behavior started'],
    ['powers off BSCU too early', [c(bscu, 'on'), bscuNeeded], 'Autobrake or Anti-Skid behavior is not yet completed'],
    ['does not power on BSCU', [c(bscu, 'off'), brakingNeeded, c(behaviour, 'normal')], ''],
    ['powers on BSCU too late', [c(bscu, 'off'), brakingNeeded, c(behaviour, 'normal')], 'more than TBD seconds have passed since the function was needed'],
  ]
  const bs: [string, Expr[], string][] = [
    ['during RTO to V1', [c(phase, 'rejected takeoff'), c(v1, 'false')], ''],
    ['during landing roll when BSCU is armed', [c(phase, 'landing roll'), c(setting, 'disarmed', '≠')], ''],
    ['after takeoff', W('w1', wheel, c(phase, 'climb-out'), c(gear, 'retracted', '≠'), c(rotating, 'true', '=', 'w1')), ''],
    ['excessive Braking commands', [c(phase, 'landing roll')], 'the braking level is excessive (TBD)'],
    ['inappropriately during takeoff', [c(phase, 'takeoff roll')], ''],
    ['insufficient level', [c(phase, 'landing roll')], 'the braking level is insufficient (TBD)'],
    ['Braking command before touchdown', [c(phase, 'approach')], ''],
    ['seconds after touchdown', [c(phase, 'landing roll'), c(setting, 'disarmed', '≠')], 'more than TBD seconds have passed since touchdown'],
    ['before wheels have left ground', [c(phase, 'takeoff roll')], 'RTO has not been requested'],
    ['seconds after V1 during rejected takeoff', [c(phase, 'rejected takeoff'), c(v1, 'true')], 'more than TBD seconds have passed since V1'],
    ['before TBD taxi speed attained', [c(phase, 'landing roll'), c(taxiSpeed, 'false')], ''],
    ['too long (more than TBD seconds)', [c(phase, 'landing roll'), c(speed, '0'), c(location, 'runway')], 'the braking has lasted more than TBD seconds'],
    ['tire lock until', W('w1', wheel, c(phase, 'approach'), c(force, '0', '>', 'w1')), 'the braking continues until less than TBD seconds before touchdown'],
  ]

  // ---- apply --------------------------------------------------------------------------------------------------------
  for (const h of itemsOfKind(b.project, 'hazard')) {
    const conds = hazardConds[h.title]
    if (!conds) continue
    b.set(h.id, { when: all(conds), variables: [...new Set(varsOf(all(conds)))] })
  }
  const ctrl = itemsOfKind(b.project, 'node').find((n) => n.role === 'controller')!.id
  const table = id === 'hb-crew' ? crew : bs
  const affects: Record<string, Id<'variable'>[]> = { 'Manual braking via brake pedals': [force], 'Arm autobrake': [setting], 'Disarm autobrake': [setting], 'Power off BSCU': [bscu], 'Power on BSCU': [bscu], 'Brake command': [force] }
  for (const ca of itemsOfKind(b.project, 'ca')) if (affects[ca.title]) b.set(ca.id, { affects: affects[ca.title] })
  const realizes: Record<string, Id<'operation'>> = { 'Manual braking via brake pedals': opBrake, 'Brake command': opBrake, 'Arm autobrake': opArm, 'Disarm autobrake': opDisarm, 'Power off BSCU': opOff, 'Power on BSCU': opOn }
  for (const ca of itemsOfKind(b.project, 'ca')) if (realizes[ca.title]) b.set(ca.id, { operation: realizes[ca.title] })
  for (const u of itemsOfKind(b.project, 'uca')) {
    const row = table.find(([key]) => u.override.includes(key))
    if (!row) continue
    const [, conds, context] = row
    b.set(u.id, { when: all(conds), context, override: '', description: `Handbook wording: ${u.override}` })
    for (const v of new Set(varsOf(all(conds)))) b.belief(ctrl, v)
  }
  return b.project
}

const all = (cs: Expr[]): Expr => (cs.length > 1 ? and(...cs) : cs[0])
/** `variable op state` (a number for `<`/`>`), read at the instances `at`. */
function c(v: Id<'variable'>, state: string, op: '=' | '≠' | CmpOp = '=', ...at: string[]): Expr { return op === '=' ? is(v, state, ...at) : op === '≠' ? isNot(v, state, ...at) : cmp(op, variable(v, ...at), num(state)) }
const inn = (v: Id<'variable'>, ...set: string[]): Expr => oneOf(variable(v), ...set)


