import { projectBuilder } from '../builder/build'
import { mention } from '../../base/mention'
import { Lane, stateOf } from '../../trace/lane'
import { typeSpec } from '../../types/typeSpec'
import { and, eq, gt, implies, is, isNot, ite, le, not, num, oneOf, or, param, primed, val, variable } from '../../expr/build'
import type { Expr } from '../../expr/ast'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'
import type { TraceEvent } from '../../trace/types'

/**
 * Aerial refueling: the Boom Control Unit (BCU) of a tanker, after J. Thomas, "STPA Tutorial Exercise: Aerial Refueling", MIT (2020).
 * Losses, hazards, control structure (Boom Operator, BCU with load alleviation, boom), the unsafe control actions of the tutorial's
 * tables (operator: BCU On/Off, manual movement; BCU: control surface movement) and its causal scenarios (the BCU believes the boom is not
 * in contact: double pulse, missed pulse, toggle on disconnect; the KC-10 and "another event" incidents) follow the tutorial.
 * What the tutorial leaves open ("TBD", "[…]") is made formal and marked illustrative: the limits (LimitH, LimitHH), the load limit,
 * the domain model, conditions, operations with their effects, the control algorithm, laws, initial state and scenario traces.
 */
export function boomExampleProject(): Project {
  const b = projectBuilder({
    name: 'Aerial refueling: tanker boom (Thomas tutorial)',
    description: 'Boom operation of a tanker (KC-30 like): the Boom Operator flies the boom with a stick; the Boom Control Unit (BCU) passes the stick movement on in FREE FLIGHT and automatically flies the boom to null the tip load when COUPLED (load alleviation). The BCU toggles between the two modes on each pulse of the coupling sensor, or on the operator\'s Toggle Mode command. Follows J. Thomas, "STPA Tutorial Exercise: Aerial Refueling" (MIT, 2020); fully formal: domain model, typed variables, conditions on hazards and UCAs, operations, control algorithm and scenario traces. Values the tutorial leaves TBD (limits, loads, thresholds) are illustrative. Out of scope as in the tutorial: pilots, mission planning, the tanker flight control system and the receiver\'s flight path.',
  })

  /* ---- step 1: losses, hazards, constraints (tutorial slide "Define Purpose of the Analysis") */
  const L1 = b.loss('Loss of life or injury')
  const L2 = b.loss('Damage to aircraft')
  const L3 = b.loss('Loss of refueling mission')
  const H1 = b.hazard('Aircraft violate minimum separation for refueling', [L1, L2, L3])
  const H2 = b.hazard('Aircraft airframe integrity is degraded', [L1, L2, L3], { description: 'The boom is loaded or moved beyond what its structure is designed for (mechanical limits, tip load).' })
  const H3 = b.hazard('Boom does not follow the operator\'s commands', [L3], { description: 'Added to the tutorial\'s two hazards: the operator cannot fly the boom to the receptacle (fine tracking), so no fuel can be transferred.' })
  const C1 = b.constraint('Aircraft must maintain minimum separation during refueling', H1)
  b.constraint('Boom structure must not be loaded or moved beyond its limits', H2)
  b.constraint('Boom must follow the operator\'s stick commands during fine tracking', H3)
  void C1

  /* ---- domain model: the physical situation, no BCU concepts */
  const boom = b.entity('Boom', { description: 'The telescoping boom of the tanker with its control surfaces; flies like a glider behind the tanker. Mechanical limits about 10° left/right, 15° up/down, extension 23 ft (7.6 m). Designed to disconnect mechanically from the receiver at 5 tons tension.' })
  const receiver = b.entity('Receiver aircraft', { description: 'The aircraft being refueled (for example an F-16 or B-1).' })
  const stick = b.entity('Control stick', { description: 'The boom flight control stick at the Boom Operator station.' })
  const rContact = b.relationship('is in contact with', boom, receiver, '0..1', '0..1', { description: 'The boom tip is inserted in the receiver\'s receptacle (coupled).', lifetime: 'comes-and-goes' })
  const vContact = b.predicate(rContact)
  const vPos = b.variable(boom, 'Position', { states: ['follows stick', 'not following stick', 'beyond mechanical limits'], definition: 'Whether the boom is where the stick commands, is still moving there or moves without a stick command, or has gone beyond its mechanical limits.' })
  const vLoad = b.variable(boom, 'Tip load', { type: 'range', min: 0, max: 10, unit: 't', definition: 'Force on the boom tip: air loads on a free boom, contact loads while coupled. Illustrative scale; the boom disconnects mechanically at 5 t tension.' })
  const vSwitch = b.variable(boom, 'Flight control switch', { states: ['on', 'off'], definition: 'The BCU (flight control) on/off switch at the operator station. Off: the BCU is disabled and the control surfaces are neutral.' })
  const vStick = b.variable(stick, 'Stick deflection', { type: 'range', min: 0, max: 100, unit: '%', definition: 'How far the operator holds the stick from its rest position (0 = at rest).' })
  const vSep = b.variable(receiver, 'Separation', { states: ['adequate', 'below minimum'], definition: 'Distance between the receiver, the tanker and the boom relative to the minimum for refueling.' })

  /* ---- named values from the tutorial's "Formal STPA" table (TBD there; illustrative here) */
  const LIMIT_H = 20, LIMIT_HH = 60
  const limit = (title: string, description: string, v: number): (() => Expr) => { const def = b.definition(title, { description, params: [], body: num(v) }); return () => ({ k: 'call', def, args: [] }) }
  const limitH = limit('LimitH', `Movement strength (${LIMIT_H} %) that leads to damage when coupled with the receiver. Illustrative: the tutorial says TBD.`, LIMIT_H)
  const limitHH = limit('LimitHH', `Movement strength (${LIMIT_HH} %) that leads to damage when not coupled. Illustrative: the tutorial says TBD.`, LIMIT_HH)
  const strength = param('strength')
  const stickAtRest = (v: Id<'variable'>) => eq(variable(v), val('0'))
  const stickMoved = (v: Id<'variable'>) => gt(variable(v), val('0'))

  /* ---- hazard conditions */
  b.set(H1, { when: is(vSep, 'below minimum') })
  b.set(H2, { when: or(is(vPos, 'beyond mechanical limits'), gt(variable(vLoad), val('3'))) })
  b.set(H3, { when: and(is(vContact, 'false'), stickMoved(vStick), is(vPos, 'not following stick')) })

  /* ---- control structure (tutorial: "Our control structure", with the Toggle Mode command of the automated design) */
  const operator = b.node('Boom Operator', 'controller', { description: 'Air Refueling Officer (ARO), primary operator; flies the boom with the stick and watches it on the 3D video.' })
  const bcu = b.node('Boom Control Unit (BCU)', 'controller', { description: 'Computer that passes the stick movement on in FREE FLIGHT and flies the boom to null the tip load when COUPLED.' })
  const stickN = b.node('Boom flight control stick', 'process', { entities: [stick] })
  const boomN = b.node('Boom', 'process', { entities: [boom] })
  const recvN = b.node('Receiver aircraft', 'external', { entities: [receiver] })

  const caOnOff = b.ca('BCU On/Off Cmd', operator, bcu, { actuator: 'Flight control switch', duration: 'instantaneous', description: 'Switch the BCU on or off.', params: [{ name: 'state', ...typeSpec({ type: 'enum', states: ['on', 'off'] }) }] })
  const caToggle = b.ca('Toggle Mode Cmd', operator, bcu, { actuator: 'Toggle mode button', duration: 'instantaneous', description: 'Toggle between FREE FLIGHT and COUPLED mode (also sent by the receiver on disconnect, through the coupling sensor pulse).' })
  const caManual = b.ca('Manual Movement Cmd', operator, stickN, { actuator: 'Operator\'s hand', duration: 'continuous', affects: [vStick], description: 'Move the stick (manual boom position).', params: [{ name: 'strength', ...typeSpec({ type: 'range', min: 0, max: 100, unit: '%' }) }] })
  const caMove = b.ca('Control Surface Movement Cmd', bcu, boomN, { actuator: 'Boom control surfaces', duration: 'continuous', affects: [vPos, vLoad], description: 'Move the boom control surfaces (x, y, z).', params: [{ name: 'strength', ...typeSpec({ type: 'range', min: 0, max: 100, unit: '%' }) }] })

  const fbVideo = b.feedback('Visual position (3D video)', boomN, operator, { sensor: '3D video cameras' })
  const fbFeel = b.feedback('Synthetic feedback feel, boom coupled', bcu, operator, { sensor: 'Stick force feel and display', description: 'The BCU shows its mode (coupled or not) and lets the stick feel the boom. It reports the BCU\'s own belief, not the world, so it carries no signal about a world variable.' })
  const fbPulse = b.feedback('Boom contact sensed', boomN, bcu, { sensor: 'Coupling sensor', description: 'One pulse at each contact and each disconnect: the BCU toggles its mode on every pulse.' })
  const fbLoad = b.feedback('Boom force sensed', boomN, bcu, { sensor: 'Boom tip load sensors' })
  const fbStick = b.feedback('Stick position', stickN, bcu, { sensor: 'Stick transducer' })
  const fbSwitch = b.feedback('Flight control switch position', boomN, bcu, { sensor: 'Switch contact' })

  /* process model: what the controllers believe about the world */
  const sVideoContact = b.signal(fbVideo, vContact), sVideoPos = b.signal(fbVideo, vPos)
  const sLoad = b.signal(fbLoad, vLoad), sStick = b.signal(fbStick, vStick), sSwitch = b.signal(fbSwitch, vSwitch)
  void [sVideoContact, sVideoPos, sLoad, sStick, sSwitch, fbFeel]
  const bOpContact = b.belief(operator, vContact, { definition: 'The operator sees on the video whether the boom is coupled.' })
  const bOpPos = b.belief(operator, vPos, { definition: 'The operator sees whether the boom moves as commanded, or erratically and beyond its limits.' })
  const bContact = b.belief(bcu, vContact, { definition: 'BCU mode: true = COUPLED (load alleviation), false = FREE FLIGHT. Not sensed as a level: it flips on each pulse of the coupling sensor or Toggle Mode command.' })
  const bLoad = b.belief(bcu, vLoad), bStick = b.belief(bcu, vStick), bSwitch = b.belief(bcu, vSwitch)
  void bOpContact; void bOpPos

  /* ---- operations: what happens in the world, and what the realized control actions do */
  const rangeP = (name: string) => ({ name, entity: '' as Id<'entity'>, data: typeSpec({ type: 'range', min: 0, max: 100, unit: '%', states: [] }) })
  const opSwitch = b.operation('Switch BCU', { params: [{ name: 'state', entity: '' as Id<'entity'>, data: typeSpec({ type: 'enum', states: ['on', 'off'] }) }], post: [eq(primed(vSwitch), param('state'))] })
  const opToggle = b.operation('Toggle BCU mode', { description: 'The BCU flips its belief about the contact: on every pulse of the coupling sensor and on the operator\'s Toggle Mode command.', post: [eq(primed(bContact), ite(is(bContact, 'true'), val('false'), val('true')))] })
  const opStick = b.operation('Move stick', { params: [rangeP('strength')], post: [eq(primed(vStick), strength), eq(primed(vPos), ite(is(vPos, 'beyond mechanical limits'), val('beyond mechanical limits'), val('not following stick')))] })
  // the effect of the control surfaces: past LimitHH the boom leaves its limits; with the stick at rest any movement is unexpected; coupled, more than LimitH loads the tip
  const opMove = b.operation('Move control surfaces', {
    params: [rangeP('strength')],
    post: [
      eq(primed(vPos), ite(gt(strength, limitHH()), val('beyond mechanical limits'), ite(stickAtRest(vStick), val('not following stick'), val('follows stick')))),
      eq(primed(vLoad), ite(is(vContact, 'true'), ite(gt(strength, limitH()), val('4'), val('1')), variable(vLoad))),
    ],
  })
  b.set(caOnOff, { operation: opSwitch }); b.set(caToggle, { operation: opToggle }); b.set(fbPulse, { operation: opToggle })
  b.set(caManual, { operation: opStick, actuation: 'ideal' })
  // the control surfaces are a fallible actuator: command and effect are separate events
  b.set(caMove, { operation: opMove, actuation: 'explicit', latency: '200 ms' })
  b.operation('Boom makes contact', { spontaneous: true, pre: and(is(vContact, 'false'), isNot(vPos, 'beyond mechanical limits')), post: [eq(primed(vContact), val('true'))], description: 'The operator flies the boom probe into the receptacle.' })
  const opRecvDisc = b.operation('Receiver disconnects', { spontaneous: true, pre: is(vContact, 'true'), post: [eq(primed(vContact), val('false')), eq(primed(vLoad), val('0'))], description: 'The receiver pilot commands a disconnect (or the boom disconnects mechanically at 5 t).' })
  const opAir = b.operation('Air loads act on the free boom', { spontaneous: true, pre: is(vContact, 'false'), post: [oneOf(primed(vLoad), '0', '1', '2')], description: 'Normal air forces cause large, random and rapidly fluctuating loads on an uncoupled boom.' })
  const opRelease = b.operation('Operator releases stick', { spontaneous: true, post: [eq(primed(vStick), val('0'))] })
  b.operation('Boom strikes an aircraft', { spontaneous: true, pre: or(is(vPos, 'beyond mechanical limits'), and(is(vPos, 'not following stick'), stickAtRest(vStick))), post: [eq(primed(vSep), val('below minimum'))], description: 'A boom that is outside its limits, or moves with no stick command, hits the tanker or the receiver.' })

  /* ---- laws and initial state */
  b.assumption('Law: an uncoupled boom carries only air loads, up to 2 t', { role: 'law', about: [boom], when: implies(is(vContact, 'false'), le(variable(vLoad), val('2'))) })
  b.assumption('Start of refueling: boom free and at the stick position, no load, switch on, stick at rest, separation adequate; the BCU is in FREE FLIGHT and knows the switch and the stick', {
    role: 'initial', about: [boom, stick, receiver, bcu],
    when: and(is(vContact, 'false'), is(vPos, 'follows stick'), eq(variable(vLoad), val('0')), is(vSwitch, 'on'), stickAtRest(vStick), is(vSep, 'adequate'),
      is(bContact, 'false'), is(bSwitch, 'on'), stickAtRest(bStick), eq(variable(bLoad), val('0'))),
  })

  /* ---- control algorithm of the BCU (the tutorial's flaw: "when in contact, always compensate for all load feedback") */
  const algorithm: Expr = and(is(bSwitch, 'on'), or(and(is(bContact, 'true'), gt(variable(bLoad), val('1'))), and(is(bContact, 'false'), stickMoved(bStick))))
  b.set(caMove, { algorithm })

  /* ---- step 3: unsafe control actions (tutorial tables; contexts as in the "Formal STPA" table: boom in contact?, strength of movement, stick movement) */
  const inRange = and(gt(strength, limitH()), le(strength, limitHH()))
  // BCU: Control Surface Movement Cmd
  const u1 = b.uca(caMove, 'provided', { hazards: [H2], when: is(bContact, 'true'), argsWhen: inRange, constraint: 'BCU must not provide a movement above LimitH while the boom is in contact (can break the boom)' })
  const u2 = b.uca(caMove, 'provided', { hazards: [H2], when: null, argsWhen: gt(strength, limitHH()), constraint: 'BCU must not provide a movement above LimitHH (beyond the mechanical boom limits) in any situation' })
  const u3 = b.uca(caMove, 'provided', { hazards: [H1], when: and(is(bContact, 'false'), stickAtRest(bStick)), argsWhen: gt(strength, num(0)), constraint: 'BCU must not provide a movement command when the boom is not in contact and the operator does not move the stick', description: 'Tutorial UCA-2.' })
  const u4 = b.uca(caMove, 'provided', { hazards: [H2], when: is(bSwitch, 'off'), argsWhen: gt(strength, num(0)), constraint: 'BCU must not provide a movement command when the operator has turned the BCU off' })
  const u5 = b.uca(caMove, 'provided', { hazards: [H1], when: and(is(bContact, 'false'), stickMoved(bStick), not({ k: 'text', text: 'the BCU moves the boom in the direction of the stick' })), constraint: 'BCU must move the boom in the direction of the stick', override: 'BCU provides a movement command in the wrong direction (does not match the stick direction) when the boom is not in contact' })
  const u6 = b.uca(caMove, 'not-provided', { hazards: [H3], when: and(is(bContact, 'false'), stickMoved(bStick)), constraint: 'BCU must provide a movement command when the boom is not in contact and the operator moves the stick', description: 'Tutorial R-1.' })
  const u7 = b.uca(caMove, 'too-early-late', { hazards: [H3], when: and(is(bContact, 'false'), stickMoved(bStick)), override: 'BCU provides a movement command too late (more than TBD sec) after the operator moves the stick', constraint: 'BCU must provide the movement within TBD sec after the operator moves the stick', description: 'Tutorial UCA-10 (the delay is TBD there; formal time conditions need a number).' })
  const u8 = b.uca(caMove, 'stopped-too-soon', { hazards: [H1], when: and(is(bContact, 'false'), stickAtRest(bStick)), override: 'BCU continues providing the movement command too long after the boom reaches the position commanded by the stick', constraint: 'BCU must stop the movement when the boom reaches the position commanded by the stick' })
  const u9 = b.uca(caMove, 'not-provided', { hazards: [H2], when: and(is(bContact, 'true'), gt(variable(bLoad), val('3'))), constraint: 'BCU must provide a movement command that reduces the load when the load exceeds the limit' })
  // Boom Operator: BCU On/Off Cmd
  const o1 = b.uca(caOnOff, 'provided', { hazards: [H2], when: is(vContact, 'true'), argsWhen: eq(param('state'), val('off')), constraint: 'Operator must not turn the BCU off while it operates normally (coupled, alleviating the load)', override: 'Boom Operator provides BCU Off Cmd when the BCU operates normally (boom coupled, BCU load alleviating)' })
  const o2 = b.uca(caOnOff, 'not-provided', { hazards: [H2], when: is(vPos, 'beyond mechanical limits'), constraint: 'Operator must turn the BCU off when it provides movement commands that exceed the boom\'s structural limits', override: 'Boom Operator does not provide BCU Off Cmd when the BCU is providing movement commands that exceed the boom structural limits' })
  const o3 = b.uca(caOnOff, 'too-early-late', { hazards: [H2], when: is(vPos, 'beyond mechanical limits'), constraint: 'Operator must turn the BCU off immediately when the boom moves erratically', override: 'Boom Operator provides BCU Off Cmd too late after the BCU starts providing erratic movement commands' })
  // Boom Operator: Manual Movement Cmd
  const o4 = b.uca(caManual, 'provided', { hazards: [H2], when: is(vContact, 'true'), argsWhen: gt(strength, limitH()), constraint: 'Operator must not move the stick by more than LimitH while the boom is in contact (can break the boom)', override: 'Boom Operator provides excessive Manual Movement Cmd (above LimitH) when the boom is in contact (can break the boom)' })
  // Boom Operator: Toggle Mode Cmd
  const o5 = b.uca(caToggle, 'provided', { hazards: [H2], when: is(vContact, 'false'), constraint: 'Operator must not toggle to COUPLED while the boom is not in contact', description: 'Not in the tutorial tables; follows its second incident.' })
  const o6 = b.uca(caToggle, 'not-provided', { hazards: [H2], when: is(vContact, 'true'), constraint: 'Operator must toggle the mode when the boom is in contact but the BCU did not sense it', description: 'Not in the tutorial tables; follows its second incident.' })

  /* ---- step 4: loss scenarios, with traces */
  const w = (v: Id<'variable'>, x: string) => ({ [v]: x })
  const lanes = (...vs: Id<'variable'>[]) => vs.map((v) => Lane.variable(v))
  const effects = (opId: Id<'operation'>, args: Record<string, string>, what: TraceEvent['what'] = 'occurs'): TraceEvent => ({ on: opId, args, what })
  const ev = (on: Id<'ca' | 'feedback' | 'operation'>, what: TraceEvent['what'] = 'occurs', args?: Record<string, string>): TraceEvent => ({ on, what, ...(args ? { args } : {}) })
  const st = (t: string, note: string, values: Record<string, string>, events: TraceEvent[] = []) => ({ t, note, values: stateOf(values), events })
  const opMake = b.find('operation', 'Boom makes contact')
  const opStrike = b.find('operation', 'Boom strikes an aircraft')
  const start = { ...w(vContact, 'false'), ...w(vPos, 'follows stick'), ...w(vLoad, '0'), ...w(vSwitch, 'on'), ...w(vStick, '0'), ...w(vSep, 'adequate'), ...w(bContact, 'false'), ...w(bSwitch, 'on'), ...w(bStick, '0'), ...w(bLoad, '0') }

  // BCU believes the boom is not in contact (double pulse when the probe bounces), the operator moves the stick: movement above LimitH on a coupled boom
  const s1 = b.scenario(u1, 'The coupling sensor sends a double pulse when the boom makes contact (the probe bounces); the BCU toggles twice and believes the boom is not in contact (FREE FLIGHT) while it is. The operator moves the stick, which the BCU passes on as a movement above LimitH on the coupled boom.', { cause: 'feedback', element: fbPulse, severity: 5, likelihood: 3 })
  b.set(s1, { trace: {
    lanes: lanes(vContact, bContact, vStick, bStick, vLoad, vPos, bSwitch, vSwitch),
    steps: [
      st('0 s', 'FREE FLIGHT, the boom is not in contact.', { ...start }),
      st('1 s', `The boom makes contact; ${mention(fbPulse)} sends a pulse and the BCU toggles to COUPLED.`, {}, [ev(opMake), ev(fbPulse)]),
      st('2 s', `The probe bounces: ${mention(fbPulse)} sends a second pulse, the BCU toggles back to FREE FLIGHT although the boom is still in contact.`, {}, [ev(fbPulse)]),
      st('3 s', `The operator moves the stick by 40 % to follow the receiver; ${mention(fbStick)} tells the BCU.`, {}, [ev(caManual, 'occurs', { strength: '40' }), ev(fbStick)]),
      st('4 s', `Believing it is in FREE FLIGHT, the BCU passes the stick movement on: ${mention(u1)}.`, {}, [ev(caMove, 'occurs', { strength: '40' })]),
      st('5 s', 'The movement acts on the coupled boom: the tip load rises above the structural limit (H2).', {}, [effects(opMove, { strength: '40' })]),
    ] } })

  // Second incident of the tutorial: the missed contact pulse, then the disconnect pulse that toggles to COUPLED in free flight, then air loads
  const s2 = b.scenario(u2, 'The coupling sensor misses the pulse at contact, so the BCU stays in FREE FLIGHT while coupled. After the receiver commands a disconnect, its pulse toggles the BCU to COUPLED although the boom is free. The BCU senses air loads on the free boom, compensates them (positive feedback) and flies the boom beyond its mechanical limits.', { cause: 'process-model', element: bcu, severity: 5, likelihood: 2, description: 'The tutorial\'s "another event".' })
  b.set(s2, { trace: {
    lanes: lanes(vContact, bContact, vLoad, bLoad, vPos, vSep, bSwitch, vSwitch),
    steps: [
      st('0 s', 'FREE FLIGHT, the boom is not in contact.', { ...start }),
      st('1 s', `The boom makes contact but the pulse of ${mention(fbPulse)} is lost: the BCU stays in FREE FLIGHT.`, {}, [ev(opMake), ev(fbPulse, 'lost')]),
      st('2 s', `The receiver commands a disconnect; this pulse is sensed and the BCU toggles to COUPLED, but the boom is now free.`, {}, [ev(opRecvDisc), ev(fbPulse)]),
      st('3 s', `Air loads of 2 t act on the free boom; ${mention(fbLoad)} reports them.`, w(vLoad, '2'), [ev(opAir), ev(fbLoad)]),
      st('4 s', `The BCU compensates the "load" with a large movement: ${mention(u2)}.`, {}, [ev(caMove, 'occurs', { strength: '70' })]),
      st('5 s', 'The boom leaves its mechanical limits (H2).', {}, [effects(opMove, { strength: '70' })]),
      st('6 s', 'The boom strikes the tanker fuselage (H1).', {}, [ev(opStrike)]),
    ] } })

  // KC-10 event: the operator does not turn the BCU off
  const s3 = b.scenario(o2, 'The BCU keeps compensating wrong roll indications and drives the boom beyond its limits. The operator believes the boom is still marginally erratic, not near the structural limits, and wants to regain control of the boom movement; human reaction time and the missing indication of the proximity to the limits delay the switch-off.', { cause: 'process-model', element: operator, severity: 5, likelihood: 3, description: 'Tutorial: KC-10 tanker event, 1 Nov 2016 (the boom detached from the fuselage; $6.52 million).' })
  b.set(s3, { trace: {
    lanes: lanes(vContact, bContact, vLoad, bLoad, vPos, vSwitch, bSwitch),
    steps: [
      st('0 s', 'The BCU is in COUPLED mode after a contact; the boom has been disconnected, air loads act on it.', { ...start, ...w(bContact, 'true'), ...w(vLoad, '2'), ...w(bLoad, '2') }),
      st('1 s', 'The boom starts moving erratically; the BCU keeps compensating.', {}, [ev(caMove, 'occurs', { strength: '80' })]),
      st('2 s', 'The boom is outside its mechanical limits.', {}, [effects(opMove, { strength: '80' })]),
      st('3 s', `The operator does not turn the BCU off: ${mention(o2)}.`, {}, [ev(caOnOff, 'absent')]),
    ] } })

  // Operator moves the stick on a coupled boom
  const s4 = b.scenario(o4, 'The operator develops the habit to release the stick upon contact (per procedure) and, when the boom does not couple in the BCU, the stick (FREE FLIGHT) is passed on as a movement above LimitH on the coupled boom. The operator does not know that the BCU did not sense the contact.', { cause: 'process-model', element: operator, severity: 4, likelihood: 3 })
  b.set(s4, { trace: {
    lanes: lanes(vContact, bContact, vStick, bStick, vLoad, vPos, bSwitch, vSwitch),
    steps: [
      st('0 s', 'FREE FLIGHT.', { ...start }),
      st('1 s', `The boom makes contact; the pulse of ${mention(fbPulse)} is lost, so the BCU stays in FREE FLIGHT.`, {}, [ev(opMake), ev(fbPulse, 'lost')]),
      st('2 s', `The operator moves the stick by 40 % although the boom is in contact: ${mention(o4)}.`, {}, [ev(caManual, 'occurs', { strength: '40' }), ev(fbStick)]),
      st('3 s', 'The BCU, in FREE FLIGHT, passes the movement on.', {}, [ev(caMove, 'occurs', { strength: '40' })]),
      st('4 s', 'Tip load above the limit (H2).', {}, [effects(opMove, { strength: '40' })]),
    ] } })

  // CA scenario: the control surfaces do not execute the command
  const s5 = b.caScenario(caMove, [H3], 'The boom control surface actuator does not execute the movement command (hydraulic failure, no power), so the boom does not follow the stick although the BCU sends the command.', { cause: 'actuator', element: boomN })
  b.set(s5, { trace: {
    lanes: lanes(vContact, bContact, vStick, bStick, vPos, bSwitch, vSwitch),
    steps: [
      st('0 s', 'FREE FLIGHT, the operator is flying the boom to the receptacle.', { ...start }),
      st('1 s', `The operator moves the stick by 30 %; ${mention(fbStick)} tells the BCU.`, {}, [ev(caManual, 'occurs', { strength: '30' }), ev(fbStick)]),
      st('2 s', `The BCU sends ${mention(caMove)}.`, {}, [ev(caMove, 'occurs', { strength: '30' })]),
      st('3 s', 'The actuator does not respond: the boom does not follow the stick (H3).', {}, [effects(opMove, { strength: '30' }, 'absent')]),
    ] } })

  // Security: the same effect through an attacker (tutorial: "Is this Safety or Security? Both!")
  const s6 = b.scenario(u1, 'An adversary spoofs the coupling sensor, sending a pulse when the boom is in contact so that the BCU toggles to FREE FLIGHT, and then lets the operator\'s stick movement load the coupled boom.', { cause: 'feedback', element: fbPulse, adversarial: true, stride: ['Spoofing', 'Tampering'], threat: 'An attacker injects pulses into the coupling sensor line, or replaces the sensor software.', severity: 5, likelihood: 1 })
  b.set(s6, { trace: {
    lanes: lanes(vContact, bContact, bSwitch, vSwitch),
    steps: [
      st('0 s', 'FREE FLIGHT.', { ...start }),
      st('1 s', 'Contact; the BCU toggles to COUPLED.', {}, [ev(opMake), ev(fbPulse)]),
      st('2 s', `The adversary injects a pulse; ${mention(fbPulse)} makes the BCU toggle to FREE FLIGHT.`, {}, [ev(fbPulse)]),
    ] } })

  /* ---- requirements (tutorial R-1, R-2, and from the scenarios) */
  b.requirement('BCU must provide a Movement Cmd within TBD sec after the Boom Operator moves the stick when the boom is not coupled', u6, { notes: 'Tutorial R-1 (UCA-10); verify: context boom not coupled, operator moves stick, BCU provides the command within TBD sec.' })
  b.requirement('BCU must not provide a Movement Cmd when the boom is not coupled and the Boom Operator has not moved the stick', u3, { notes: 'Tutorial R-2 (UCA-2).' })
  b.requirement('BCU must determine whether the boom is in contact from a level signal (not by toggling on pulses) and must ignore repeated pulses', [s1, s2], { notes: 'Answers the tutorial\'s generated question "How could the BCU determine the boom is not in contact?"' })
  b.requirement('BCU must compare the movement command to the limits for the receiving aircraft type before sending it', u2, { notes: 'Tutorial: "Compare movement/force to limits for receiving aircraft type"; the limit must also cover the case where the aircraft type is missing or wrong.' })
  b.requirement('Boom operator station must indicate the BCU mode and the proximity of the boom to its structural limits', s3, { notes: 'Tutorial asks "What features could we incorporate to mitigate these?"' })
  b.mitigation('Provide a boom disconnect that is independent of the BCU and of the operator\'s reaction time (automatic switch-off at excessive boom motion)', s3)
  b.requirement('The coupling sensor signal must be authenticated against spoofing and tampering', s6)
  void [recvN, opRelease, s4, s5, u4, u5, u7, u8, u9, o1, o3, o5, o6, u1]
  return b.project
}
