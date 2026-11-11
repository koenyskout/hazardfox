import { projectBuilder } from '../build'
import { relEnds, typeSpec } from '../../core/create'
import { addBelief, addSignal } from '../../formal/formal'
import { defineEnumType, defineRangeType, defineSymbolicType } from '../../core/ops'
import { and, eq, gt, implies, is, isNot, le, lt, num, or, param, primed, refsOf, val, variable } from '../../core/expr'
import { mention } from '../../core/mention'
import { refineUca } from '../../formal/refinement'
import { Lane } from '../../core/lane'
import { draftTrace } from '../../formal/traces'
import type { Id, Project, Scenario, Variable } from '../../core/types'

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
  const { add } = b

  // ---------------------------------------------------------------- step 1: losses, hazards, constraints
  const l1 = add('loss', { title: 'Patient injury or death', status: 'approved' })
  const l2 = add('loss', { title: 'Loss of confidentiality or integrity of patient data' })
  const l3 = add('loss', { title: 'Loss of therapy: treatment interrupted or delayed' })
  const l4 = add('loss', { title: 'Loss of trust and regulatory compliance (hospital, manufacturer)', description: 'Recalls, stop-use orders and reportable incidents.' })

  const h1 = add('hazard', { title: 'Patient receives the wrong amount, drug or substance', lossLinks: [l1, l3], status: 'approved' })
  const h11 = add('hazard', { title: 'Overdose: more drug delivered than prescribed', parent: h1, status: 'approved' })
  const h12 = add('hazard', { title: 'Underdose: less drug delivered than prescribed', parent: h1 })
  const h13 = add('hazard', { title: 'A drug order that was not verified is infused', parent: h1, description: 'No independent (pharmacist / second-nurse) check took place before delivery.' })
  const h14 = add('hazard', { title: 'Air is infused into the patient', parent: h1 })
  const h2 = add('hazard', { title: 'Pump accepts therapy changes from an unauthorised source', lossLinks: [l1, l2, l4], security: true, tags: ['security'] })
  const h3 = add('hazard', { title: 'Pump runs on untrusted configuration or software', lossLinks: [l1, l4], security: true, tags: ['security'] })
  const h31 = add('hazard', { title: 'Pump uses a drug library that is outdated or has been tampered with', parent: h3, security: true })
  const h32 = add('hazard', { title: 'Pump runs firmware that is not the genuine, approved version', parent: h3, security: true })
  const h4 = add('hazard', { title: 'Patient data on or from the pump is exposed to unauthorised parties', lossLinks: [l2, l4], security: true, tags: ['security'] })
  const h5 = add('hazard', { title: 'Clinician is not made aware of an abnormal condition', lossLinks: [l1, l3] })

  add('constraint', { title: 'Pump must not deliver more than the prescribed rate', hazards: [h11] })
  add('constraint', { title: 'Pump must alert, and deliver nothing, when delivery stops or falls short unexpectedly', hazards: [h12] })
  add('constraint', { title: 'Pump must only deliver an order that has been verified', hazards: [h13] })
  add('constraint', { title: 'Pump must never deliver air to the patient', hazards: [h14] })
  const c2 = add('constraint', { title: 'Pump must only accept authenticated, authorised therapy changes', hazards: [h2] })
  const c31 = add('constraint', { title: 'Pump must only use a current drug library whose origin and integrity it has verified', hazards: [h31] })
  const c32 = add('constraint', { title: 'Pump must only run firmware that is signed by the manufacturer', hazards: [h32] })
  const c4 = add('constraint', { title: 'Patient data must be protected on the pump and on every link it uses', hazards: [h4] })
  add('constraint', { title: 'Every abnormal condition that stops or endangers delivery must be signalled until it is resolved', hazards: [h5] })

  // ---------------------------------------------------------------- domain model
  const patient = add('entity', { title: 'Patient' })
  const order = add('entity', { title: 'Medication order' })
  const pump = add('entity', { title: 'Pump' })
  const line = add('entity', { title: 'Infusion line', parent: pump, relation: 'part', description: 'Administration set from container to patient, including the air and pressure sensing sections.' })
  const container = add('entity', { title: 'Drug container' })
  const library = add('entity', { title: 'Drug library', description: 'Per-drug limits (soft and hard) and concentrations stored on the pump.' })
  add('relationship', { title: 'infuses', ends: relEnds(pump, patient, '1', '1') })
  add('relationship', { title: 'is for', ends: relEnds(order, patient, '*', '1') })
  add('relationship', { title: 'hangs', ends: relEnds(pump, container, '1', '1') })
  add('relationship', { title: 'uses', ends: relEnds(pump, library, '*', '1') })

  b.update((p) => defineRangeType(p, 'Rate', { min: 0, max: 500, unit: 'ml/h' }))
  b.update((p) => defineEnumType(p, 'Alarm state', ['none', 'active', 'silenced']))
  b.update((p) => defineSymbolicType(p, 'Message counter', { ordered: true, monotonic: true }))
  const rate = { type: 'range' as const, min: 0, max: 500, unit: 'ml/h', rangeType: 'Rate' }
  const alarmT = { states: ['none', 'active', 'silenced'], enumType: 'Alarm state' }

  const vRun = add('variable', { title: 'Infusion state', parent: pump, states: ['running', 'stopped', 'paused'] })
  const vAlarm = add('variable', { title: 'Alarm', parent: pump, ...alarmT })
  const vCmd = add('variable', { title: 'Commanded rate', parent: pump, ...rate, definition: 'Rate the motor is programmed to deliver.' })
  const vSrc = add('variable', { title: 'Therapy change source', parent: pump, states: ['authorised', 'unauthorised'], definition: 'Who issued the last therapy change: an authenticated, authorised user or anyone else.' })
  const vSw = add('variable', { title: 'Firmware', parent: pump, states: ['genuine', 'tampered'], definition: 'Whether the running firmware is the signed, approved build.' })
  const vData = add('variable', { title: 'Stored patient data', parent: pump, states: ['protected', 'exposed'], definition: 'Patient identifiers and order data kept on the pump and sent over its network link.' })
  const vMsg = add('variable', { title: 'Last order message', parent: pump, type: 'symbolic', symbolicType: 'Message counter', ordered: true, monotonic: true, definition: 'Counter of the last order message the pump accepted; it must never go back.' })
  const vOcc = add('variable', { title: 'Line occlusion', parent: line, states: ['clear', 'occluded'], definition: 'The line downstream of the pump is blocked (kink, closed clamp, clot), so the drug does not reach the patient.' })
  const vAir = add('variable', { title: 'Air in line', parent: line, type: 'boolean' })
  const vLine = add('variable', { title: 'Line state', parent: line, states: ['usable', 'blocked', 'contains air'], definition: 'Refined from the occlusion and the air in the line: the line is usable only when it is clear and air-free.', rules: [{ state: 'blocked', when: is(vOcc, 'occluded') }, { state: 'contains air', when: is(vAir, 'true') }], otherwise: 'usable' })
  const vVol = add('variable', { title: 'Container volume', parent: container, type: 'range', min: 0, max: 1000, unit: 'ml', definition: 'Drug left in the container.' })
  const vLib = add('variable', { title: 'Library version', parent: library, states: ['current', 'outdated', 'tampered'], definition: 'Whether the library on the pump is the current, approved release, an old one, or has been altered. Its hard limits bound every programmable rate.' })
  const vRx = add('variable', { title: 'Prescribed rate', parent: order, ...rate, definition: 'Rate prescribed for the patient (for the example drug, the library hard limit is 250 ml/h).' })
  const vVer = add('variable', { title: 'Order verified', parent: order, type: 'boolean', definition: 'A pharmacist (or independent second check) verified the order.' })
  const vCond = add('variable', { title: 'Condition', parent: patient, states: ['stable', 'deteriorating', 'critical'] })
  const vFlow = add('variable', { title: 'Flow', parent: patient, ...rate, definition: 'Actual rate at which the drug enters the patient. Not derived from the command: the drive can over- or under-deliver (motor fault, free flow), which is what the Drive motor scenarios explain.' })

  // hazard conditions (formal definitions of the hazardous states)
  b.set(h11, { variables: [vFlow, vRx], when: and(gt(variable(vFlow), variable(vRx))) })
  b.set(h12, { variables: [vFlow, vRx, vRun], when: and(is(vRun, 'running'), lt(variable(vFlow), variable(vRx))) })
  b.set(h13, { variables: [vRun, vVer], when: and(is(vRun, 'running'), is(vVer, 'false')) })
  b.set(h14, { variables: [vAir, vRun], when: and(is(vRun, 'running'), is(vAir, 'true')) })
  b.set(h2, { variables: [vSrc], when: and(is(vSrc, 'unauthorised')) })
  b.set(h31, { variables: [vLib], when: and(isNot(vLib, 'current')) })
  b.set(h32, { variables: [vSw], when: and(is(vSw, 'tampered')) })
  b.set(h4, { variables: [vData], when: and(is(vData, 'exposed')) })
  b.set(h5, { variables: [vAlarm, vOcc, vAir], when: and(isNot(vAlarm, 'active'), is(vRun, 'running'), or(is(vOcc, 'occluded'), is(vAir, 'true'))) })

  // ---------------------------------------------------------------- operations (domain behaviour; pre = possible, never "safe")
  const pp = [{ name: 'pump', entity: pump }, { name: 'patient', entity: patient }]
  const rateParam = { name: 'rate', entity: '' as Id<'entity'>, data: typeSpec({ ...rate, states: [] }) }
  const msgParam = { name: 'msg', entity: '' as Id<'entity'>, data: typeSpec({ type: 'symbolic', states: [], symbolicType: 'Message counter', ordered: true, monotonic: true }) }
  const opStart = add('operation', { title: 'Start infusion', params: pp, pre: isNot(vRun, 'running'), post: [eq(primed(vRun), val('running'))] })
  const opStop = add('operation', { title: 'Stop infusion', params: pp, post: [eq(primed(vRun), val('stopped'))] })
  const opRate = add('operation', { title: 'Set rate', params: [...pp, rateParam], post: [eq(primed(vCmd), param('rate')), eq(primed(vSrc), val('authorised'))] })
  const opSilence = add('operation', { title: 'Silence alarm', params: [pp[0]], pre: is(vAlarm, 'active'), post: [eq(primed(vAlarm), val('silenced'))] })
  add('operation', { title: 'Raise occlusion alarm', params: [pp[0]], post: [eq(primed(vAlarm), val('active')), eq(primed(vRun), val('paused'))] })
  add('operation', { title: 'Raise air alarm', params: [pp[0]], post: [eq(primed(vAlarm), val('active')), eq(primed(vRun), val('paused'))] })
  add('operation', { title: 'Receive order message', params: [pp[0], msgParam], post: [eq(primed(vMsg), param('msg'))] })
  add('operation', { title: 'Install drug library', params: [{ name: 'library', entity: library }], post: [eq(primed(vLib), val('current'))] })
  add('operation', { title: 'Line becomes occluded', spontaneous: true, params: [{ name: 'line', entity: line }], pre: is(vOcc, 'clear'), post: [eq(primed(vOcc), val('occluded'))] })
  add('operation', { title: 'Line is cleared', spontaneous: true, params: [{ name: 'line', entity: line }], pre: is(vOcc, 'occluded'), post: [eq(primed(vOcc), val('clear'))] })
  add('operation', { title: 'Air enters line', spontaneous: true, params: [{ name: 'line', entity: line }], pre: is(vAir, 'false'), post: [eq(primed(vAir), val('true'))] })
  add('operation', { title: 'Container runs empty', spontaneous: true, params: [{ name: 'container', entity: container }], pre: gt(variable(vVol), num(0)), post: [eq(primed(vVol), num(0))] })
  add('operation', { title: 'Attacker changes therapy', spontaneous: true, params: [pp[0], rateParam], post: [eq(primed(vCmd), param('rate')), eq(primed(vSrc), val('unauthorised'))] })
  add('operation', { title: 'Attacker alters drug library', spontaneous: true, params: [{ name: 'library', entity: library }], post: [eq(primed(vLib), val('tampered'))] })

  // ---------------------------------------------------------------- control structure
  const clinic = add('node', { title: 'Hospital', role: 'external' })
  const presc = add('node', { title: 'Prescriber', role: 'controller', parent: clinic })
  const nurse = add('node', { title: 'Nurse', role: 'controller', parent: clinic })
  const biomed = add('node', { title: 'Biomedical engineer', role: 'controller', parent: clinic })
  const his = add('node', { title: 'Pump server & EHR', role: 'controller', parent: clinic, entities: [order], description: 'Hospital information system: orders, pharmacy verification, drug library distribution, pump telemetry.' })
  const ctrl = add('node', { title: 'Pump controller', role: 'controller', entities: [pump, library] })
  const body = add('node', { title: 'Patient and infusion path', role: 'process', entities: [patient, line, container] })

  const caOrder = add('ca', { title: 'Enter order', from: presc, to: his })
  const caSend = add('ca', { title: 'Send order', from: his, to: ctrl, description: 'Auto-programming: the verified order (patient, drug, rate) is sent to the pump over the hospital wireless network.' })
  const caLib = add('ca', { title: 'Push drug library', from: his, to: ctrl })
  const caProg = add('ca', { title: 'Program rate', from: nurse, to: ctrl, operation: opRate, params: [{ name: 'rate', ...typeSpec({ ...rate, states: [] }) }] })
  const caStart = add('ca', { title: 'Start infusion', from: nurse, to: ctrl, operation: opStart })
  const caStop = add('ca', { title: 'Stop infusion', from: nurse, to: ctrl, operation: opStop })
  const caSilence = add('ca', { title: 'Silence alarm', from: nurse, to: ctrl, operation: opSilence })
  const caFw = add('ca', { title: 'Install firmware', from: biomed, to: ctrl, description: 'Service-mode firmware update.' })
  const caDrive = add('ca', { title: 'Drive motor', from: ctrl, to: body, actuator: 'Motor drive', duration: 'continuous', affects: [vFlow, vRun] })

  const fbFlow = add('feedback', { title: 'Flow measurement', from: body, to: ctrl, sensor: 'Flow sensor' })
  const fbPress = add('feedback', { title: 'Line pressure', from: body, to: ctrl, sensor: 'Pressure sensor' })
  const fbAir = add('feedback', { title: 'Air detection', from: body, to: ctrl, sensor: 'Ultrasonic air sensor' })
  const fbLevel = add('feedback', { title: 'Container level', from: body, to: ctrl, sensor: 'Level sensor' })
  const fbStatus = add('feedback', { title: 'Alarm & status', from: ctrl, to: nurse, sensor: 'Display and speaker' })
  const fbObs = add('feedback', { title: 'Patient observation', from: body, to: nurse, sensor: 'Bedside monitor, clinical assessment' })
  const fbTele = add('feedback', { title: 'Infusion log & status', from: ctrl, to: his, sensor: 'Wi-Fi module' })
  const fbLibRep = add('feedback', { title: 'Library version report', from: ctrl, to: his })
  const fbFw = add('feedback', { title: 'Firmware status', from: ctrl, to: biomed })
  const fbOrder = add('feedback', { title: 'Order status', from: his, to: presc })
  const infOrder = add('information', { title: 'Verbal and written orders', from: presc, to: nurse })
  const infVer = add('information', { title: 'Order and verification status', from: his, to: nurse })

  // signals (observations carried by feedback / information), beliefs (process models)
  const sig = (fb: Id, world: Id<'variable'>, title: string, definition = '') => {
    let id = '' as Id
    b.update((p) => { const r = addSignal(p, fb as Id<'feedback'>, world); id = r.id; return r.project })
    b.set(id, { title, definition })
    return id as Id<'variable'>
  }
  const bel = (node: Id<'node'>, world: Id<'variable'>, definition = '') => {
    let id = '' as Id
    b.update((p) => { const r = addBelief(p, node, world); id = r.id; return r.project })
    if (definition) b.set(id, { definition })
  }
  sig(fbFlow, vFlow, 'Measured flow', 'Flow sensor reading, sampled every second.')
  sig(fbPress, vOcc, 'Occlusion flag', 'Set by the downstream pressure sensor when the pressure exceeds the occlusion threshold.')
  sig(fbAir, vAir, 'Air flag', 'Set by the ultrasonic sensor when a bubble above the size threshold passes.')
  sig(fbLevel, vVol, 'Measured volume', 'Remaining volume estimated from the level sensor.')
  sig(fbStatus, vAlarm, 'Alarm', 'Audible and visual alarm on the pump display.')
  sig(fbStatus, vRun, 'Status', 'Infusion state shown on the display.')
  sig(fbStatus, vCmd, 'Displayed rate', 'The programmed rate as echoed on the display.')
  sig(fbStatus, vOcc, 'Alarm cause: occlusion', 'The cause text shown with the alarm.')
  sig(fbObs, vCond, 'Observed condition', 'What the nurse sees on the patient and the bedside monitor.')
  sig(fbTele, vRun, 'Reported state')
  sig(fbTele, vCmd, 'Reported rate')
  sig(fbLibRep, vLib, 'Reported library version')
  sig(fbFw, vSw, 'Firmware check result', 'Result of the boot-time signature check, if the firmware performs one.')
  sig(fbOrder, vVer, 'Verification status')
  sig(infOrder, vRx, 'Ordered rate', 'The rate as stated verbally or on paper.')
  sig(infVer, vVer, 'Verification flag', 'Shown on the nurse workstation next to the order.')
  // beliefs the controllers hold without a feedback (inferred from commands, orders, routine)
  bel(ctrl, vRun, 'Whether the pump believes it is delivering; set by its own start and stop logic.')
  bel(ctrl, vCmd, 'The rate the pump believes it is driving the motor at.')
  bel(ctrl, vAlarm, 'Whether an alarm is currently raised.')
  bel(nurse, vAir, 'Whether the nurse believes the line is air-free; inferred from priming and from the air alarm.')
  bel(ctrl, vRx, 'The rate of the order the pump was last sent; inferred from the order message.')
  bel(ctrl, vSrc, 'Whether the last therapy change came from an authenticated, authorised party; inferred from message checks.')
  bel(ctrl, vLib, 'Library version the pump believes it holds; read from its own storage.')
  bel(ctrl, vVer, 'Whether the order was marked verified in the message.')
  bel(ctrl, vLine, 'Line state as derived from the occlusion and air beliefs.')
  bel(his, vVer, 'Pharmacy verification status as held by the server.')
  bel(his, vSrc, 'Whether the issuer of an order is believed to be an authorised prescriber.')
  bel(biomed, vRun, 'Inferred from the ward schedule; not reported by the pump.')
  bel(nurse, vSrc, 'Whether the nurse believes a change on the pump was made by an authorised person.')
  const vMode = add('variable', { layer: 'internal', parent: ctrl, title: 'Mode', states: ['priming', 'infusing', 'alarm'], definition: 'Operating mode; occlusion detection is suppressed while priming.' })

  // ---------------------------------------------------------------- step 3: unsafe control actions
  const tag = <T extends Id>(id: T, ...tags: string[]) => b.set(id, { tags })
  // Drive motor (continuous): provided while the line is not usable is a refined UCA (blocked / air)
  const uLine = add('uca', { ca: caDrive, guide: 'provided', hazards: [h11, h14], when: and(isNot(vLine, 'usable')), context: 'the line is blocked or contains air', constraint: 'Controller must not drive the motor while the line is blocked or contains air' })
  let sub: Id[] = []
  b.update((p) => { const r = refineUca(p, uLine, [0]); sub = r.ids; return r.project })
  let uOcc = uLine, uAir = uLine
  for (const id of sub) {
    const w = (b.project.items[id] as { when: Parameters<typeof refsOf>[0] }).when
    if (refsOf(w).includes(vOcc)) { uOcc = id as Id<'uca'>; b.set(id, { hazards: [h11], constraint: 'Controller must not drive the motor when the line is occluded: pressure builds and is released as a bolus' }) }
    if (refsOf(w).includes(vAir)) { uAir = id as Id<'uca'>; b.set(id, { hazards: [h14], constraint: 'Controller must stop the motor when air is detected' }) }
  }
  const uNone = add('uca', { ca: caDrive, guide: 'not-provided', hazards: [h12], when: and(is(vRun, 'running'), is(vLine, 'usable'), gt(variable(vVol), num(0))), constraint: 'Controller must keep driving the motor while infusion is running and nothing prevents delivery' })
  const uFast = add('uca', { ca: caDrive, guide: 'provided', hazards: [h11], when: and(gt(variable(vCmd), variable(vRx))), context: 'at a rate above the prescribed rate', constraint: 'Controller must never drive the motor faster than the prescribed rate' })
  const uSoon = add('uca', { ca: caDrive, guide: 'stopped-too-soon', hazards: [h12], when: and(is(vRun, 'running'), gt(variable(vVol), num(0))), context: 'stopped (e.g. by a watchdog reset) before the volume to be infused is delivered', constraint: 'Controller must not stop the motor before the prescribed volume is delivered, other than through an alarm' })
  const uLong = add('uca', { ca: caDrive, guide: 'stopped-too-soon', hazards: [h14], when: and(eq(variable(vVol), num(0))), context: 'applied too long: the container is empty', constraint: 'Controller must stop the motor when the container is empty' })
  const uLate = add('uca', { ca: caDrive, guide: 'too-early-late', hazards: [h12], when: and(is(vRun, 'running'), is(vAlarm, 'none')), context: 'started too late after the start command (priming or self-test takes too long)', constraint: 'Controller must start delivery within 5 s of a start command' })
  // Program rate
  const uHigh = add('uca', { ca: caProg, guide: 'provided', hazards: [h11], args: [{ param: 'rate', op: '>', state: '250' }], context: 'with a rate above the hard limit of the drug (250 ml/h for the example drug)', constraint: 'Pump must reject any rate above the hard limit of the drug library, however it was entered' })
  const uWrongPt = add('uca', { ca: caProg, guide: 'provided', hazards: [h13], context: 'while the pump is attached to a patient other than the one the order is for', constraint: 'Nurse must confirm patient, drug and pump (barcode scan) before programming' })
  const uStale = add('uca', { ca: caProg, guide: 'not-provided', hazards: [h11, h12], when: and(is(vRun, 'running'), cmpNe(vCmd, vRx)), context: 'after the order was changed', constraint: 'Nurse must reprogram the pump whenever the order changes while infusing' })
  const uTooLate = add('uca', { ca: caProg, guide: 'too-early-late', hazards: [h12], context: 'too late after a prescribed titration time (dose change not applied on time)', constraint: 'Titration changes must be applied within the time ordered' })
  // Start / stop / silence
  const uStartUnv = add('uca', { ca: caStart, guide: 'provided', hazards: [h13], when: and(is(vVer, 'false')), constraint: 'Nurse must not start an order that is not verified' })
  const uStartAir = add('uca', { ca: caStart, guide: 'provided', hazards: [h14], when: and(is(vAir, 'true')), context: 'before the line is primed', constraint: 'Nurse must prime the line and confirm it is air-free before starting' })
  const uStartNot = add('uca', { ca: caStart, guide: 'not-provided', hazards: [h12], context: 'when a verified order is waiting and the patient depends on the drug', constraint: 'Nurse must start time-critical infusions without delay' })
  const uStopEarly = add('uca', { ca: caStop, guide: 'provided', hazards: [h12], when: and(is(vRun, 'running')), context: 'while the patient depends on continuous infusion (e.g. a vasopressor)', constraint: 'Nurse must not stop a life-sustaining infusion without a replacement ready' })
  const uStopNot = add('uca', { ca: caStop, guide: 'not-provided', hazards: [h11], when: and(is(vCond, 'deteriorating'), is(vRun, 'running')), context: 'when the patient shows an adverse reaction', constraint: 'Nurse must stop the infusion at the first sign of an adverse reaction' })
  const uSilence = add('uca', { ca: caSilence, guide: 'provided', hazards: [h5], when: and(is(vAlarm, 'active'), is(vOcc, 'occluded')), constraint: 'Nurse must not silence an alarm before its cause is resolved' })
  b.set(caSilence, { notApplicable: [{ guide: 'not-provided', reason: 'An alarm that is not silenced stays audible; that cannot cause a hazard.' }] })
  // Server and maintenance
  const uSendUnv = add('uca', { ca: caSend, guide: 'provided', hazards: [h13], when: and(is(vVer, 'false')), constraint: 'Server must send only orders that pharmacy has verified' })
  const uSendUnauth = add('uca', { ca: caSend, guide: 'provided', hazards: [h2], when: and(is(vSrc, 'unauthorised')), context: 'the order was not issued by an authorised prescriber', constraint: 'Server and pump must reject orders without a valid signature of an authorised issuer' })
  const uSendNot = add('uca', { ca: caSend, guide: 'not-provided', hazards: [h12], context: 'a changed order is not sent to the pump', constraint: 'Server must send every order change to the pump it is for' })
  const uLibBad = add('uca', { ca: caLib, guide: 'provided', hazards: [h31], when: and(is(vLib, 'tampered')), constraint: 'Server must only push a library that is signed and approved by the pharmacy committee' })
  const uLibOld = add('uca', { ca: caLib, guide: 'not-provided', hazards: [h31], when: and(is(vLib, 'outdated')), constraint: 'Server must push each approved library release to all pumps and track which version each runs' })
  const uFwBad = add('uca', { ca: caFw, guide: 'provided', hazards: [h32], when: and(is(vSw, 'tampered')), constraint: 'Only signed firmware may be installed' })
  const uFwRun = add('uca', { ca: caFw, guide: 'provided', hazards: [h12], when: and(is(vRun, 'running')), context: 'while the pump is infusing a patient', constraint: 'Firmware must never be installed while the pump is connected to a patient' })
  const uOrderWrong = add('uca', { ca: caOrder, guide: 'provided', hazards: [h11], context: 'with a rate or concentration that is a factor 10 off (decimal point, units)', constraint: 'Order entry must enforce library limits and require confirmation of out-of-range values' })
  b.set(caOrder, { notApplicable: [{ guide: 'stopped-too-soon', reason: 'Entering an order is instantaneous.' }] })
  void [uFast, uStopNot, uTooLate, uStartNot, uStopEarly, uSendNot, uLibOld, uOrderWrong, uWrongPt, uNone, uSoon, uLate, uStale, uStartUnv, uStartAir, uFwRun]
  tag(uOcc, 'critical')

  // ---------------------------------------------------------------- step 4: loss scenarios (several follow documented problems with real pumps)
  const sc = (init: Parameters<typeof add<'scenario'>>[1]) => add('scenario', init)
  const sStale = sc({ uca: uOcc, cause: 'feedback', element: ctrl, title: 'Occlusion sensor reading is stale after a sensor reconnect', adversarial: false, severity: 5, likelihood: 2, notes: 'FDA lists occlusion-detection failures among the reported infusion pump problems (fda.gov, "Examples of reported infusion pump problems").' })
  const sPrime = sc({ uca: uOcc, cause: 'process-model', element: ctrl, title: 'Controller ignores the occlusion flag while it is still in priming mode', severity: 4, likelihood: 2 })
  const sSpoof = sc({ uca: uOcc, cause: 'feedback', element: fbPress, title: 'Attacker spoofs occlusion feedback to mask a blockage', adversarial: true, stride: ['Spoofing', 'Tampering'], threat: 'Man-in-the-middle on the sensor bus or a compromised sensor module', severity: 5, likelihood: 2 })
  const sLowFlow = sc({ uca: uOcc, cause: 'control-algorithm', element: ctrl, title: 'Pressure threshold is too high for a low-rate infusion, so the occlusion is detected late', severity: 4, likelihood: 3, notes: 'Known weakness of pressure-based occlusion detection: at low rates the pressure builds slowly and the alarm is delayed; the stored pressure is released as a bolus when the occlusion clears (FDA, "Examples of reported infusion pump problems").' })
  const sAirFn = sc({ uca: uAir, cause: 'feedback', element: fbAir, title: 'Air sensor does not detect foam or micro-bubbles, or is not seated properly', severity: 5, likelihood: 2, notes: 'Air-in-line alarm failures appear in the FDA\'s reported infusion pump problems.' })
  const sEmpty = sc({ uca: uLong, cause: 'feedback', element: fbLevel, title: 'Level estimate drifts, so the pump keeps running on an empty container', severity: 4, likelihood: 3 })
  const sKey = sc({ uca: uHigh, cause: 'feedback', element: fbStatus, title: 'A keypad bounce enters a digit twice and the nurse does not notice', severity: 5, likelihood: 2, notes: 'Real case: Alaris SE pumps (Cardinal Health) had a keypad that could record one key press twice, turning e.g. 3.5 into 33.5 (a tenfold overdose); the FDA seized about 1,300 units and the company halted production (ISMP "double key bounce"). The display echo is the only check.' })
  const sCustom = sc({ uca: uHigh, cause: 'process-model', element: nurse, title: 'Nurse believes the drug library protects every infusion, but a custom concentration bypasses its limits', severity: 5, likelihood: 3, notes: 'ISMP warns that custom concentrations in smart pumps bypass the drug library\'s dose limits unless hard stops cover them.' })
  const sAlarmFatigue = sc({ uca: uSilence, cause: 'process-model', element: nurse, title: 'Alarm fatigue: nuisance alarms make the nurse silence a real occlusion alarm', severity: 4, likelihood: 4, notes: 'Alarm fatigue on medical devices is a recurring finding in patient-safety reports; The Joint Commission issued a sentinel event alert on alarm safety (2013).' })
  const sSwapped = sc({ uca: uStale, cause: 'other-controller', element: presc, title: 'A verbal order change is not passed on to the nurse who runs the pump', severity: 4, likelihood: 3 })
  const sAutoVerify = sc({ uca: uSendUnv, cause: 'control-algorithm', element: his, title: 'Pharmacy backlog: urgent orders are auto-sent before verification', severity: 4, likelihood: 3 })
  const sReplay = sc({ uca: uSendUnauth, title: 'Attacker replays a captured order message with a high rate', adversarial: true, stride: ['Spoofing', 'Tampering'], threat: 'Attacker on the hospital wireless network captures an order message and resends it; the pump does not check message freshness', severity: 5, likelihood: 3 })
  const sRogue = sc({ uca: uSendUnauth, title: 'A rogue device on the ward network sends therapy changes the pump accepts without authentication', adversarial: true, stride: ['Spoofing', 'Elevation of privilege'], threat: 'Unauthenticated network service on the pump', severity: 5, likelihood: 3, notes: 'Real case: in 2015 the FDA and ICS-CERT warned that Hospira LifeCare PCA3/PCA5 pumps could be reconfigured remotely (improper authorization, insufficient verification of data authenticity); the FDA later advised against using the Symbiq model for security reasons.' })
  const sLib = sc({ uca: uLibBad, title: 'Attacker pushes a modified drug library with raised hard limits', adversarial: true, stride: ['Tampering', 'Elevation of privilege'], threat: 'Library transfer is unauthenticated and the pump does not check a signature', severity: 5, likelihood: 3, notes: 'The same 2015 Hospira advisories describe unauthorised changes to the drug library on the pump as the impact: raised limits let an overdose pass the pump\'s checks.' })
  const sLibOld = sc({ uca: uLibOld, cause: 'feedback', element: fbLibRep, title: 'The server does not notice that a pump kept the old library after a failed update', severity: 3, likelihood: 3 })
  const sFw = sc({ uca: uFwBad, title: 'Attacker installs modified firmware through service mode using a shared service password', adversarial: true, stride: ['Tampering', 'Elevation of privilege'], threat: 'Hard-coded or default service credentials; unsigned firmware accepted', severity: 5, likelihood: 2, notes: 'Hard-coded credentials and unsigned update images are recurring findings in published advisories on networked infusion pumps.' })
  const sRansom = sc({ uca: uSendUnauth, title: 'Ransomware on the hospital network takes the pump server down and floods pumps with malformed messages', adversarial: true, stride: ['Denial of service'], threat: 'Unpatched hospital systems', severity: 4, likelihood: 3, notes: 'WannaCry (2017) disrupted hospital IT and devices, showing that unpatched systems on clinical networks are reachable.' })
  const sFree = sc({ scenarioType: 'ca', ca: caDrive, hazards: [h11], cause: 'controlled-process', element: caDrive, title: 'Free flow: the administration set is loaded wrongly or the door opened, so gravity delivers the drug without the motor', severity: 5, likelihood: 2, notes: 'Free flow when a set is removed from or badly seated in a pump is a long-standing reported hazard (FDA, ISMP); anti-free-flow clamps exist for it.' })
  const sStall = sc({ scenarioType: 'ca', ca: caDrive, hazards: [h12], cause: 'actuator', element: caDrive, title: 'Motor drive stalls or loses torque although "Drive motor" is issued', severity: 4, likelihood: 2 })
  const sBack = sc({ scenarioType: 'ca', ca: caDrive, hazards: [h11], cause: 'controlled-process', title: 'Back-pressure from a kinked line combined with a manual bolus overrides the commanded rate', severity: 4, likelihood: 2 })
  const sEave = sc({ scenarioType: 'ca', ca: caSend, hazards: [h4], cause: 'delivery', element: caSend, title: 'Order message with patient name and drug crosses the wireless network unencrypted', adversarial: true, stride: ['Information disclosure'], threat: 'Passive eavesdropping on the ward Wi-Fi', severity: 3, likelihood: 4, notes: 'Cleartext transmission and weak network security on pumps are repeatedly listed in advisories (FDA premarket and postmarket cybersecurity guidance).' })
  const sLeft = sc({ scenarioType: 'ca', ca: caSend, hazards: [h4], cause: 'environment', element: ctrl, title: 'Patient identifiers stay on the pump after discharge and are read out when the device is passed on or sold', adversarial: true, stride: ['Information disclosure'], threat: 'Physical access to a decommissioned pump', severity: 2, likelihood: 3 })
  const sLibNoAct = sc({ scenarioType: 'ca', ca: caLib, hazards: [h31], cause: 'receiver', element: ctrl, title: 'Pump accepts the library file but falls back to the old copy after a power cycle', severity: 3, likelihood: 2 })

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
  const req = (title: string, sources: Id[], type: 'requirement' | 'mitigation' = 'requirement', extra = {}) => add('requirement', { title, sources: sources as never, type, ...extra })
  req('Pump must authenticate every therapy-changing message (orders, library, firmware) with a signature or mutually authenticated channel', [c2, sRogue, sReplay], 'mitigation', { description: `Derived from ${mention(c2)}; closes ${mention(sRogue)}.`, status: 'review' })
  req('Order messages carry a strictly increasing counter and a timestamp; the pump rejects any message that is not newer than the last accepted one', [sReplay], 'mitigation')
  req('Drug library is signed by the pharmacy committee key; the pump verifies the signature before it installs the library and keeps the old one if it fails', [c31, sLib, sLibNoAct], 'mitigation')
  req('Pump reports its library version to the server after every update and at every connection; the server flags pumps on an old version', [sLibOld])
  req('Firmware images are signed; the boot loader refuses unsigned images and service mode needs a per-device, per-session credential', [c32, sFw], 'mitigation')
  req('Hard limits of the drug library apply to every rate entered at the keypad, received from the server or set by custom concentration', [sCustom, uHigh], 'requirement')
  req('Display echoes the entered rate in large type and the pump asks for confirmation of high-alert rates; double entry is debounced in hardware', [sKey], 'mitigation')
  req('Occlusion pressure threshold scales with the programmed rate; on release the pump retracts to relieve stored pressure', [sLowFlow], 'requirement')
  req('Occlusion detection stays active in priming mode with its own threshold', [sPrime], 'requirement')
  req('Occlusion and air flags are checked for plausibility against the measured flow; implausible readings raise an alarm', [sStale, sSpoof, sAirFn], 'mitigation')
  req('Container volume is re-estimated from the delivered volume; the pump alarms at 10 % remaining and stops at empty', [sEmpty], 'requirement')
  req('Alarms that are silenced return after 2 minutes while the cause persists; the nurse station sees all silenced alarms', [sAlarmFatigue], 'mitigation')
  req('An order change is pushed to the pump as a pending change that the nurse must accept; the pump shows both old and new order', [sSwapped], 'mitigation')
  req('The server sends an order to the pump only after pharmacy verification, otherwise it requires an explicit override with a second signature', [sAutoVerify], 'requirement')
  req('The administration set clamps automatically when the pump door opens or the set is removed', [sFree], 'requirement')
  req('All pump traffic is encrypted (TLS 1.2 or higher); patient identifiers are wiped on discharge and on decommissioning', [c4, sEave, sLeft], 'mitigation')
  req('The pump keeps delivering at its last valid rate and alarms when the server is unreachable; malformed messages are dropped without side effects', [sRansom], 'mitigation')
  add('assumption', { title: 'Nurse verifies the prescription and the displayed rate before starting', about: [nurse], status: 'review' })
  add('assumption', { title: 'The pump network is segmented from guest and office networks', about: [his, ctrl], description: 'If this does not hold, adversarial scenarios become far more likely.' })
  add('assumption', { title: 'Biomedical engineering updates firmware only while the pump is not connected to a patient', about: [biomed] })
  add('assumption', { title: 'Law: nothing flows through an occluded line or out of an empty container', role: 'invariant', about: [patient, line], when: and(implies(is(vOcc, 'occluded'), eq(variable(vFlow), num(0))), implies(le(variable(vVol), num(0)), eq(variable(vFlow), num(0)))) })
  add('assumption', { title: 'Law: an occluded line or air in the line is never a usable line', role: 'invariant', about: [line], when: or(and(is(vOcc, 'clear'), is(vAir, 'false')), isNot(vLine, 'usable')) })
  add('assumption', { title: 'Start of a therapy: the pump is stopped, silent, with genuine firmware and a current library, and the line is clear', role: 'initial', about: [pump, line], when: and(is(vRun, 'stopped'), is(vAlarm, 'none'), is(vSw, 'genuine'), is(vLib, 'current'), is(vOcc, 'clear'), is(vAir, 'false'), is(vSrc, 'authorised'), is(vData, 'protected'), eq(variable(vFlow), num(0))) })
  add('assumption', { title: 'The attacker has access to the ward wireless network, but not to the pump\'s physical ports', about: [ctrl] })
  void [sBack, h1]
  return b.project
}

const cmpNe = (a: Id<'variable'>, c: Id<'variable'>) => ({ k: 'cmp' as const, op: '≠' as const, l: variable(a), r: variable(c) })
