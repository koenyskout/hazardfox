import { projectBuilder } from '../builder/build'
import { typeSpec } from '../../types/typeSpec'
import { defineType } from '../../domain/namedTypes'
import { and, eq, gt, implies, is, isNot, ite, not, le, lt, ne, num, or, param, primed, some, val, variable } from '../../expr/build'
import { refsOf } from '../../expr/walk'
import { mention } from '../../base/mention'
import { refineUca } from '../../uca/ucaRefinement'
import { Lane } from '../../trace/lane'
import { draftTrace } from '../../simulation/traceDraft'
import type { Expr } from '../../expr/ast'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'
import type { Scenario } from '../../stpa/scenario'
import type { Variable } from '../../domain/variable'



/**
 * Networked smart infusion pump (STPA-Sec): safety (wrong dose, air, unverified drug) and security (unauthorised therapy changes,
 * tampered drug library / firmware, patient data). Scenarios are modelled on documented problems with such devices
 * (FDA / ICS-CERT advisories, ISMP reports); the `notes` of those scenarios say which. Domain model, conditions, operations,
 * belief / signal layers, a refined variable and traces are all filled in to show every layer of the tool.
 */
export function exampleProject(): Project {
  const b = projectBuilder({
    name: 'Infusion pump (example)',
    description: 'Networked smart infusion pump on a hospital ward: a nurse programs it, a hospital server pushes orders and the drug library, biomedical engineering maintains its firmware. Safety and security analysis (STPA-Sec); several scenarios follow documented incidents with real pumps.',
    author: 'HazardFox examples',
  })

  // ---------------------------------------------------------------- step 1: losses, hazards, constraints
  const l1 = b.loss('Patient injury or death', { status: 'approved' })
  const l2 = b.loss('Loss of confidentiality or integrity of patient data')
  const l3 = b.loss('Loss of therapy: treatment interrupted or delayed')
  const l4 = b.loss('Loss of trust and regulatory compliance (hospital, manufacturer)', { description: 'Recalls, stop-use orders and reportable incidents.' })

  const h1 = b.hazard('Patient receives the wrong amount, drug or substance', [l1, l3], { status: 'approved' })
  const h11 = b.hazard('Overdose: more drug delivered than prescribed', [], { parent: h1, status: 'approved' })
  const h12 = b.hazard('Underdose: less drug delivered than prescribed', [], { parent: h1 })
  const h13 = b.hazard('A drug order that was not verified is infused', [], { parent: h1, description: 'No independent (pharmacist / second-nurse) check took place before delivery.' })
  const h14 = b.hazard('Air is infused into the patient', [], { parent: h1 })
  const h15 = b.hazard('Patient receives therapy that was set for another patient', [], { parent: h1, description: 'The pump was moved to the next patient while it still held the previous patient\'s drug, rate and limits.' })
  const h2 = b.hazard('Pump accepts therapy changes from an unauthorised source', [l1, l2, l4], { security: true, tags: ['security'] })
  const h3 = b.hazard('Pump runs on untrusted configuration or software', [l1, l4], { security: true, tags: ['security'] })
  const h31 = b.hazard('Pump uses a drug library that is outdated or has been tampered with', [], { parent: h3, security: true })
  const h32 = b.hazard('Pump runs firmware that is not the genuine, approved version', [], { parent: h3, security: true })
  const h4 = b.hazard('Patient data on or from the pump is exposed to unauthorised parties', [l2, l4], { security: true, tags: ['security'] })
  const h5 = b.hazard('Clinician is not made aware of an abnormal condition', [l1, l3])

  b.constraint('Pump must not deliver more than the prescribed rate', h11)
  b.constraint('Pump must alert, and deliver nothing, when delivery stops or falls short unexpectedly', h12)
  b.constraint('Pump must only deliver an order that has been verified', h13)
  const sc14 = b.constraint('Pump must never deliver air to the patient', h14)
  b.constraint('The infusion system must not deliver a therapy that was not set for the patient the pump is attached to; the pump must clear its programmed therapy when it is moved to another patient', h15)
  const c2 = b.constraint('Pump must only accept authenticated, authorised therapy changes', h2)
  const c31 = b.constraint('Pump must only use a current drug library whose origin and integrity it has verified', h31)
  const c32 = b.constraint('Pump must only run firmware that is signed by the manufacturer', h32)
  const c4 = b.constraint('Patient data must be protected on the pump and on every link it uses', h4)
  b.constraint('Every abnormal condition that stops or endangers delivery must be signalled until it is resolved', h5)

  // ---------------------------------------------------------------- domain model
  const patient = b.entity('Patient')
  const order = b.entity('Medication order', { many: true, description: 'An order written for a patient. Several exist at the nurse station; the pump runs the one it was programmed from. In this model one order at a time is active for the patient.' })
  const pump = b.entity('Pump')
  const line = b.entity('Infusion line', { parent: pump, relation: 'part', description: 'Administration set from container to patient, including the air and pressure sensing sections.' })
  const container = b.entity('Drug container')
  const library = b.entity('Drug library', { description: 'Per-drug limits (soft and hard) and concentrations stored on the pump.' })
  const vInfuses = b.predicate(b.relationship('infuses', pump, patient, '1', '1'))
  const vIsFor = b.predicate(b.relationship('is for', order, patient, '*', '1'))
  const vHangs = b.predicate(b.relationship('hangs', pump, container, '1', '1'))
  b.relationship('uses', pump, library, '*', '1')

  b.update((p) => defineType(p, 'range', 'Rate', { min: 0, max: 500, unit: 'ml/h' }))
  b.update((p) => defineType(p, 'enum', 'Alarm state', { states: ['none', 'active', 'silenced'] }))
  b.update((p) => defineType(p, 'symbolic', 'Message counter', { ordered: true, monotonic: true }))
  const rate = { type: 'range' as const, min: 0, max: 500, unit: 'ml/h', rangeType: 'Rate' }
  const alarmT = { states: ['none', 'active', 'silenced'], enumType: 'Alarm state' }

  const vRun = b.variable(pump, 'Infusion state', { states: ['running', 'stopped', 'paused'] })
  const vAlarm = b.variable(pump, 'Alarm', { ...alarmT })
  const vCmd = b.variable(pump, 'Commanded rate', { ...rate, definition: 'Rate the motor is programmed to deliver.' })
  const vFor = b.variable(pump, 'Therapy programmed for', { states: ['the attached patient', 'another patient'], definition: 'Whose therapy (drug, rate, limits) the pump holds: that of the patient it is attached to, or that of another patient: left from before the pump was moved, or programmed from an order that is for someone else.' })
  const vSrc = b.variable(pump, 'Therapy change source', { states: ['authorised', 'unauthorised'], definition: 'Who issued the last therapy change: an authenticated, authorised user or anyone else.' })
  const vSw = b.variable(pump, 'Firmware', { states: ['genuine', 'tampered'], definition: 'Whether the running firmware is the signed, approved build.' })
  const vData = b.variable(pump, 'Stored patient data', { states: ['protected', 'exposed'], definition: 'Patient identifiers and order data kept on the pump and sent over its network link.' })
  const vMsg = b.variable(pump, 'Last order message', { type: 'symbolic', symbolicType: 'Message counter', ordered: true, monotonic: true, definition: 'Counter of the last order message the pump accepted; it must never go back.' })
  const vOcc = b.variable(line, 'Line occlusion', { states: ['clear', 'occluded'], definition: 'The line downstream of the pump is blocked (kink, closed clamp, clot), so the drug does not reach the patient.' })
  const vAir = b.variable(line, 'Air in line', { type: 'boolean' })
  const vLine = b.variable(line, 'Line state', { states: ['usable', 'blocked', 'contains air'], definition: 'Refined from the occlusion and the air in the line: the line is usable only when it is clear and air-free.', rules: [{ state: 'blocked', when: is(vOcc, 'occluded') }, { state: 'contains air', when: is(vAir, 'true') }], otherwise: 'usable' })
  const vVol = b.variable(container, 'Container volume', { type: 'range', min: 0, max: 1000, unit: 'ml', definition: 'Drug left in the container.' })
  const vLib = b.variable(library, 'Library version', { states: ['current', 'outdated', 'tampered'], definition: 'Whether the library on the pump is the current, approved release, an old one, or has been altered. Its hard limits bound every programmable rate.' })
  const vRx = b.variable(order, 'Prescribed rate', { ...rate, definition: 'Rate prescribed for the patient (for the example drug, the library hard limit is 250 ml/h).' })
  const vVer = b.variable(order, 'Order verified', { type: 'boolean', definition: 'A pharmacist (or independent second check) verified the order.' })
  const vCond = b.variable(patient, 'Condition', { states: ['stable', 'deteriorating', 'critical'] })
  const vFlow = b.variable(patient, 'Flow', { ...rate, definition: 'Actual rate at which the drug enters the patient. Not derived from the command: the drive can over- or under-deliver (motor fault, free flow), which is what the Drive motor scenarios explain.' })

  /** Some order that is for the patient and satisfies `body` (the patient is the one the pump is attached to; an order that is not for them is for someone else). */
  const anyOrder = (body: (o: string) => Expr): Expr => some('o', order, and(is(vIsFor, 'true', 'o', ''), body('o')))

  // hazard conditions (formal definitions of the hazardous states)
  b.set(h11, { variables: [vFlow, vRx], when: anyOrder((o) => gt(variable(vFlow), variable(vRx, o))) })
  b.set(h12, { variables: [vFlow, vRx, vRun], when: and(is(vRun, 'running'), anyOrder((o) => lt(variable(vFlow), variable(vRx, o)))) })
  b.set(h13, { variables: [vRun, vVer], when: and(is(vRun, 'running'), anyOrder((o) => is(vVer, 'false', o))) })
  b.set(h14, { variables: [vAir, vRun], when: and(is(vRun, 'running'), is(vAir, 'true')) })
  b.set(sc14, { invariant: not(and(is(vRun, 'running'), is(vAir, 'true'))) })
  b.set(h15, { variables: [vInfuses, vRun, vFor], when: and(is(vInfuses, 'true'), is(vRun, 'running'), is(vFor, 'another patient')) })
  b.set(h2, { variables: [vSrc], when: and(is(vSrc, 'unauthorised')) })
  b.set(h31, { variables: [vLib], when: and(isNot(vLib, 'current')) })
  b.set(h32, { variables: [vSw], when: and(is(vSw, 'tampered')) })
  b.set(h4, { variables: [vData], when: and(is(vData, 'exposed')) })
  b.set(h5, { variables: [vAlarm, vOcc, vAir], when: and(isNot(vAlarm, 'active'), is(vRun, 'running'), or(is(vOcc, 'occluded'), is(vAir, 'true'))) })

  // ---------------------------------------------------------------- operations (domain behaviour; pre = possible, never "safe")
  const pp = [{ name: 'pump', entity: pump }, { name: 'patient', entity: patient }]
  const rateParam = { name: 'rate', entity: '' as Id<'entity'>, data: typeSpec({ ...rate, states: [] }) }
  const msgParam = { name: 'msg', entity: '' as Id<'entity'>, data: typeSpec({ type: 'symbolic', states: [], symbolicType: 'Message counter', ordered: true, monotonic: true }) }
  const opStart = b.operation('Start infusion', { params: pp, pre: isNot(vRun, 'running'), post: [eq(primed(vRun), val('running'))] })
  const opStop = b.operation('Stop infusion', { params: pp, post: [eq(primed(vRun), val('stopped'))] })
  const opRate = b.operation('Set rate', { params: [...pp, rateParam, { name: 'order', entity: order }], post: [eq(primed(vCmd), param('rate')), eq(primed(vSrc), val('authorised')), eq(primed(vFor), ite(is(vIsFor, 'true', 'order', ''), val('the attached patient'), val('another patient')))] })
  const opSilence = b.operation('Silence alarm', { params: [pp[0]], pre: is(vAlarm, 'active'), post: [eq(primed(vAlarm), val('silenced'))] })
  b.operation('Raise occlusion alarm', { params: [pp[0]], post: [eq(primed(vAlarm), val('active')), eq(primed(vRun), val('paused'))] })
  b.operation('Raise air alarm', { params: [pp[0]], post: [eq(primed(vAlarm), val('active')), eq(primed(vRun), val('paused'))] })
  b.operation('Receive order message', { params: [pp[0], msgParam], post: [eq(primed(vMsg), param('msg'))] })
  b.operation('Install drug library', { params: [{ name: 'library', entity: library }], post: [eq(primed(vLib), val('current'))] })
  b.operation('Line becomes occluded', { spontaneous: true, params: [{ name: 'line', entity: line }], pre: is(vOcc, 'clear'), post: [eq(primed(vOcc), val('occluded'))] })
  b.operation('Line is cleared', { spontaneous: true, params: [{ name: 'line', entity: line }], pre: is(vOcc, 'occluded'), post: [eq(primed(vOcc), val('clear'))] })
  b.operation('Air enters line', { spontaneous: true, params: [{ name: 'line', entity: line }], pre: is(vAir, 'false'), post: [eq(primed(vAir), val('true'))] })
  b.operation('Container runs empty', { spontaneous: true, params: [{ name: 'container', entity: container }], pre: gt(variable(vVol), num(0)), post: [eq(primed(vVol), num(0))] })
  // pumps and containers are reused: the pump is attached to the next patient, a new container is hung
  b.operation('Order is written for the patient', { spontaneous: true, params: [{ name: 'order', entity: order }, pp[1]], pre: is(vIsFor, 'false', 'order', ''), post: [eq(primed(vIsFor, 'order', ''), val('true'))] })
  b.operation('Pump is attached to a patient', { spontaneous: true, params: pp, pre: is(vInfuses, 'false'), post: [eq(primed(vInfuses), val('true')), eq(primed(vFor), val('another patient'))] })
  b.operation('Pump is detached from a patient', { spontaneous: true, params: pp, pre: is(vInfuses, 'true'), post: [eq(primed(vInfuses), val('false'))] })
  b.operation('Container is hung on the pump', { spontaneous: true, params: [pp[0], { name: 'container', entity: container }], pre: is(vHangs, 'false'), post: [eq(primed(vHangs), val('true'))] })
  b.operation('Container is taken off the pump', { spontaneous: true, params: [pp[0], { name: 'container', entity: container }], pre: is(vHangs, 'true'), post: [eq(primed(vHangs), val('false'))] })
  b.operation('Attacker changes therapy', { spontaneous: true, params: [pp[0], rateParam], post: [eq(primed(vCmd), param('rate')), eq(primed(vSrc), val('unauthorised'))] })
  b.operation('Attacker alters drug library', { spontaneous: true, params: [{ name: 'library', entity: library }], post: [eq(primed(vLib), val('tampered'))] })

  // ---------------------------------------------------------------- control structure
  const clinic = b.node('Hospital', 'external')
  const presc = b.node('Prescriber', 'controller', { parent: clinic })
  const nurse = b.node('Nurse', 'controller', { parent: clinic })
  const biomed = b.node('Biomedical engineer', 'controller', { parent: clinic })
  const his = b.node('Pump server & EHR', 'controller', { parent: clinic, entities: [order], description: 'Hospital information system: orders, pharmacy verification, drug library distribution, pump telemetry.' })
  const ctrl = b.node('Pump controller', 'controller', { entities: [pump, library] })
  const body = b.node('Patient and infusion path', 'process', { entities: [patient, line, container] })

  const caOrder = b.ca('Enter order', presc, his)
  const caSend = b.ca('Send order', his, ctrl, { description: 'Auto-programming: the verified order (patient, drug, rate) is sent to the pump over the hospital wireless network.' })
  const caLib = b.ca('Push drug library', his, ctrl)
  const caProg = b.ca('Program rate', nurse, ctrl, { operation: opRate, params: [{ name: 'rate', ...typeSpec({ ...rate, states: [] }) }] })
  const caStart = b.ca('Start infusion', nurse, ctrl, { operation: opStart })
  const caStop = b.ca('Stop infusion', nurse, ctrl, { operation: opStop })
  const caSilence = b.ca('Silence alarm', nurse, ctrl, { operation: opSilence })
  const caFw = b.ca('Install firmware', biomed, ctrl, { description: 'Service-mode firmware update.' })
  const caDrive = b.ca('Drive motor', ctrl, body, { actuator: 'Motor drive', duration: 'continuous', affects: [vFlow, vRun] })

  const fbFlow = b.feedback('Flow measurement', body, ctrl, { sensor: 'Flow sensor' })
  const fbPress = b.feedback('Line pressure', body, ctrl, { sensor: 'Pressure sensor' })
  const fbAir = b.feedback('Air detection', body, ctrl, { sensor: 'Ultrasonic air sensor' })
  const fbLevel = b.feedback('Container level', body, ctrl, { sensor: 'Level sensor' })
  const fbStatus = b.feedback('Alarm & status', ctrl, nurse, { sensor: 'Display and speaker' })
  const fbObs = b.feedback('Patient observation', body, nurse, { sensor: 'Bedside monitor, clinical assessment' })
  const fbTele = b.feedback('Infusion log & status', ctrl, his, { sensor: 'Wi-Fi module' })
  const fbLibRep = b.feedback('Library version report', ctrl, his)
  const fbFw = b.feedback('Firmware status', ctrl, biomed)
  const fbOrder = b.feedback('Order status', his, presc)
  const infOrder = b.information('Verbal and written orders', presc, nurse)
  const infVer = b.information('Order and verification status', his, nurse)

  // signals (observations carried by feedback / information), beliefs (process models)
  b.signal(fbFlow, vFlow, { title: 'Measured flow', definition: 'Flow sensor reading, sampled every second.' })
  b.signal(fbPress, vOcc, { title: 'Occlusion flag', definition: 'Set by the downstream pressure sensor when the pressure exceeds the occlusion threshold.' })
  b.signal(fbAir, vAir, { title: 'Air flag', definition: 'Set by the ultrasonic sensor when a bubble above the size threshold passes.' })
  b.signal(fbLevel, vVol, { title: 'Measured volume', definition: 'Remaining volume estimated from the level sensor.' })
  b.signal(fbStatus, vAlarm, { title: 'Alarm', definition: 'Audible and visual alarm on the pump display.' })
  b.signal(fbStatus, vRun, { title: 'Status', definition: 'Infusion state shown on the display.' })
  b.signal(fbStatus, vCmd, { title: 'Displayed rate', definition: 'The programmed rate as echoed on the display.' })
  b.signal(fbStatus, vOcc, { title: 'Alarm cause: occlusion', definition: 'The cause text shown with the alarm.' })
  b.signal(fbObs, vCond, { title: 'Observed condition', definition: 'What the nurse sees on the patient and the bedside monitor.' })
  b.signal(fbTele, vRun, { title: 'Reported state' })
  b.signal(fbTele, vCmd, { title: 'Reported rate' })
  b.signal(fbLibRep, vLib, { title: 'Reported library version' })
  b.signal(fbFw, vSw, { title: 'Firmware check result', definition: 'Result of the boot-time signature check, if the firmware performs one.' })
  b.signal(fbOrder, vVer, { title: 'Verification status' })
  b.signal(infOrder, vRx, { title: 'Ordered rate', definition: 'The rate as stated verbally or on paper.' })
  b.signal(infVer, vVer, { title: 'Verification flag', definition: 'Shown on the nurse workstation next to the order.' })
  // beliefs the controllers hold without a feedback (inferred from commands, orders, routine)
  b.belief(ctrl, vRun, { definition: 'Whether the pump believes it is delivering; set by its own start and stop logic.' })
  b.belief(ctrl, vCmd, { definition: 'The rate the pump believes it is driving the motor at.' })
  b.belief(ctrl, vAlarm, { definition: 'Whether an alarm is currently raised.' })
  b.belief(nurse, vFor, { definition: 'Whether the nurse believes the pump holds the therapy of the patient it is attached to; taken for granted when the pump is moved to the next patient.' })
  b.belief(nurse, vAir, { definition: 'Whether the nurse believes the line is air-free; inferred from priming and from the air alarm.' })
  b.belief(nurse, vIsFor, { definition: 'Which orders are for the patient; read from the order sheet and the wristband.' })
  b.belief(ctrl, vRx, { definition: 'The rate of the order the pump was last sent; inferred from the order message.' })
  b.belief(ctrl, vSrc, { definition: 'Whether the last therapy change came from an authenticated, authorised party; inferred from message checks.' })
  b.belief(ctrl, vLib, { definition: 'Library version the pump believes it holds; read from its own storage.' })
  b.belief(ctrl, vVer, { definition: 'Whether the order was marked verified in the message.' })
  b.belief(ctrl, vLine, { definition: 'Line state as derived from the occlusion and air beliefs.' })
  b.belief(his, vVer, { definition: 'Pharmacy verification status as held by the server.' })
  b.belief(his, vSrc, { definition: 'Whether the issuer of an order is believed to be an authorised prescriber.' })
  b.belief(biomed, vRun, { definition: 'Inferred from the ward schedule; not reported by the pump.' })
  b.belief(nurse, vSrc, { definition: 'Whether the nurse believes a change on the pump was made by an authorised person.' })
  const vMode = b.variable(ctrl, 'Mode', { layer: 'internal', states: ['priming', 'infusing', 'alarm'], definition: 'Operating mode; occlusion detection is suppressed while priming.' })

  // ---------------------------------------------------------------- step 3: unsafe control actions
  // Drive motor (continuous): provided while the line is not usable is a refined UCA (blocked / air)
  const uLine = b.uca(caDrive, 'provided', { hazards: [h11, h14], when: and(isNot(vLine, 'usable')), context: 'the line is blocked or contains air', constraint: 'Controller must not drive the motor while the line is blocked or contains air' })
  let sub: Id[] = []
  b.update((p) => { const r = refineUca(p, uLine, [0]); sub = r.ids; return r.project })
  let uOcc = uLine, uAir = uLine
  for (const id of sub) {
    const w = (b.project.items[id] as { when: Parameters<typeof refsOf>[0] }).when
    if (refsOf(w).includes(vOcc)) { uOcc = id as Id<'uca'>; b.set(id, { hazards: [h11], constraint: 'Controller must not drive the motor when the line is occluded: pressure builds and is released as a bolus' }) }
    if (refsOf(w).includes(vAir)) { uAir = id as Id<'uca'>; b.set(id, { hazards: [h14], constraint: 'Controller must stop the motor when air is detected' }) }
  }
  const uNone = b.uca(caDrive, 'not-provided', { hazards: [h12], when: and(is(vRun, 'running'), is(vLine, 'usable'), gt(variable(vVol), num(0))), constraint: 'Controller must keep driving the motor while infusion is running and nothing prevents delivery' })
  const uFast = b.uca(caDrive, 'provided', { hazards: [h11], when: some('o', order, gt(variable(vCmd), variable(vRx, 'o'))), context: 'at a rate above the prescribed rate of the order it holds', constraint: 'Controller must never drive the motor faster than the prescribed rate' })
  const uSoon = b.uca(caDrive, 'stopped-too-soon', { hazards: [h12], when: and(is(vRun, 'running'), gt(variable(vVol), num(0))), context: 'stopped (e.g. by a watchdog reset) before the volume to be infused is delivered', constraint: 'Controller must not stop the motor before the prescribed volume is delivered, other than through an alarm' })
  const uLong = b.uca(caDrive, 'stopped-too-soon', { hazards: [h14], when: and(eq(variable(vVol), num(0))), context: 'applied too long: the container is empty', constraint: 'Controller must stop the motor when the container is empty' })
  const uLate = b.uca(caDrive, 'too-early-late', { hazards: [h12], when: and(is(vRun, 'running'), is(vAlarm, 'none')), context: 'started too late after the start command (priming or self-test takes too long)', constraint: 'Controller must start delivery within 5 s of a start command' })
  // Program rate
  const uHigh = b.uca(caProg, 'provided', { hazards: [h11], argsWhen: gt(param('rate'), val('250')), context: 'with a rate above the hard limit of the drug (250 ml/h for the example drug)', constraint: 'Pump must reject any rate above the hard limit of the drug library, however it was entered' })
  const uWrongPt = b.uca(caProg, 'provided', { hazards: [h13, h15], context: 'while the pump is attached to a patient other than the one the order is for', constraint: 'Nurse must confirm patient, drug and pump (barcode scan) before programming' })
  const uStale = b.uca(caProg, 'not-provided', { hazards: [h11, h12], when: and(is(vRun, 'running'), anyOrder((o) => ne(variable(vCmd), variable(vRx, o)))), context: 'after the order was changed', constraint: 'Nurse must reprogram the pump whenever the order changes while infusing' })
  const uTooLate = b.uca(caProg, 'too-early-late', { hazards: [h12], context: 'too late after a prescribed titration time (dose change not applied on time)', constraint: 'Titration changes must be applied within the time ordered' })
  // Start / stop / silence
  const uStartUnv = b.uca(caStart, 'provided', { hazards: [h13], when: anyOrder((o) => is(vVer, 'false', o)), constraint: 'Nurse must not start an order that is not verified' })
  const uStartOther = b.uca(caStart, 'provided', { hazards: [h15], when: and(is(vFor, 'another patient')), context: 'while the pump still holds the therapy of the previous patient', constraint: 'Nurse must reprogram the pump for the patient it is attached to before starting' })
  const uStartAir = b.uca(caStart, 'provided', { hazards: [h14], when: and(is(vAir, 'true')), context: 'before the line is primed', constraint: 'Nurse must prime the line and confirm it is air-free before starting' })
  const uStartNot = b.uca(caStart, 'not-provided', { hazards: [h12], context: 'when a verified order is waiting and the patient depends on the drug', constraint: 'Nurse must start time-critical infusions without delay' })
  const uStopEarly = b.uca(caStop, 'provided', { hazards: [h12], when: and(is(vRun, 'running')), context: 'while the patient depends on continuous infusion (e.g. a vasopressor)', constraint: 'Nurse must not stop a life-sustaining infusion without a replacement ready' })
  const uStopNot = b.uca(caStop, 'not-provided', { hazards: [h11], when: and(is(vCond, 'deteriorating'), is(vRun, 'running')), context: 'when the patient shows an adverse reaction', constraint: 'Nurse must stop the infusion at the first sign of an adverse reaction' })
  const uSilence = b.uca(caSilence, 'provided', { hazards: [h5], when: and(is(vAlarm, 'active'), is(vOcc, 'occluded')), constraint: 'Nurse must not silence an alarm before its cause is resolved' })
  b.set(caSilence, { notApplicable: [{ guide: 'not-provided', reason: 'An alarm that is not silenced stays audible; that cannot cause a hazard.' }] })
  // Server and maintenance
  const uSendUnv = b.uca(caSend, 'provided', { hazards: [h13], when: some('o', order, is(vVer, 'false', 'o')), constraint: 'Server must send only orders that pharmacy has verified' })
  const uSendUnauth = b.uca(caSend, 'provided', { hazards: [h2], when: and(is(vSrc, 'unauthorised')), context: 'the order was not issued by an authorised prescriber', constraint: 'Server and pump must reject orders without a valid signature of an authorised issuer' })
  const uSendNot = b.uca(caSend, 'not-provided', { hazards: [h12], context: 'a changed order is not sent to the pump', constraint: 'Server must send every order change to the pump it is for' })
  const uLibBad = b.uca(caLib, 'provided', { hazards: [h31], when: and(is(vLib, 'tampered')), constraint: 'Server must only push a library that is signed and approved by the pharmacy committee' })
  const uLibOld = b.uca(caLib, 'not-provided', { hazards: [h31], when: and(is(vLib, 'outdated')), constraint: 'Server must push each approved library release to all pumps and track which version each runs' })
  const uFwBad = b.uca(caFw, 'provided', { hazards: [h32], when: and(is(vSw, 'tampered')), constraint: 'Only signed firmware may be installed' })
  const uFwRun = b.uca(caFw, 'provided', { hazards: [h12], when: and(is(vRun, 'running')), context: 'while the pump is infusing a patient', constraint: 'Firmware must never be installed while the pump is connected to a patient' })
  const uOrderWrong = b.uca(caOrder, 'provided', { hazards: [h11], context: 'with a rate or concentration that is a factor 10 off (decimal point, units)', constraint: 'Order entry must enforce library limits and require confirmation of out-of-range values' })
  b.set(caOrder, { notApplicable: [{ guide: 'stopped-too-soon', reason: 'Entering an order is instantaneous.' }] })
  void [uFast, uStopNot, uTooLate, uStartNot, uStopEarly, uSendNot, uLibOld, uOrderWrong, uWrongPt, uNone, uSoon, uLate, uStale, uStartUnv, uStartAir, uFwRun]
  b.set(uOcc, { tags: ['critical'] })

  // ---------------------------------------------------------------- step 4: loss scenarios (several follow documented problems with real pumps)
  const sStale = b.scenario(uOcc, 'Occlusion sensor reading is stale after a sensor reconnect', { cause: 'feedback', element: ctrl, adversarial: false, severity: 5, likelihood: 2, notes: 'FDA lists occlusion-detection failures among the reported infusion pump problems (fda.gov, "Examples of reported infusion pump problems").' })
  const sPrime = b.scenario(uOcc, 'Controller ignores the occlusion flag while it is still in priming mode', { cause: 'process-model', element: ctrl, severity: 4, likelihood: 2 })
  const sSpoof = b.scenario(uOcc, 'Attacker spoofs occlusion feedback to mask a blockage', { cause: 'feedback', element: fbPress, adversarial: true, stride: ['Spoofing', 'Tampering'], threat: 'Man-in-the-middle on the sensor bus or a compromised sensor module', severity: 5, likelihood: 2 })
  const sLowFlow = b.scenario(uOcc, 'Pressure threshold is too high for a low-rate infusion, so the occlusion is detected late', { cause: 'control-algorithm', element: ctrl, severity: 4, likelihood: 3, notes: 'Known weakness of pressure-based occlusion detection: at low rates the pressure builds slowly and the alarm is delayed; the stored pressure is released as a bolus when the occlusion clears (FDA, "Examples of reported infusion pump problems").' })
  const sAirFn = b.scenario(uAir, 'Air sensor does not detect foam or micro-bubbles, or is not seated properly', { cause: 'feedback', element: fbAir, severity: 5, likelihood: 2, notes: 'Air-in-line alarm failures appear in the FDA\'s reported infusion pump problems.' })
  const sEmpty = b.scenario(uLong, 'Level estimate drifts, so the pump keeps running on an empty container', { cause: 'feedback', element: fbLevel, severity: 4, likelihood: 3 })
  const sKey = b.scenario(uHigh, 'A keypad bounce enters a digit twice and the nurse does not notice', { cause: 'feedback', element: fbStatus, severity: 5, likelihood: 2, notes: 'Real case: Alaris SE pumps (Cardinal Health) had a keypad that could record one key press twice, turning e.g. 3.5 into 33.5 (a tenfold overdose); the FDA seized about 1,300 units and the company halted production (ISMP "double key bounce"). The display echo is the only check.' })
  const sCustom = b.scenario(uHigh, 'Nurse believes the drug library protects every infusion, but a custom concentration bypasses its limits', { cause: 'process-model', element: nurse, severity: 5, likelihood: 3, notes: 'ISMP warns that custom concentrations in smart pumps bypass the drug library\'s dose limits unless hard stops cover them.' })
  const sAlarmFatigue = b.scenario(uSilence, 'Alarm fatigue: nuisance alarms make the nurse silence a real occlusion alarm', { cause: 'process-model', element: nurse, severity: 4, likelihood: 4, notes: 'Alarm fatigue on medical devices is a recurring finding in patient-safety reports; The Joint Commission issued a sentinel event alert on alarm safety (2013).' })
  const sMoved = b.scenario(uStartOther, 'The pump is moved to the next patient and started from the previous patient\'s saved settings', { cause: 'process-model', element: nurse, severity: 5, likelihood: 3 })
  const sMixed = b.scenario(uWrongPt, 'Orders of two patients lie together at the nurse station; the nurse programs the pump from the neighbour\'s order', { cause: 'process-model', element: nurse, severity: 5, likelihood: 3 })
  const sSwapped = b.scenario(uStale, 'A verbal order change is not passed on to the nurse who runs the pump', { cause: 'other-controller', element: presc, severity: 4, likelihood: 3 })
  const sAutoVerify = b.scenario(uSendUnv, 'Pharmacy backlog: urgent orders are auto-sent before verification', { cause: 'control-algorithm', element: his, severity: 4, likelihood: 3 })
  const sReplay = b.scenario(uSendUnauth, 'Attacker replays a captured order message with a high rate', { adversarial: true, stride: ['Spoofing', 'Tampering'], threat: 'Attacker on the hospital wireless network captures an order message and resends it; the pump does not check message freshness', severity: 5, likelihood: 3 })
  const sRogue = b.scenario(uSendUnauth, 'A rogue device on the ward network sends therapy changes the pump accepts without authentication', { adversarial: true, stride: ['Spoofing', 'Elevation of privilege'], threat: 'Unauthenticated network service on the pump', severity: 5, likelihood: 3, notes: 'Real case: in 2015 the FDA and ICS-CERT warned that Hospira LifeCare PCA3/PCA5 pumps could be reconfigured remotely (improper authorization, insufficient verification of data authenticity); the FDA later advised against using the Symbiq model for security reasons.' })
  const sLib = b.scenario(uLibBad, 'Attacker pushes a modified drug library with raised hard limits', { adversarial: true, stride: ['Tampering', 'Elevation of privilege'], threat: 'Library transfer is unauthenticated and the pump does not check a signature', severity: 5, likelihood: 3, notes: 'The same 2015 Hospira advisories describe unauthorised changes to the drug library on the pump as the impact: raised limits let an overdose pass the pump\'s checks.' })
  const sLibOld = b.scenario(uLibOld, 'The server does not notice that a pump kept the old library after a failed update', { cause: 'feedback', element: fbLibRep, severity: 3, likelihood: 3 })
  const sFw = b.scenario(uFwBad, 'Attacker installs modified firmware through service mode using a shared service password', { adversarial: true, stride: ['Tampering', 'Elevation of privilege'], threat: 'Hard-coded or default service credentials; unsigned firmware accepted', severity: 5, likelihood: 2, notes: 'Hard-coded credentials and unsigned update images are recurring findings in published advisories on networked infusion pumps.' })
  const sRansom = b.scenario(uSendUnauth, 'Ransomware on the hospital network takes the pump server down and floods pumps with malformed messages', { adversarial: true, stride: ['Denial of service'], threat: 'Unpatched hospital systems', severity: 4, likelihood: 3, notes: 'WannaCry (2017) disrupted hospital IT and devices, showing that unpatched systems on clinical networks are reachable.' })
  const sFree = b.caScenario(caDrive, [h11], 'Free flow: the administration set is loaded wrongly or the door opened, so gravity delivers the drug without the motor', { cause: 'controlled-process', element: caDrive, severity: 5, likelihood: 2, notes: 'Free flow when a set is removed from or badly seated in a pump is a long-standing reported hazard (FDA, ISMP); anti-free-flow clamps exist for it.' })
  const sStall = b.caScenario(caDrive, [h12], 'Motor drive stalls or loses torque although "Drive motor" is issued', { cause: 'actuator', element: caDrive, severity: 4, likelihood: 2 })
  const sBack = b.caScenario(caDrive, [h11], 'Back-pressure from a kinked line combined with a manual bolus overrides the commanded rate', { cause: 'controlled-process', severity: 4, likelihood: 2 })
  const sEave = b.caScenario(caSend, [h4], 'Order message with patient name and drug crosses the wireless network unencrypted', { cause: 'delivery', element: caSend, adversarial: true, stride: ['Information disclosure'], threat: 'Passive eavesdropping on the ward Wi-Fi', severity: 3, likelihood: 4, notes: 'Cleartext transmission and weak network security on pumps are repeatedly listed in advisories (FDA premarket and postmarket cybersecurity guidance).' })
  const sLeft = b.caScenario(caSend, [h4], 'Patient identifiers stay on the pump after discharge and are read out when the device is passed on or sold', { cause: 'environment', element: ctrl, adversarial: true, stride: ['Information disclosure'], threat: 'Physical access to a decommissioned pump', severity: 2, likelihood: 3 })
  const sLibNoAct = b.caScenario(caLib, [h31], 'Pump accepts the library file but falls back to the old copy after a power cycle', { cause: 'receiver', element: ctrl, severity: 3, likelihood: 2 })

  // traces: drafted from the model, then tuned
  for (const s of [sStale, sSpoof, sAirFn, sFree, sStall]) b.set(s, (p) => ({ trace: draftTrace(p, p.items[s] as Scenario) }))
  b.set(sPrime, (p) => ({ trace: draftTrace(p, p.items[sPrime] as Scenario) }))
  b.set(sPrime, (p) => {
    const t0 = (p.items[sPrime] as Scenario).trace, t = { ...t0, lanes: [...t0.lanes], steps: t0.steps.map((st) => ({ ...st, events: [...st.events], values: new Map(st.values) })) }
    t.lanes.unshift(Lane.variable(vMode))
    t.steps[0].values.set(Lane.variable(vMode), 'priming')
    t.steps[0].note = 'The pump is still in priming mode; the line is clear.'
    t.steps[1].note = `The line becomes occluded. The pressure sensor reports it, but in ${mention(vMode)} "priming" the controller ignores the occlusion flag.`
    t.steps[2].values.set(Lane.variable(vMode), 'infusing')
    t.steps[2].note = `Priming ends and the controller starts infusing with a stale ${mention(t.lanes.find((l) => l.kind === 'var' && (p.items[l.id] as Variable).layer === 'belief')!.key)}: it sends ${mention(caDrive)}.`
    return { trace: t }
  })

  // ---------------------------------------------------------------- requirements and mitigations, assumptions
  b.mitigation('Pump must authenticate every therapy-changing message (orders, library, firmware) with a signature or mutually authenticated channel', [c2, sRogue, sReplay], { description: `Derived from ${mention(c2)}; closes ${mention(sRogue)}.`, status: 'review' })
  b.mitigation('Order messages carry a strictly increasing counter and a timestamp; the pump rejects any message that is not newer than the last accepted one', [sReplay])
  b.mitigation('Drug library is signed by the pharmacy committee key; the pump verifies the signature before it installs the library and keeps the old one if it fails', [c31, sLib, sLibNoAct])
  b.requirement('Moving a pump to another patient clears its programmed therapy; starting needs a scan of patient, drug and pump', [sMoved, sMixed, uWrongPt])
  b.requirement('Pump reports its library version to the server after every update and at every connection; the server flags pumps on an old version', [sLibOld])
  b.mitigation('Firmware images are signed; the boot loader refuses unsigned images and service mode needs a per-device, per-session credential', [c32, sFw])
  b.requirement('Hard limits of the drug library apply to every rate entered at the keypad, received from the server or set by custom concentration', [sCustom, uHigh])
  b.mitigation('Display echoes the entered rate in large type and the pump asks for confirmation of high-alert rates; double entry is debounced in hardware', [sKey])
  b.requirement('Occlusion pressure threshold scales with the programmed rate; on release the pump retracts to relieve stored pressure', [sLowFlow])
  b.requirement('Occlusion detection stays active in priming mode with its own threshold', [sPrime])
  b.mitigation('Occlusion and air flags are checked for plausibility against the measured flow; implausible readings raise an alarm', [sStale, sSpoof, sAirFn])
  b.requirement('Container volume is re-estimated from the delivered volume; the pump alarms at 10 % remaining and stops at empty', [sEmpty])
  b.mitigation('Alarms that are silenced return after 2 minutes while the cause persists; the nurse station sees all silenced alarms', [sAlarmFatigue])
  b.mitigation('An order change is pushed to the pump as a pending change that the nurse must accept; the pump shows both old and new order', [sSwapped])
  b.requirement('The server sends an order to the pump only after pharmacy verification, otherwise it requires an explicit override with a second signature', [sAutoVerify])
  b.requirement('The administration set clamps automatically when the pump door opens or the set is removed', [sFree])
  b.mitigation('All pump traffic is encrypted (TLS 1.2 or higher); patient identifiers are wiped on discharge and on decommissioning', [c4, sEave, sLeft])
  b.mitigation('The pump keeps delivering at its last valid rate and alarms when the server is unreachable; malformed messages are dropped without side effects', [sRansom])
  b.assumption('Nurse verifies the prescription and the displayed rate before starting', { about: [nurse], status: 'review' })
  b.assumption('The pump network is segmented from guest and office networks', { about: [his, ctrl], description: 'If this does not hold, adversarial scenarios become far more likely.' })
  b.assumption('Biomedical engineering updates firmware only while the pump is not connected to a patient', { about: [biomed] })
  b.assumption('Law: nothing flows through an occluded line or out of an empty container', { role: 'law', about: [patient, line], when: and(implies(is(vOcc, 'occluded'), eq(variable(vFlow), num(0))), implies(le(variable(vVol), num(0)), eq(variable(vFlow), num(0)))) })
  b.assumption('Law: an occluded line or air in the line is never a usable line', { role: 'law', about: [line], when: or(and(is(vOcc, 'clear'), is(vAir, 'false')), isNot(vLine, 'usable')) })
  b.assumption('Start of a therapy: the pump is stopped, silent, with genuine firmware and a current library, and the line is clear', { role: 'initial', about: [pump, line], when: and(is(vRun, 'stopped'), is(vAlarm, 'none'), is(vSw, 'genuine'), is(vLib, 'current'), is(vOcc, 'clear'), is(vAir, 'false'), is(vSrc, 'authorised'), is(vData, 'protected'), eq(variable(vFlow), num(0))) })
  b.assumption('The attacker has access to the ward wireless network, but not to the pump\'s physical ports', { about: [ctrl] })
  void [sBack, h1]
  return b.project
}



