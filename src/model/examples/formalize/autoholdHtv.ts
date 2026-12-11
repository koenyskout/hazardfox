import { typeSpec } from '../../types/typeSpec'
import { type Builder, projectBuilder } from '../builder/build'
import { itemsOfKind } from '../../project/tree'
import { defineType } from '../../domain/namedTypes'
import { varsOf } from '../../lang/literals'
import { add as addE, and, cmp as cmpE, eq as eqE, gt, is, isNot, ite, num, param, primed, since, some, val, variable } from '../../expr/build'
import type { CmpOp, Expr } from '../../expr/ast'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'



/**
 * Formalizes the Handbook examples hb-autohold (Auto-Hold, Table C.1) and hb-htv (H-II Transfer Vehicle, Table C.2):
 * a domain model, hazard conditions, UCA contexts as conditions (the Handbook sentence replaced by the generated one,
 * the remainder that cannot be formal kept in `context`) and the controller's beliefs. See docs/formalize-autohold-htv.md.
 * Pure; finds the existing items by title. Returns the project unchanged if it already has variables.
 */
export function formalizeAutoholdHtv(id: 'hb-autohold' | 'hb-htv', p: Project): Project {
  if (itemsOfKind(p, 'variable').length) return p
  return id === 'hb-autohold' ? autohold(p) : htv(p)
}

/** Handbook-specific helpers over a builder. */
function kit(b: Builder) {
  /** UCA lookup by the Handbook sentence, rewritten with formal conditions; the sentence is kept in the notes. */
  const uca = (text: string, conditions: Expr[], context = '', hazards?: Id<'hazard'>[]) => {
    const u = itemsOfKind(b.project, 'uca').find((x) => x.override === text)
    if (!u) throw new Error(`UCA "${text}" not found`)
    b.set(u.id, { when: conditions.length > 1 ? and(...conditions) : conditions[0] ?? null, context, override: '', notes: `Handbook: ${text}`, ...(hazards ? { hazards } : {}) })
  }
  const eq = (v: Id<'variable'>, s: string) => is(v, s)
  const ne = (v: Id<'variable'>, s: string) => isNot(v, s)
  const cmp = (v: Id<'variable'>, op: CmpOp, other: Id<'variable'>): Expr => cmpE(op, variable(v), variable(other))
  return { uca, eq, ne, cmp }
}

/** Beliefs of the issuing controller about every world variable its UCA contexts mention. */
function believe(b: Builder) {
  for (const u of itemsOfKind(b.project, 'uca')) {
    const ca = b.project.items[u.ca]
    if (ca?.kind !== 'ca') continue
    for (const v of varsOf(u.when)) {
      const w = b.project.items[v]
      if (w?.kind === 'variable' && w.layer === 'domain') b.belief(ca.from, v)
    }
  }
}

function autohold(p: Project): Project {
  const b = projectBuilder({}, { from: p })
  const { uca, eq, ne, cmp } = kit(b)

  // --- domain model -----------------------------------------------------------------------------------------
  const vehicle = b.entity('Vehicle', { description: 'The ego vehicle with Auto-Hold.' })
  const brakes = b.entity('Braking system', { parent: vehicle })
  const drive = b.entity('Propulsion system', { parent: vehicle })
  const driver = b.entity('Driver')
  const object = b.entity('Nearby object', { many: true, description: 'Other vehicles, pedestrians, obstacles around the vehicle.' })
  const area = b.entity('Region', { many: true, description: 'Areas the vehicle can be in (road, intersection, crossing, lane of oncoming traffic, ...).' })

  const wheelSpeed = b.range(vehicle, 'Wheel speed', 'km/h')
  const motion = b.enumeration(vehicle, 'Motion', ['stopped', 'moving'], {
    definition: 'The vehicle is moving when its wheel speed exceeds zero.',
    rules: [{ state: 'moving', when: gt(variable(wheelSpeed), num(0)) }], otherwise: 'stopped',
  })
  const timeAtRest = b.range(vehicle, 'Time at rest', 's', { definition: 'Time since the vehicle came to rest (a timer; zero while moving).' })
  const slipping = b.boolean(vehicle, 'Slipping', { definition: 'The vehicle moves (rolls) although the brakes hold, e.g. on a steep or slippery slope.' })
  const slipTime = b.range(vehicle, 'Time slipping', 's', { definition: 'Time since the vehicle started slipping (a timer).' })
  const safeDistance = b.range(vehicle, 'Safe distance', 'm', { definition: 'Distance to other objects below which the situation is unsafe; depends on speed and surroundings (not derived here).' })
  const incline = b.range(vehicle, 'Inclination', 'deg', { min: -30, max: 30 })
  const accel = b.enumeration(driver, 'Accelerator pedal', ['released', 'applied'])
  const brakePedal = b.enumeration(driver, 'Brake pedal', ['released', 'applied'])
  const present = b.boolean(driver, 'Present', { definition: 'A driver is in the driver seat.' })
  const brakeHold = b.enumeration(brakes, 'Brake hold', ['released', 'holding'])
  const pressure = b.range(brakes, 'Brake pressure', 'bar')
  const maxPressure = b.range(brakes, 'Maximum brake pressure', 'bar', { definition: 'Specified limit of the brake system.' })
  const holdTorque = b.range(brakes, 'Holding torque', 'Nm', { definition: 'Torque at the wheels exerted by the held brakes.' })
  const wheelTorque = b.range(drive, 'Propulsive torque', 'Nm', { definition: 'Torque at the wheels from the engine / drive train.' })
  const torqueNeeded = b.range(vehicle, 'Torque needed to hold', 'Nm', { definition: 'Wheel torque needed to keep the vehicle from rolling back; depends on inclination and mass (not derived here).' })
  const dangerous = b.boolean(area, 'Dangerous', { definition: 'Entering this region is unsafe (e.g. crossing, oncoming lane, a drop).' })
  const near = b.relationship('is near', vehicle, object, '0..1', '*')
  const distance = b.range(near, 'Distance', 'm')
  const locatedIn = b.relationship('is located in', vehicle, area, '0..1', '*')

  // --- control structure ------------------------------------------------------------------------------------
  const node = { ah: b.find('node', 'Auto-Hold (AH) Module'), driver: b.find('node', 'Driver'), vehicle: b.find('node', 'Physical Vehicle'), env: b.find('node', 'Environment & Other Drivers') }
  b.set(node.driver, { entities: [driver] })
  b.set(node.vehicle, { entities: [vehicle, brakes, drive] })
  b.set(node.env, { entities: [object, area] })
  const ahState = b.enumeration(node.ah, 'AH state', ['disabled', 'standby', 'active'], { layer: 'internal', definition: 'disabled: switched off by the driver; standby: enabled, not holding; active: holding the vehicle.' })
  const holdDelay = b.range(node.ah, 'Required time at rest', 's', { layer: 'internal', definition: 'Time the vehicle must be at rest before AH holds (value TBD).' })
  const maxHoldDelay = b.range(node.ah, 'Maximum time to hold', 's', { layer: 'internal', definition: 'Latest time after the vehicle comes to rest by which AH must hold (value TBD).' })
  const maxSlipDelay = b.range(node.ah, 'Maximum time to add pressure', 's', { layer: 'internal', definition: 'Latest time after slipping starts by which AH must add pressure (value TBD).' })

  // --- hazards ----------------------------------------------------------------------------------------------
  const H1 = b.find('hazard', 'Vehicle does not maintain safe distance from nearby objects')
  const H2 = b.find('hazard', 'Vehicle enters dangerous area/region')
  b.set(H1, { variables: [distance, safeDistance], when: some('no1', object, cmpE('<', variable(distance, '', 'no1'), variable(safeDistance))) })
  b.set(H2, { variables: [dangerous, b.predicate(locatedIn)], when: some('ar1', area, and(is(dangerous, 'true', 'ar1'), is(b.predicate(locatedIn), 'true', '', 'ar1'))) })

  // --- UCAs (contexts) --------------------------------------------------------------------------------------
  uca('AH does not provide HOLD when vehicle stops and brake pedal released', [eq(motion, 'stopped'), eq(brakePedal, 'released'), ne(ahState, 'disabled')], 'the vehicle has just stopped')
  uca('AH provides HOLD when driver is applying the accelerator', [eq(accel, 'applied')])
  uca('AH provides HOLD when AH is DISABLED', [eq(ahState, 'disabled')])
  uca('AH provides HOLD when vehicle is moving', [eq(motion, 'moving')])
  uca('AH provides HOLD when driver is not applying brake', [eq(brakePedal, 'released')])
  uca('AH provides HOLD too early before the required time at rest has been met', [eq(motion, 'stopped'), cmp(timeAtRest, '<', holdDelay)])
  uca('AH provides HOLD too late after vehicle stops, begins to roll', [eq(ahState, 'standby'), eq(brakePedal, 'released'), cmp(timeAtRest, '>', maxHoldDelay)], 'the vehicle begins to roll')
  uca('AH does not provide RELEASE when driver applies accelerator pedal', [eq(accel, 'applied'), eq(ahState, 'active')])
  uca('AH provides RELEASE when driver is not applying accelerator', [eq(accel, 'released'), eq(ahState, 'active')])
  uca('AH provides RELEASE too early before there is sufficient wheel torque', [eq(accel, 'applied'), cmp(wheelTorque, '<', torqueNeeded)])
  uca('AH provides RELEASE too late after accelerator applied, engine torque exceeds wheel torque', [eq(accel, 'applied'), cmp(wheelTorque, '>', holdTorque)])
  uca('AH does not provide ADDITIONAL PRESSURE when vehicle is slipping and AH is active', [eq(slipping, 'true'), eq(ahState, 'active')])
  uca('AH provides ADDITIONAL PRESSURE when AH is not active', [ne(ahState, 'active')])
  uca('AH provides ADDITIONAL PRESSURE when brake system specs are exceeded', [cmp(pressure, '>', maxPressure)])
  uca('AH provides ADDITIONAL PRESSURE too late after vehicle is slipping', [eq(slipping, 'true'), eq(ahState, 'active'), cmp(slipTime, '>', maxSlipDelay)])

  // --- operations (what the commands do; preconditions say when possible, not when safe) ----------------------
  b.update((p) => defineType(p, 'range', 'Pressure', { min: 0, max: null, unit: 'bar' }))
  const opHold = b.operation('Hold', { pre: is(brakeHold, 'released'), post: [eqE(primed(brakeHold), val('holding'))] })
  const opRelease = b.operation('Release', { pre: is(brakeHold, 'holding'), post: [eqE(primed(brakeHold), val('released')), eqE(primed(pressure), num(0))] })
  const opPressure = b.operation('Add pressure', { pre: is(brakeHold, 'holding'), post: [eqE(primed(pressure), addE(variable(pressure), param('step')))], params: [{ name: 'step', entity: '' as Id, data: typeSpec({ type: 'range', states: [], min: 0, max: null, unit: 'bar', rangeType: 'Pressure' }) }] })
  const opRest = b.operation('Vehicle comes to rest', { pre: gt(variable(wheelSpeed), num(0)), post: [eqE(primed(wheelSpeed), num(0))], spontaneous: true })
  const opSlip = b.operation('Vehicle starts to slip', { pre: is(slipping, 'false'), post: [eqE(primed(slipping), val('true'))], spontaneous: true })
  // timers are derived from the events (needs numeric step times), not assigned by every operation
  b.set(timeAtRest, { computed: ite(is(motion, 'stopped'), since(opRest), num(0)) })
  b.set(slipTime, { computed: ite(is(slipping, 'true'), since(opSlip), num(0)) })
  b.operation('Driver applies accelerator', { pre: is(accel, 'released'), post: [eqE(primed(accel), val('applied'))], spontaneous: true })
  b.operation('Driver releases accelerator', { pre: is(accel, 'applied'), post: [eqE(primed(accel), val('released'))], spontaneous: true })
  b.operation('Driver applies brake pedal', { pre: is(brakePedal, 'released'), post: [eqE(primed(brakePedal), val('applied'))], spontaneous: true })
  b.operation('Driver releases brake pedal', { pre: is(brakePedal, 'applied'), post: [eqE(primed(brakePedal), val('released'))], spontaneous: true })
  // changes of the surroundings nobody commands: objects come near or move away, the vehicle enters or leaves a region
  const nearV = b.predicate(near), inRegionV = b.predicate(locatedIn)
  const oP = [{ name: 'object', entity: object }], rP = [{ name: 'region', entity: area }]
  b.operation('Object comes near the vehicle', { params: oP, pre: is(nearV, 'false', '', 'object'), post: [eqE(primed(nearV, '', 'object'), val('true'))], spontaneous: true })
  b.operation('Object moves away from the vehicle', { params: oP, pre: is(nearV, 'true', '', 'object'), post: [eqE(primed(nearV, '', 'object'), val('false'))], spontaneous: true })
  b.operation('Vehicle enters a region', { params: rP, pre: and(gt(variable(wheelSpeed), num(0)), is(inRegionV, 'false', '', 'region')), post: [eqE(primed(inRegionV, '', 'region'), val('true'))], spontaneous: true })
  b.operation('Vehicle leaves a region', { params: rP, pre: and(gt(variable(wheelSpeed), num(0)), is(inRegionV, 'true', '', 'region')), post: [eqE(primed(inRegionV, '', 'region'), val('false'))], spontaneous: true })

  // --- signals, beliefs, effects of control actions ---------------------------------------------------------
  const fb = (title: string) => b.find('feedback', title)
  b.signal(fb('Wheel speed'), wheelSpeed)
  b.signal(fb('Accel pos., PRNDL'), accel)
  b.signal(fb('Driver presence, Inclination'), present)
  b.signal(fb('Driver presence, Inclination'), incline)
  believe(b)
  for (const w of [timeAtRest, slipping, slipTime, brakePedal, holdTorque, wheelTorque, torqueNeeded, pressure, maxPressure])
    b.belief(node.ah, w, { definition: 'The Handbook figure shows no feedback for this; AH must obtain or derive it (e.g. internal timer, brake pressure sensor, pedal switch).' })
  b.set(b.find('ca', 'HOLD command'), { affects: [brakeHold], operation: opHold })
  b.set(b.find('ca', 'RELEASE command'), { affects: [brakeHold], operation: opRelease })
  b.set(b.find('ca', 'ADDITIONAL PRESSURE command'), { affects: [pressure], operation: opPressure })
  b.set(b.find('ca', 'Enable/Disable AH, Brake pedal on/off'), { affects: [ahState, b.belief(node.ah, brakePedal)] })
  return b.project
}

function htv(p: Project): Project {
  const b = projectBuilder({}, { from: p })
  const { uca, eq, ne, cmp } = kit(b)

  // --- domain model -----------------------------------------------------------------------------------------
  const htvE = b.entity('HTV', { description: 'The autonomous H-II Transfer Vehicle.' })
  const iss = b.entity('ISS', { description: 'The International Space Station with its robotic arm and crew.' })
  const box = b.entity('Capture box', { description: 'Region next to the ISS in which the HTV is stopped and captured.' })

  const mode = b.enumeration(htvE, 'Mode', ['approach', 'hold', 'free drift', 'abort', 'retreat'], { definition: 'Operating mode of the HTV: free drift means deactivated (thrusters off); hold means stopped.' })
  const distance = b.range(htvE, 'Distance to ISS', 'm')
  const timeHold = b.range(htvE, 'Time in hold', 'min', { definition: 'Time since the HTV stopped (a timer).' })
  const timeDrift = b.range(htvE, 'Time in free drift', 'min', { definition: 'Time since the HTV was deactivated (a timer).' })
  const safeSep = b.range(iss, 'Safe separation', 'm', { definition: 'Minimum distance from the ISS; depends on relative speed and trajectory (not derived here).' })
  const emergency = b.boolean(iss, 'Emergency condition', { definition: 'An emergency exists (e.g. HTV fault or off-nominal trajectory) that requires an abort. Not further defined in the Handbook.' })
  const inBox = b.relationship('is in', htvE, box, '1', '1')
  const captured = b.relationship('is captured by', htvE, iss, '1', '1')
  const inPath = b.relationship('is in the abort path of', iss, htvE, '1', '1')

  // --- control structure ------------------------------------------------------------------------------------
  const nHtv = b.find('node', 'Autonomous H-II Transfer Vehicle (HTV)')
  const nIss = b.find('node', 'International Space Station (ISS)')
  b.set(nHtv, { entities: [htvE, box] })
  b.set(nIss, { entities: [iss] })
  const maxHold = b.range(nIss, 'Maximum time to command Free Drift (X)', 'min', { layer: 'internal', definition: 'X minutes after the HTV stops (value TBD).' })
  const maxDrift = b.range(nIss, 'Maximum time to capture (X)', 'min', { layer: 'internal', definition: 'X minutes after the HTV is deactivated (value TBD).' })

  // --- hazard -----------------------------------------------------------------------------------------------
  const H1 = b.find('hazard', 'HTV and ISS collide or violate safe separation')
  b.set(H1, { variables: [distance, safeSep, b.predicate(captured)], when: and(cmp(distance, '<', safeSep), is(b.predicate(captured), 'false')) })

  // --- UCAs (contexts) --------------------------------------------------------------------------------------
  uca('ISS crew does not provide Abort Cmd when emergency condition exists', [eq(emergency, 'true'), ne(mode, 'abort')])
  uca('ISS crew provides Abort Cmd when HTV is captured', [eq(b.predicate(captured), 'true')])
  uca('ISS crew provides Abort Cmd when ISS is in Abort path', [eq(b.predicate(inPath), 'true')])
  uca('ISS crew provides Abort Cmd too late to avoid collision', [eq(emergency, 'true')], 'too late to avoid collision')
  uca('ISS crew provides Abort Cmd too early before capture is released', [eq(b.predicate(captured), 'true')], 'before the capture is released')
  uca('ISS crew does not provide Free Drift Cmd when HTV is stopped in capture box', [eq(mode, 'hold'), eq(b.predicate(inBox), 'true')])
  uca('ISS crew provides Free Drift Cmd when HTV is approaching ISS', [eq(mode, 'approach')])
  uca('ISS crew provides Free Drift Cmd too late, more than X minutes after HTV stops', [eq(mode, 'hold'), cmp(timeHold, '>', maxHold)])
  uca('ISS crew provides Free Drift Cmd too early before HTV stops', [eq(mode, 'approach')], 'before the HTV stops')
  uca('ISS crew does not perform Capture when HTV is in capture box in free drift', [eq(b.predicate(inBox), 'true'), eq(mode, 'free drift')])
  uca('ISS crew performs Capture when HTV is not in free drift', [ne(mode, 'free drift')])
  uca('ISS crew performs Capture when HTV is aborting', [eq(mode, 'abort')])
  uca('ISS crew performs Capture with excessive/insufficient movement (can impact HTV, cause collision course)', [], 'the movement of the arm is excessive or insufficient (can impact the HTV, cause a collision course)')
  uca('ISS crew performs Capture too late, more than X minutes after HTV deactivated', [eq(mode, 'free drift'), cmp(timeDrift, '>', maxDrift)])
  uca('ISS crew performs Capture too early before HTV deactivated', [ne(mode, 'free drift')], 'before the HTV is deactivated')
  uca('ISS crew continues performing Capture too long after emergency condition exists', [eq(emergency, 'true')], 'the capture continues')

  // --- operations --------------------------------------------------------------------------------------------
  const opAbort = b.operation('Abort', { pre: isNot(mode, 'abort'), post: [eqE(primed(mode), val('abort'))] })
  const opCapture = b.operation('Capture', { pre: is(mode, 'free drift'), post: [eqE(primed(b.predicate(captured)), val('true'))] })
  const opDrift = b.operation('Free drift', { pre: is(mode, 'hold'), post: [eqE(primed(mode), val('free drift'))] })
  b.operation('Release capture', { pre: is(b.predicate(captured), 'true'), post: [eqE(primed(b.predicate(captured)), val('false'))] })
  const opStops = b.operation('HTV stops', { pre: is(mode, 'approach'), post: [eqE(primed(mode), val('hold'))], spontaneous: true })
  b.set(timeHold, { computed: ite(is(mode, 'hold'), since(opStops), num(0)) })
  b.set(timeDrift, { computed: ite(is(mode, 'free drift'), since(opDrift), num(0)) })
  b.operation('HTV retreats', { pre: is(mode, 'abort'), post: [eqE(primed(mode), val('retreat'))], spontaneous: true })
  b.operation('Emergency arises', { pre: is(emergency, 'false'), post: [eqE(primed(emergency), val('true'))], spontaneous: true })
  const inBoxV = b.predicate(inBox), inPathV = b.predicate(inPath)
  b.operation('HTV enters the capture box', { pre: and(is(mode, 'approach'), is(inBoxV, 'false')), post: [eqE(primed(inBoxV), val('true'))], spontaneous: true })
  b.operation('HTV leaves the capture box', { pre: is(inBoxV, 'true'), post: [eqE(primed(inBoxV), val('false'))], spontaneous: true })
  b.operation('Abort path crosses the ISS', { pre: is(inPathV, 'false'), post: [eqE(primed(inPathV), val('true'))], spontaneous: true })
  b.operation('Abort path clears the ISS', { pre: is(inPathV, 'true'), post: [eqE(primed(inPathV), val('false'))], spontaneous: true })

  // --- signals and beliefs ----------------------------------------------------------------------------------
  const fb = b.find('feedback', 'HTV Mode, HTV Fault Status, Position (visual), Speed (visual)')
  b.signal(fb, mode)
  b.signal(fb, distance)
  b.signal(fb, b.predicate(inBox))
  b.signal(fb, emergency)
  believe(b)
  for (const w of [timeHold, timeDrift, b.predicate(captured), b.predicate(inPath)])
    b.belief(nIss, w, { definition: 'Not reported by the HTV feedback in the figure; the crew derives it (clock, own operation of the arm, view of the trajectory).' })
  b.set(b.find('ca', 'Free Drift'), { affects: [mode], operation: opDrift })
  b.set(b.find('ca', 'Abort'), { affects: [mode], operation: opAbort })
  b.set(b.find('ca', 'Capture'), { operation: opCapture })
  return b.project
}


