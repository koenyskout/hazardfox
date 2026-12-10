import { SCENARIO_NOTES } from './alarmScenarioNotes'
import { TRACE_NOTES, TRACE_PATCH } from './alarmTraceNotes'
import { say } from '../../lang/text/sentence'
import { draftTrace } from '../../simulation/traceDraft'
import { syncInstances } from '../../simulation/lanes'
import { universe } from '../../simulation/env'
import { ownerEnds } from '../../lang/typing'
import { projectBuilder } from '../builder/build'
import { Lane } from '../../trace/lane'
import { variableName } from '../../domain/names'
import { predicateOf } from '../../domain/relations'
import { defineType } from '../../domain/namedTypes'
import type { Id, Item } from '../../base/ids'
import type { Project } from '../../project/item'
import type { Variable } from '../../domain/variable'
import type { TraceEvent } from '../../trace/types'
import { typeSpec } from '../../types/typeSpec'
import { and, eq, every, ge, gt, heldFor, is, isNot, ite, lt, none, not, num, oneOf, or, param, primed, some, val, variable } from '../../expr/build'
import type { Expr } from '../../expr/ast'



/**
 * Burglary alarm for a house, managed by residents (keypad or mobile app) and a maintenance technician. The domain model only describes the
 * environment (house, openings, people and what they do, who may enter, the loud sound, whether people were warned): no alarm, siren, sensor, app
 * or account appears in it. System concepts (arming mode, user accounts) live in the control structure as internal variables of controllers.
 * H4 and H5 are stated on what a person who may not enter can know or hold (routine, means of entry), whatever way the alarm is involved.
 */
export function alarmExampleProject(): Project {
  const b = projectBuilder({
    name: 'Burglary alarm',
    description: 'A burglary alarm for a family house: a control unit with door and window contacts and a motion detector, a siren, residents who arm and disarm it with a keypad or a phone app, a cloud service behind the app that manages users, and a technician who maintains it. Complete and formal: the domain model describes only the environment (openings, people, who may enter, loud sound, warned people), with operations, conditions on all safety hazards, UCAs with contexts, scenarios (also adversarial, STPA-Sec) and requirements.',
  })

  /* ---- losses, hazards, constraints */
  const L1 = b.loss('Theft of or damage to property')
  const L2 = b.loss('Physical or psychological harm to a person', { description: 'A resident meets an intruder unwarned, or is threatened or hurt.' })
  const L3 = b.loss('Loss of privacy and security of the household', { description: 'Who is home, when, and how to get in becomes known to someone who should not know.' })
  const L4 = b.loss('Disturbance, cost and loss of trust from unwarranted alarms', { description: 'Neighbours, fines for false alarms, residents who stop taking the alarm seriously.' })

  const H1 = b.hazard('An intruder is in or entering the house and nobody who could respond has been warned', [L1, L2])
  const H11 = b.hazard('An intruder is inside, no resident is home, and no resident has been warned', [], { parent: H1 })
  const H12 = b.hazard('An intruder is inside while a resident is home who has not been warned', [], { parent: H1 })
  const H13 = b.hazard('An opening has been forced and no resident has been warned', [], { parent: H1 })
  const H2 = b.hazard('A loud warning sound is present while no intrusion is in progress', [L4])
  const H3 = b.hazard('A resident is warned of an intrusion although there has been no break-in', [L4])
  const H4 = b.hazard('A person who may not enter the house knows when and whether anybody is home', [L3, L1])
  const H5 = b.hazard('A person who may not enter the house has the means to get in (key, code, app access, or switched-off protection)', [L1, L3, L2])
  const H6 = b.hazard('An intrusion is in progress and nobody is responding to it', [L1, L2])
  const H7 = b.hazard('The police are called although there has been no break-in', [L4])
  b.constraint('An intruder inside an unoccupied house must lead to a warning of the residents', H11)
  b.constraint('An intruder inside a house with a resident at home must lead to a warning of that resident', H12)
  b.constraint('A forced opening must lead to a warning of the residents', H13)
  b.constraint('A loud warning sound must be present only while an intrusion is in progress', H2)
  b.constraint('Residents must be warned only of an intrusion that is happening', H3)
  b.constraint('A resident who is warned of an intrusion must respond to it (check the house or call the police)', H6)
  b.constraint('The police must be called only after the resident has checked that there is an intrusion', H7)
  b.constraint('Information about who is home and when must be given only to persons who may enter the house', H4)
  b.constraint('Only persons who may enter the house may hold the means to get in or to control its protection', H5)

  /* ---- domain model: the environment only */
  const house = b.entity('House', { description: 'The dwelling and its contents.' })
  const opening = b.entity('Opening', { many: true, parent: house, relation: 'part', description: 'A door or window through which a person can get in.' })
  const person = b.entity('Person', { many: true, description: 'Anyone who can be in or near the house: resident, guest, technician, intruder, delivery person.' })
  const rP = (r: Id<'relationship'>) => predicateOf(b.project, r)!.id as Id<'variable'>
  const vLives = rP(b.relationship('lives in', person, house, '*', '1', { description: 'The person is a resident of the house.', reading: '{1} lives in {2}' }))
  const vMay = rP(b.relationship('may enter', person, house, '*', '1', { description: 'The owner agrees that the person may be in the house unaccompanied (residents, invited guests, a technician during a visit). Ground truth, whatever anybody believes.', reading: '{1} may enter {2}' }))
  const vInside = rP(b.relationship('inside', person, house, '*', '1', { description: 'The person is in the house.', reading: '{1} is inside {2}' }))
  b.update((p) => defineType(p, 'enum', 'Position', { states: ['closed', 'open'] }))
  b.update((p) => defineType(p, 'enum', 'Arming mode', { states: ['away', 'stay'] }))
  b.update((p) => defineType(p, 'enum', 'User role', { states: ['resident', 'guest'] }))
  b.update((p) => defineType(p, 'enum', 'Response action', { states: ['check', 'police'] }))
  b.update((p) => defineType(p, 'range', 'Delay', { min: 0, max: 120, unit: 's' }))
  const vPos = b.variable(opening, 'Position', { states: ['closed', 'open'], enumType: 'Position', definition: 'Whether the door or window is shut.' })
  const vCond = b.variable(opening, 'Condition', { states: ['intact', 'forced'], definition: 'Forced: the opening was broken open, smashed or its lock defeated.' })
  const vIntent = b.variable(person, 'Intent', { states: ['harmless', 'to steal'], definition: 'What the person is after while in the house.' })
  const vWarned = b.variable(person, 'Warned of intrusion', { type: 'boolean', definition: 'The person has been told that an intruder is in or entering the house, and knows it.' })
  const vLoud = b.variable(house, 'Loud warning sound', { type: 'boolean', definition: 'A loud warning sound is audible in and around the house.' })
  const vTaken = b.variable(house, 'Valuables taken', { type: 'boolean', definition: 'Something of value was removed from the house by someone who may not.' })
  const vBreak = b.variable(house, 'Break-in happened', { type: 'boolean', definition: 'Since the house was last secured, someone who may not enter has been inside or an opening was forced. Stays until the break-in is dealt with.' })
  const vKnows = b.variable(person, 'Knows the household routine', { type: 'boolean', definition: 'The person knows whether people are home and when the house is empty.' })
  const vMeans = b.variable(person, 'Has means of entry', { type: 'boolean', definition: 'The person holds something that gets them in without force: a key, a door code, an app account, or protection that is switched off for them.' })
  const vResp = b.variable(house, 'Response', { states: ['none', 'checking', 'police'], definition: 'What is being done about an intrusion: nothing, somebody checks the house, or the police have been called.' })
  const vSomeone = b.variable(house, 'Someone inside', { type: 'boolean', computed: some('person', person, is(vInside, 'true', 'person')), definition: 'At least one person is in the house.' })

  // named conditions
  const D = (title: string, description: string, params: [string, Id<'entity'>][], body: Expr) => {
    const id = b.definition(title, { description, params: params.map(([name, entity]) => ({ name, entity })), body })
    return (...args: string[]): Expr => ({ k: 'call', def: id, args })
  }
  const intruder = D('intruder', 'A person is in the house and may not enter it.', [['person', person]], and(is(vInside, 'true', 'person'), is(vMay, 'false', 'person')))
  const residentHome = D('a resident is home', 'Some resident is in the house.', [], some('resident', person, and(is(vLives, 'true', 'resident'), is(vInside, 'true', 'resident'))))
  const forced = D('an opening is forced', 'Some door or window has been broken open.', [], some('opening', opening, is(vCond, 'forced', 'opening')))
  const unwarnedHome = D('an unwarned resident is home', 'Some resident is in the house and has not been warned of an intrusion.', [], some('resident', person, and(is(vLives, 'true', 'resident'), is(vInside, 'true', 'resident'), is(vWarned, 'false', 'resident'))))
  const noneWarned = D('no resident is warned', 'No resident has been warned of an intrusion.', [], none('resident', person, and(is(vLives, 'true', 'resident'), is(vWarned, 'true', 'resident'))))
  const intruderIn = some('person', person, intruder('person'))
  const intrusion = D('an intrusion is in progress', 'Someone who may not enter is in the house, or an opening has been forced.', [], or(intruderIn, forced()))
  const openSome = some('opening', opening, is(vPos, 'open', 'opening'))

  b.set(H6, { when: and(intrusion(), is(vResp, 'none')) })
  b.set(H7, { when: and(is(vResp, 'police'), not(intrusion())) })
  b.set(H1, { when: or(and(intruderIn, not(residentHome()), noneWarned()), and(intruderIn, unwarnedHome()), and(forced(), noneWarned())) })
  b.set(H11, { when: and(intruderIn, not(residentHome()), noneWarned()) })
  b.set(H12, { when: and(intruderIn, unwarnedHome()) })
  b.set(H13, { when: and(forced(), noneWarned()) })
  b.set(H2, { when: and(is(vLoud, 'true'), not(intrusion())) })
  b.set(H3, { when: and(is(vBreak, 'false'), some('resident', person, and(is(vLives, 'true', 'resident'), is(vWarned, 'true', 'resident')))) })
  b.set(H4, { when: some('person', person, and(is(vMay, 'false', 'person'), is(vKnows, 'true', 'person'))) })
  b.set(H5, { when: some('person', person, and(is(vMay, 'false', 'person'), is(vMeans, 'true', 'person'))) })

  // operations of the environment
  const opP = { name: 'opening', entity: opening }, perP = { name: 'person', entity: person }
  const O = 'opening', P = 'person'
  b.operation('Open opening', { spontaneous: true, params: [opP], pre: is(vPos, 'closed', O), post: [eq(primed(vPos, O), val('open'))] })
  b.operation('Close opening', { spontaneous: true, params: [opP], pre: is(vPos, 'open', O), post: [eq(primed(vPos, O), val('closed'))] })
  b.operation('Force opening', { spontaneous: true, params: [opP], pre: is(vCond, 'intact', O), post: [eq(primed(vCond, O), val('forced')), eq(primed(vPos, O), val('open')), eq(primed(vBreak), val('true'))] })
  b.operation('Repair opening', { spontaneous: true, params: [opP], pre: is(vCond, 'forced', O), post: [eq(primed(vCond, O), val('intact')), eq(primed(vPos, O), val('closed'))] })
  b.operation('Enter house', { spontaneous: true, params: [perP, opP], pre: and(is(vPos, 'open', O), is(vInside, 'false', P)), post: [eq(primed(vInside, P), val('true')), eq(primed(vBreak), ite(is(vMay, 'false', P), val('true'), variable(vBreak)))] })
  b.operation('Leave house', { spontaneous: true, params: [perP, opP], pre: and(is(vPos, 'open', O), is(vInside, 'true', P)), post: [eq(primed(vInside, P), val('false'))] })
  b.operation('Take valuables', { spontaneous: true, params: [perP], pre: and(is(vInside, 'true', P), is(vIntent, 'to steal', P)), post: [eq(primed(vTaken), val('true'))] })
  b.operation('Allow to enter', { spontaneous: true, params: [perP], pre: is(vMay, 'false', P), post: [eq(primed(vMay, P), val('true')), eq(primed(vMeans, P), val('true'))] })
  b.operation('Withdraw right to enter', { spontaneous: true, params: [perP], pre: and(is(vMay, 'true', P), is(vLives, 'false', P)), post: [eq(primed(vMay, P), val('false')), eq(primed(vBreak), ite(is(vInside, 'true', P), val('true'), variable(vBreak)))] })
  b.operation('Move in', { spontaneous: true, params: [perP], pre: is(vLives, 'false', P), post: [eq(primed(vLives, P), val('true')), eq(primed(vMay, P), val('true')), eq(primed(vMeans, P), val('true'))] })
  b.operation('Move out', { spontaneous: true, params: [perP], pre: is(vLives, 'true', P), post: [eq(primed(vLives, P), val('false'))] })
  b.operation('Learn household routine', { spontaneous: true, params: [perP], pre: is(vKnows, 'false', P), post: [eq(primed(vKnows, P), val('true'))] })
  b.operation('Obtain means of entry', { spontaneous: true, params: [perP], pre: is(vMeans, 'false', P), post: [eq(primed(vMeans, P), val('true'))] })
  b.operation('Lose means of entry', { spontaneous: true, params: [perP], pre: is(vMeans, 'true', P), post: [eq(primed(vMeans, P), val('false'))] })
  b.operation('Check the house', { spontaneous: true, params: [], pre: is(vResp, 'none'), post: [eq(primed(vResp), val('checking'))] })
  b.operation('Call the police', { spontaneous: true, params: [], pre: not(is(vResp, 'police')), post: [eq(primed(vResp), val('police'))] })
  b.operation('Secure house', { spontaneous: true, params: [], pre: and(is(vBreak, 'true'), not(intrusion())), post: [eq(primed(vResp), val('none')), eq(primed(vBreak), val('false')), every('resident', person, eq(primed(vWarned, 'resident'), val('false')))] })
  b.operation('Stand down', { spontaneous: true, params: [perP], pre: is(vWarned, 'true', P), post: [eq(primed(vWarned, P), val('false'))] })

  /* ---- control structure */
  const resident = b.node('Resident', 'controller', { entities: [person], description: 'A person who lives in the house and uses the alarm with a keypad or the phone app. Guests with an app account are treated alike.' })
  const tech = b.node('Technician', 'controller', { entities: [person], description: 'Installs, configures and maintains the alarm, on site or remotely through the cloud service.' })
  const cloud = b.node('App & cloud service', 'controller', { description: 'Phone app and the cloud service behind it: user accounts, invitations, remote control of the control unit, status for the app.' })
  const acu = b.node('Alarm control unit', 'controller', { description: 'Reads contacts and motion detector, keeps the arming mode, sounds the siren and sends alerts. Has a backup battery and a mobile data connection.' })
  const houseN = b.node('House and openings', 'process', { entities: [house, opening] })
  const people = b.node('People', 'external', { entities: [person] })
  const vMode = b.variable(acu, 'Mode', { layer: 'internal', states: ['disarmed', 'arming', 'armed away', 'armed stay', 'entry delay', 'alarm', 'service'], definition: 'Arming: exit delay running. Armed stay: openings monitored, motion detector off. Entry delay: an opening was opened while armed, the user may still disarm. Service: detection off for maintenance.' })

  const caArm = b.ca('Arm', resident, acu, { actuator: 'Keypad or phone app', duration: 'instantaneous', description: 'Arm the alarm in away or stay mode; an exit delay follows.', params: [{ name: 'mode', ...typeSpec({ type: 'enum', states: ['away', 'stay'], enumType: 'Arming mode' }) }] })
  const caDisarm = b.ca('Disarm', resident, acu, { actuator: 'Keypad or phone app', duration: 'instantaneous', description: 'Disarm with a code, tag or the app.' })
  const caBypass = b.ca('Bypass opening', resident, acu, { actuator: 'Keypad or phone app', duration: 'instantaneous', description: 'Exclude an opening (for example a window left open) from monitoring until the next disarm.' })
  const caInvite = b.ca('Invite user', resident, cloud, { actuator: 'Phone app', duration: 'instantaneous', description: 'Give a person an account in the app, as resident or guest.', params: [{ name: 'role', ...typeSpec({ type: 'enum', states: ['resident', 'guest'], enumType: 'User role' }) }] })
  const caRemove = b.ca('Remove user', resident, cloud, { actuator: 'Phone app', duration: 'instantaneous', description: 'Delete a person\'s account and codes.' })
  const caAuth = b.ca('Authorise user', cloud, acu, { actuator: 'Mobile data', duration: 'instantaneous', description: 'Register an app user and their code in the control unit so they can arm and disarm.' })
  const caRevoke = b.ca('Revoke user', cloud, acu, { actuator: 'Mobile data', duration: 'instantaneous', description: 'Remove a user and their code from the control unit.' })
  const caShow = b.ca('Show status & events', cloud, people, { actuator: 'Phone app and push messages', duration: 'continuous', affects: [vKnows], description: 'Show the holder of an app account the arming state, who is home and the event log, in the app and in push messages.' })
  const caSound = b.ca('Sound siren', acu, houseN, { actuator: 'Siren', duration: 'continuous', affects: [vLoud], description: 'Switch on the siren; it sounds until silenced or until its time limit.' })
  const caSilence = b.ca('Silence siren', acu, houseN, { actuator: 'Siren', duration: 'instantaneous', affects: [vLoud], description: 'Switch off the siren.' })
  const caRespond = b.ca('Respond to alert', resident, houseN, { actuator: 'Phone call to the police, or going to look', duration: 'instantaneous', description: 'React to an alert of an intrusion: check the house or call the police.', params: [{ name: 'how', ...typeSpec({ type: 'enum', states: ['check', 'police'], enumType: 'Response action' }) }] })
  const caService = b.ca('Start service mode', tech, acu, { actuator: 'Keypad or phone app', duration: 'instantaneous', description: 'Switch detection off so the technician can work.' })
  const caEndService = b.ca('End service mode', tech, acu, { actuator: 'Keypad or phone app', duration: 'instantaneous', description: 'Leave service mode; the unit returns to disarmed.' })
  const caUpdate = b.ca('Install update', tech, acu, { actuator: 'Maintenance port or remote', duration: 'continuous', description: 'Replace the control unit\'s software; it is out of function while the update runs.' })
  const caDelays = b.ca('Set delays', tech, acu, { actuator: 'Maintenance port or remote', duration: 'instantaneous', description: 'Set the entry and exit delay.', params: [{ name: 'entry', ...typeSpec({ type: 'range', min: 0, max: 120, unit: 's', rangeType: 'Delay' }) }, { name: 'exit', ...typeSpec({ type: 'range', min: 0, max: 120, unit: 's', rangeType: 'Delay' }) }] })

  const fbContacts = b.feedback('Opening contacts', houseN, acu, { sensor: 'Door and window contacts' })
  const fbBreach = b.feedback('Breach detection', houseN, acu, { sensor: 'Glass-break and vibration sensors' })
  const fbMotion = b.feedback('Movement', houseN, acu, { sensor: 'Motion detector' })
  const fbStatus = b.feedback('Status & events', acu, cloud, { sensor: 'Mobile data' })
  const fbView = b.feedback('View of the house', houseN, resident, { sensor: 'Eyes and ears' })
  const fbViewT = b.feedback('View of the house', houseN, tech, { sensor: 'Eyes and ears' })
  const fbSound = b.feedback('Alarm sound heard', houseN, resident, { sensor: 'Ears' })
  const fbAlert = b.feedback('Alert', acu, resident, { sensor: 'Push, SMS and keypad display', description: 'Tells the residents of an intrusion: a push message, an SMS and the keypad display.' })
  const fbShare = b.feedback('Status & event log', cloud, resident, { sensor: 'Phone app', description: 'Shows an app user the arming state, who is home, the event log and a camera-free house status.' })
  const fbReady = b.feedback('Ready light', acu, resident, { sensor: 'Keypad display', description: 'The keypad shows whether the house can be armed: green when all monitored openings are closed.' })
  const fbSeen = b.feedback('Seeing who is home', people, resident, { sensor: 'Eyes' })
  b.signal(fbContacts, vPos); b.signal(fbBreach, vCond); b.signal(fbMotion, vSomeone)
  b.signal(fbView, vPos); b.signal(fbView, vSomeone); b.signal(fbView, vCond); b.signal(fbStatus, vCond); b.signal(fbStatus, vSomeone); b.signal(fbViewT, vPos); b.signal(fbViewT, vSomeone); b.signal(fbSound, vLoud); b.signal(fbSeen, vInside); b.signal(fbReady, vPos); b.signal(fbAlert, vCond); b.signal(fbAlert, vSomeone); b.signal(fbShare, vSomeone)
  for (const node of [resident, cloud]) {
    b.belief(node, vMay, { definition: 'Inferred from invitations and removals: whom the owner has let in.' })
    b.belief(node, vLives, { definition: 'Known from the household the owner registered.' })
  }

  const vOff = b.variable(tech, 'Detection switched off by me', { layer: 'internal', type: 'boolean', definition: 'The technician started service mode and has not ended it.' })
  const vUpd = b.variable(tech, 'Update running', { layer: 'internal', type: 'boolean', definition: 'The maintenance tool shows that an update started by the technician has not finished.' })
  const vArmedSeen = b.variable(tech, 'Unit shows armed', { layer: 'internal', type: 'boolean', definition: 'The panel of the control unit shows an armed mode.' })
  const vPending = b.variable(tech, 'Security update pending', { layer: 'internal', type: 'boolean', definition: 'The manufacturer published a security update that is not installed yet.' })
  b.belief(resident, vMeans, { definition: 'The resident knows whom they gave a key, code or app account.' })
  b.belief(tech, vMay, { definition: 'From the work order: who may be in the house during the visit.' })
  b.belief(tech, vMeans, { definition: 'The technician knows which codes and accounts exist.' })
  b.belief(acu, vInside, { definition: 'Inferred from the motion detector and the last disarm.' })
  b.belief(acu, vMay, { definition: 'Inferred: whoever disarmed with a valid code or tag is entitled, motion without a preceding disarm is not.' })
  b.belief(acu, vLives, { definition: 'Taken from the list of codes registered for residents.' })
  b.belief(acu, vLoud, { definition: 'Inferred from its own siren commands.' })
  b.belief(acu, vBreak, { definition: 'Inferred from the event log since the last disarm.' })
  b.belief(cloud, vInside, { definition: 'Inferred from the reported events and the phone locations.' })
  b.belief(cloud, vMeans, { definition: 'Known from the accounts and codes it issued.' })
  b.belief(cloud, vKnows, { definition: 'Inferred from who was shown the status and event log.' })

  /* ---- operations realized by control actions */
  const opOn = b.operation('Loud warning sound starts', { pre: is(vLoud, 'false'), post: [eq(primed(vLoud), val('true'))] })
  const opOff = b.operation('Loud warning sound stops', { pre: is(vLoud, 'true'), post: [eq(primed(vLoud), val('false'))], spontaneous: true, description: 'Also without a command: the siren loses power or reaches its own time limit.' })
  // the siren is a fallible actuator (it can be damaged, latch, stick): the command and its effect are separate events
  b.set(caSound, { operation: opOn, actuation: 'explicit', latency: '1 s' }); b.set(caSilence, { operation: opOff, actuation: 'explicit', latency: '1 s' })

  /* ---- UCAs */
  const mode = (...s: string[]) => oneOf(variable(vMode), ...s)
  const someIn = is(vSomeone, 'true')
  const armed = mode('armed away', 'armed stay', 'entry delay')
  // Sound siren
  const s1 = b.uca(caSound, 'not-provided', { hazards: [H13, H11, H12], when: and(armed, forced()), constraint: 'The control unit must sound the siren when an opening is forced while armed', override: 'Control unit does not sound the siren when an opening is forced while armed' })
  const s2 = b.uca(caSound, 'not-provided', { hazards: [H11, H12], when: and(mode('armed away'), intruderIn), constraint: 'The control unit must sound the siren when an unentitled person is detected inside while armed away', override: 'Control unit does not sound the siren when a person who may not enter is inside while the house is armed away' })
  const s3 = b.uca(caSound, 'provided', { hazards: [H2], when: and(mode('armed away', 'armed stay'), not(intrusion())), constraint: 'The control unit must not sound the siren for a detection that is not an intrusion', override: 'Control unit sounds the siren while armed although nobody is intruding' })
  const s4 = b.uca(caSound, 'provided', { hazards: [H2], when: and(mode('service'), not(intrusion())), constraint: 'The control unit must not sound the siren during service mode', override: 'Control unit sounds the siren during service mode' })
  const s5 = b.uca(caSound, 'too-early-late', { hazards: [H11, H13], when: and(mode('entry delay'), forced()), constraint: 'The control unit must sound the siren immediately when an opening is forced, without waiting for the entry delay', override: 'Control unit sounds the siren only after the entry delay has run out, although an opening was forced during it' })
  const s6 = b.uca(caSound, 'too-early-late', { hazards: [H2], when: and(mode('entry delay'), not(intrusion()), someIn), constraint: 'The control unit must not sound the siren before the entry delay has expired', override: 'Control unit sounds the siren before the entry delay has run out, although nobody is intruding' })
  const s7 = b.uca(caSound, 'stopped-too-soon', { hazards: [H11, H12], when: and(mode('alarm'), intruderIn), constraint: 'The siren must keep sounding while the intruder is inside', override: 'Siren stops on its own (time limit, power loss) while the intruder is still inside', context: 'The siren stops without a silence command.' })
  const s8 = b.uca(caSound, 'stopped-too-soon', { hazards: [H2], when: and(ge(heldFor(is(vMode, 'alarm')), num(15, 'min')), not(intrusion())), constraint: 'The siren must stop after a legal maximum time (about 15 minutes)', override: 'Control unit keeps the siren sounding for more than 15 minutes' })
  const s9 = b.uca(caSound, 'not-provided', { hazards: [H11, H12], when: and(mode('entry delay'), intruderIn), constraint: 'The control unit must sound the siren when the entry delay runs out without a valid disarm', override: 'Control unit does not sound the siren when the entry delay runs out without a valid disarm, although an unentitled person is inside' })
  // Silence siren
  const q1 = b.uca(caSilence, 'not-provided', { hazards: [H2], when: and(is(vLoud, 'true'), not(intrusion())), constraint: 'The control unit must silence the siren when an entitled person disarms', override: 'Control unit does not silence the siren after the alarm has ended and nobody is intruding' })
  const q2 = b.uca(caSilence, 'provided', { hazards: [H11, H12], when: and(mode('alarm'), intruderIn), constraint: 'The control unit must not silence the siren while an intruder is inside', override: 'Control unit silences the siren on a disarm while an intruder is still inside', context: 'A disarm or silence request is received.' })
  // Respond to alert
  const n1 = b.uca(caRespond, 'not-provided', { hazards: [H6], when: intrusion(), constraint: 'The resident must respond to an alert of an intrusion', override: 'Resident does not call the police or look after an alert of an intrusion' })
  const n2 = b.uca(caRespond, 'provided', { hazards: [H7], when: not(intrusion()), constraint: 'The resident must check an alert before calling the police', argsWhen: eq(param('how'), val('police')), override: 'Resident calls the police without checking, although there has been no break-in' })
  const n3 = b.uca(caRespond, 'too-early-late', { hazards: [H6], when: forced(), constraint: 'The resident must respond immediately to an alert of an intrusion', override: 'Resident responds to an alert only after a long time, when the intruder has finished' })
  // Arm / Disarm / Bypass
  const r1 = b.uca(caArm, 'not-provided', { hazards: [H11], when: and(not(someIn), not(openSome)), constraint: 'The resident must arm the alarm when leaving the house empty and closed', override: 'Resident does not arm the alarm when leaving the house empty with everything closed' })
  const r2 = b.uca(caArm, 'provided', { hazards: [H3, H2], when: residentHome(), constraint: 'The resident must not arm away while people are staying inside', argsWhen: eq(param('mode'), val('away')), override: 'Resident arms the alarm in away mode while people are staying inside' })
  const r3 = b.uca(caArm, 'provided', { hazards: [H11, H13], when: openSome, constraint: 'The resident must close all openings before arming, or bypass them knowingly', override: 'Resident arms the alarm while an opening is still open' })
  const d1 = b.uca(caDisarm, 'not-provided', { hazards: [H2, H3], when: and(some('person', person, and(is(vInside, 'true', 'person'), is(vMay, 'true', 'person'))), not(intrusion())), constraint: 'A resident who enters the armed house must disarm the alarm', override: 'Resident does not disarm the alarm when entering the house, although nobody is intruding' })
  const d2 = b.uca(caDisarm, 'provided', { hazards: [H11, H12], when: intruderIn, constraint: 'The resident must not disarm the alarm while a person who may not enter is inside', override: 'Resident disarms the alarm while a person who may not enter is inside' })
  const d4 = b.uca(caDisarm, 'too-early-late', { hazards: [H2, H3], when: and(is(vLoud, 'true'), not(intrusion()), someIn), constraint: 'Residents must disarm before the entry delay expires', override: 'Resident disarms the alarm too late, after the entry delay has run out and the siren sounds' })
  const b1 = b.uca(caBypass, 'provided', { hazards: [H11, H13], when: and(not(someIn), openSome), constraint: 'The resident must not bypass an opening of an empty house that could be closed', override: 'Resident bypasses an open opening while nobody is home' })
  const b2 = b.uca(caBypass, 'not-provided', { hazards: [H12], when: and(openSome, someIn), constraint: 'The resident must bypass an open opening instead of dropping the whole stay mode', override: 'Resident does not bypass an open opening while staying at home and drops the stay mode instead' })
  // Users and access (cloud)
  const i1 = b.uca(caInvite, 'provided', { hazards: [H5], when: some('person', person, is(vMay, 'false', 'person')), constraint: 'The resident must invite only a person who may enter the house, and give the resident role only to residents', argsWhen: eq(param('role'), val('resident')), context: 'The invited person is one who may not enter the house.', override: 'Resident invites a person who may not enter the house, with the resident role' })
  const i2 = b.uca(caInvite, 'provided', { hazards: [H4, H5], when: some('person', person, and(is(vMay, 'false', 'person'), is(vMeans, 'false', 'person'))), constraint: 'An invitation must reach only the intended person', context: 'The invitation goes to a person who may not enter and holds no access yet, not to the one meant.', override: 'Resident sends an invitation that reaches a person who may not enter the house' })
  const i3 = b.uca(caInvite, 'not-provided', { hazards: [H3], when: some('person', person, and(is(vMay, 'true', 'person'), is(vMeans, 'false', 'person'))), constraint: 'The resident must invite a person who may enter and needs to disarm', context: 'The person will come in alone, e.g. a babysitter or a guest staying while the residents are away.', override: 'Resident does not invite a person who may enter the house but has no access yet' })
  const e1 = b.uca(caRemove, 'not-provided', { hazards: [H4, H5], when: some('person', person, and(is(vMay, 'false', 'person'), is(vMeans, 'true', 'person'))), constraint: 'The resident must remove a person who may no longer enter', context: 'The person kept their app account or code after their right to enter ended.', override: 'Resident does not remove a person who may no longer enter but still has access' })
  const e2 = b.uca(caRemove, 'provided', { hazards: [H3], when: some('person', person, and(is(vMay, 'true', 'person'), is(vMeans, 'true', 'person'))), constraint: 'Only persons who may no longer enter may be removed', override: 'Resident removes a person who may still enter' })
  const e3 = b.uca(caRemove, 'too-early-late', { hazards: [H5], when: some('person', person, and(is(vLives, 'false', 'person'), is(vMay, 'false', 'person'), is(vMeans, 'true', 'person'))), constraint: 'Access must be removed promptly when the right to enter ends', override: 'Resident removes access too late after the right to enter has ended' })
  const z1 = b.uca(caAuth, 'provided', { hazards: [H5], when: some('person', person, is(vMay, 'false', 'person')), constraint: 'The cloud service must authorise only users invited by a resident', context: 'The user to authorise is one who may not enter the house.', override: 'Cloud service authorises a user who may not enter the house' })
  const z2 = b.uca(caAuth, 'not-provided', { hazards: [H3], when: some('person', person, and(is(vMay, 'true', 'person'), is(vMeans, 'false', 'person'))), constraint: 'The cloud service must authorise users invited by a resident', override: 'Cloud service does not authorise a user who may enter the house but has no access yet' })
  const v1 = b.uca(caRevoke, 'not-provided', { hazards: [H5], when: some('person', person, and(is(vMay, 'false', 'person'), is(vMeans, 'true', 'person'))), constraint: 'The cloud service must revoke a user removed by a resident', context: 'A resident has removed the person, whose code is still in the control unit.', override: 'Cloud service does not revoke the access of a user who may no longer enter' })
  const v2 = b.uca(caRevoke, 'provided', { hazards: [H3], when: some('person', person, and(is(vMay, 'true', 'person'), is(vMeans, 'true', 'person'))), constraint: 'The cloud service must not revoke users who may enter', override: 'Cloud service revokes the access of a user who may still enter' })
  const v3 = b.uca(caRevoke, 'too-early-late', { hazards: [H5], when: some('person', person, and(is(vMay, 'false', 'person'), is(vMeans, 'true', 'person'))), constraint: 'A revocation must reach the control unit even when it is offline for some time', context: 'The removed person\'s code is still in the control unit because a revocation is pending.', override: 'Cloud service delivers a revocation to the control unit too late' })
  const w1 = b.uca(caShow, 'provided', { hazards: [H4], when: some('person', person, and(is(vMay, 'false', 'person'), is(vMeans, 'true', 'person'))), constraint: 'The cloud service must show the status and the event log only to persons who may currently enter the house', context: 'The account holder, or whoever holds their phone, may not enter the house.', override: 'Cloud service shows the status and the event log to a person who may not enter the house' })
  // Technician
  const t1 = b.uca(caService, 'provided', { hazards: [H11, H13], when: not(someIn), constraint: 'Service mode must be started only for work on site or a request from a resident', override: 'Technician starts service mode while nobody is home and no work is under way' })
  const t6 = b.uca(caService, 'not-provided', { hazards: [H2], when: is(vArmedSeen, 'true'), constraint: 'The technician must start service mode before testing detectors', override: 'Technician does not start service mode before testing the detectors of an armed house' })
  const t3 = b.uca(caEndService, 'not-provided', { hazards: [H11, H13], when: and(not(someIn), is(vOff, 'true'), is(vUpd, 'false')), constraint: 'The technician must end service mode before leaving', override: 'Technician does not end service mode before leaving the empty house' })
  const t4 = b.uca(caEndService, 'too-early-late', { hazards: [H12], when: and(is(vOff, 'true'), not(someIn)), constraint: 'Service mode must end when the visit ends', override: 'Technician ends service mode too late, after the visit has ended and nobody is home' })
  const t5 = b.uca(caEndService, 'provided', { hazards: [H11, H13], when: is(vUpd, 'true'), constraint: 'Service mode must not end while an update is running', override: 'Technician ends service mode while an update is running' })
  const p1 = b.uca(caUpdate, 'provided', { hazards: [H11, H12, H13], when: is(vArmedSeen, 'true'), constraint: 'An update must not be installed while the house is armed', override: 'Technician installs an update while the house is armed' })
  const p2 = b.uca(caUpdate, 'not-provided', { hazards: [H5], when: and(is(vPending, 'true'), is(vArmedSeen, 'false')), constraint: 'Security updates must be installed in time', override: 'Technician does not install a pending security update' })
  const p3 = b.uca(caUpdate, 'stopped-too-soon', { hazards: [H11, H12, H13], when: is(vUpd, 'true'), constraint: 'An interrupted update must leave a working unit', override: 'Update is stopped before it finishes, leaving the unit in a broken state' })
  const l1 = b.uca(caDelays, 'provided', { hazards: [H13], when: null, constraint: 'The entry delay must be short enough to warn before damage is done', argsWhen: gt(param('entry'), val('60')), context: 'In any house: the delay is the time an intruder has before the siren.', override: 'Technician sets an entry delay longer than 60 s' })
  const l2 = b.uca(caDelays, 'provided', { hazards: [H3], when: null, constraint: 'The entry delay must be long enough for a resident to disarm', argsWhen: lt(param('entry'), val('10')), context: 'In any house: residents need the delay to reach the keypad.', override: 'Technician sets an entry delay shorter than 10 s' })
  for (const [ca, guide, reason] of [
    [caArm, 'too-early-late', 'Arming early or late is covered by the exit delay.'], [caArm, 'stopped-too-soon', 'Instantaneous.'],
  ] as const) b.update((p) => ({ ...p, items: { ...p.items, [ca]: { ...p.items[ca], notApplicable: [...(p.items[ca] as { notApplicable: unknown[] }).notApplicable, { guide, reason }] } } as never }))

  /* ---- loss scenarios */
  type Cause = 'controller-failure' | 'control-algorithm' | 'process-model' | 'feedback' | 'other-controller'
  const sPet = b.scenario(s3, 'A pet or a draught triggers the motion detector: the signal says someone is inside, the house is empty', { cause: 'feedback', element: fbMotion })
  b.scenario(s1, 'The intruder enters through an opening whose contact is not installed or was taped over: the unit never sees the opening open', { cause: 'feedback', element: fbContacts, adversarial: true, stride: ['Tampering'] })
  b.scenario(s1, 'The unit lost its sensor link (flat battery in a wireless contact) and believes the opening is still closed', { cause: 'process-model', element: acu })
  b.scenario(s2, 'The motion detector is blocked or aimed at a curtain, so a person moving inside is not detected', { cause: 'feedback', element: fbMotion })
  b.scenario(s2, 'The motion detector has a blind spot along a wall, so the unit never sees the person inside, sounds no siren and sends no alert', { cause: 'feedback', element: fbMotion })
  const sBypass = b.scenario(b1, 'The resident bypassed a window "just for tonight", forgot, and the house stays armed with the window excluded for days', { cause: 'process-model', element: resident })
  b.scenario(s5, 'The firmware starts the entry delay for every opening event, including a breach detected by the glass-break sensor, and holds siren and alert back until it ends', { cause: 'control-algorithm', element: acu })
  b.scenario(s8, 'The unit crashes while the siren is on and the watchdog restarts it with the siren output latched on', { cause: 'controller-failure', element: acu })
  b.scenario(s7, 'The intruder cuts mains power and the backup battery is depleted: the unit stops, and so does the siren', { cause: 'other-controller', element: acu, adversarial: true, stride: ['Denial of service'] })
  const sTake = b.scenario(z1, 'An attacker takes over a resident\'s cloud account (credential stuffing) and invites themselves as resident', { cause: 'process-model', element: cloud, adversarial: true, stride: ['Spoofing', 'Elevation of privilege'] })
  const sFormer = b.scenario(v1, 'A former tenant or ex-partner still has an account and a code, because removal in the app does not remove the code from the control unit', { cause: 'control-algorithm', element: cloud, adversarial: false, stride: [] })
  const sLog = b.scenario(w1, 'The cloud service shows the event log to all accounts ever invited, not only to the current ones', { cause: 'control-algorithm', element: cloud, adversarial: false, stride: ['Information disclosure'] })
  const sLock = b.scenario(w1, 'A push notification with status details appears on the lock screen of a lost phone: the cloud service takes the phone\'s holder for the account owner', { cause: 'process-model', element: cloud, adversarial: false, stride: ['Information disclosure'] })
  const sCleaner = b.scenario(e1, 'The owner forgets that a former cleaner still has an app account, because the user list does not show when an account was last used', { cause: 'process-model', element: resident })
  const sUpdHang = b.scenario(p3, 'The technician\'s procedure has no step for an update that hangs: after half an hour they unplug the maintenance cable and leave', { cause: 'control-algorithm', element: tech })
  const sOffline = b.scenario(v3, 'The control unit is offline (mobile data outage, jammer) when the cloud service sends a revocation; the service marks the code revoked without a confirmation and makes no retry', { cause: 'process-model', element: cloud, adversarial: true, stride: ['Denial of service'] })
  const sAway = b.scenario(t3, 'The technician is called away before the end of the visit and believes the unit leaves service mode on its own', { cause: 'process-model', element: tech })
  const sShort = b.scenario(l2, 'The technician sets a very short delay to test the siren and forgets to restore it', { cause: 'process-model', element: tech })
  const c1 = b.caScenario(caSound, [H11, H12, H13], 'The siren is damaged or its wiring cut, so nothing sounds when it is commanded', { cause: 'actuator', element: caSound, adversarial: true, stride: ['Tampering'] })
  const c2 = b.scenario(n1, 'No mobile data coverage or a jammed connection: the push message and SMS are not delivered', { cause: 'feedback', element: fbAlert, adversarial: true, stride: ['Denial of service'] })
  const sSilent = b.scenario(n1, 'The resident has silenced notifications of the phone app, so a delivered alert goes unseen', { cause: 'feedback', element: fbAlert })
  const sReplay = b.caScenario(caDisarm, [H11, H12, H5], 'A disarm command from the app is replayed by an attacker after the legitimate disarm', { cause: 'delivery', element: caDisarm, adversarial: true, stride: ['Tampering', 'Repudiation'] })
  const sLatch = b.caScenario(caSilence, [H2], 'The siren is a latching model and stays on after the silence command', { cause: 'controlled-process', element: caSilence })
  const sRelay = b.caScenario(caSilence, [H2], 'The siren relay sticks closed after many switchings, so the siren keeps sounding after the silence command', { cause: 'actuator', element: caSilence })
  const sPhone = b.caScenario(caDisarm, [H5, H11, H12], 'A burglar steals the phone of a resident that is unlocked or has a weak PIN and disarms the alarm from the app; the control unit accepts the command like the resident\'s', { cause: 'receiver', element: caDisarm, adversarial: true, stride: ['Spoofing', 'Elevation of privilege'] })
  const sRemote = b.caScenario(caService, [H5, H11, H13], 'An attacker abuses the technician\'s remote maintenance access (stolen credentials, shared account) to switch the detection off; the control unit accepts the command as a test', { cause: 'receiver', element: caService, adversarial: true, stride: ['Spoofing', 'Elevation of privilege', 'Tampering'] })
  const sUpd = b.caScenario(caUpdate, [H11, H12, H13], 'The mobile data connection drops half way through a remote update started by the technician, and the unit boots a broken image', { cause: 'delivery', element: caUpdate })
  const sRevLost = b.caScenario(caRevoke, [H5], 'The revocation message is lost on the way to the control unit (mobile data outage, jammer) and the code stays valid', { cause: 'delivery', element: caRevoke, adversarial: true, stride: ['Denial of service'] })
  // one scenario for every remaining UCA
  const M: [Id<'uca'>, Cause, string, Id<'node' | 'feedback' | 'ca'>, boolean?][] = [
    [t6, 'process-model', 'The technician forgets to start service mode before testing the contacts, and the unit believes it is still armed', tech],
    [d1, 'control-algorithm', 'The resident does not take the beeping of the entry delay as a request to disarm and first puts the shopping away', resident],
    [d4, 'control-algorithm', 'The resident stops at the door to greet someone first, a habit that does not allow for the entry delay', resident],
    [s4, 'control-algorithm', 'The unit leaves service mode when the maintenance session times out, and detection is on again while the technician is still working', acu],
    [s9, 'control-algorithm', 'The firmware cancels the pending alarm as soon as any code is entered at the keypad, even a wrong one', acu],
    [s6, 'control-algorithm', 'The entry delay is counted from the moment of arming instead of from the opening event, so it has expired when someone enters', acu],
    [q1, 'process-model', 'The unit infers the siren state from its own commands: after a disarm it believes the siren is off and does not silence it again, while it still sounds', acu],
    [q2, 'process-model', 'The intruder enters a stolen code: the unit takes whoever enters a valid code as entitled and silences the siren', acu, true],
    [n1, 'feedback', 'The notification service of the unit crashes while the siren task keeps running, so no alert is sent', fbAlert],
    [n2, 'feedback', 'A badly seated window contact flutters in the wind, and the alert reports a forced opening', fbAlert],
    [n3, 'control-algorithm', 'The resident is in a meeting and, as usual, leaves alerts for later; by the time they look the intruder has finished', resident],
    [n2, 'feedback', 'The firmware sends the alert at the start of the entry delay, while the resident is on the way to the keypad', fbAlert],
    [r1, 'process-model', 'Each resident believes another resident is still inside and will arm when leaving, and everybody leaves thinking so', resident],
    [r2, 'process-model', 'The resident believes everyone is leaving, but a child stays in bed', resident],
    [r3, 'feedback', 'The keypad shows a green "ready" light although a window in a room not visible from the hall is open', fbReady],
    [d2, 'process-model', 'The resident believes the sound upstairs is a family member, and disarms while a burglar is inside', resident],
    [s6, 'control-algorithm', 'The entry delay is too short for the way from the door to the keypad', acu],
    [b2, 'control-algorithm', 'The keypad offers no way to bypass an opening while the resident is at home, so the whole stay mode is dropped', acu],
    [i1, 'process-model', 'The resident does not see the difference between resident and guest role in the invitation screen', resident],
    [i2, 'feedback', 'The phone number was mistyped; the app does not ask for confirmation from the invited person', resident],
    [i3, 'process-model', 'The resident believes that the guest can disarm with the house code and does not invite them', resident],
    [e2, 'process-model', 'The resident removes the wrong entry in a list of similar names', resident],
    [e3, 'process-model', 'The owner does not think of the babysitter\'s account when a stay ends', resident],
    [z2, 'process-model', 'The first authorisation does not reach the control unit; the cloud service asks for no acknowledgement, believes the guest holds a code and sends no retry', cloud],
    [v1, 'control-algorithm', 'The cloud service ties the authorisation to the account, not to the invitation, so it does not lapse', cloud],
    [v1, 'control-algorithm', 'The cloud service marks the user as removed but only revokes the code on the next status upload', cloud],
    [v2, 'process-model', 'The cloud service confuses two users with the same name and revokes the wrong one', cloud],
    [n1, 'feedback', 'The app has no push notifications because the cloud push certificate has expired', fbShare],
    [t1, 'process-model', 'The technician is told by phone that the owner requested a service visit, and starts service mode remotely, although the visit was requested for a different customer', tech],
    [t4, 'process-model', 'The technician believes service mode ends on its own after an hour', tech],
    [t5, 'process-model', 'The technician sees the "ready" light and believes the update has finished', tech],
    [p1, 'control-algorithm', 'The maintenance tool offers updates in every mode, including armed', tech],
    [p2, 'control-algorithm', 'The service contract has the technician install updates only during visits the owner books, remote updates are not enabled, and the owner keeps postponing the visit', tech],
    [l1, 'control-algorithm', 'The technician deliberately trades protection for fewer false alarms and sets a long entry delay in a house with a pet-friendly motion detector', tech],
  ]
  for (const [uca, cause, title, el, adv] of M) b.scenario(uca, title, { cause, element: el, adversarial: !!adv, stride: adv ? ['Spoofing'] : [] })
  b.caScenario(caRespond, [H6], 'The phone has no signal or the line to the police is busy, so the call is not placed', { cause: 'actuator', element: caRespond })
  b.caScenario(caDisarm, [H2, H3], 'The keypad is dark (battery low) and the app has no connection, so the entering resident cannot disarm in time', { cause: 'actuator', element: caDisarm })
  b.caScenario(caArm, [H11, H13], 'The control unit ignores an arm command given while a contact is open and does not tell the resident', { cause: 'receiver', element: caArm })
  b.caScenario(caBypass, [H11, H13], 'The bypass is stored for the opening of another zone because zone numbers shifted after a sensor was replaced', { cause: 'receiver', element: caBypass })
  const sIntercept = b.caScenario(caInvite, [H4, H5], 'The invitation link is intercepted (email or SMS), and the interceptor registers first', { cause: 'delivery', element: caInvite, adversarial: true, stride: ['Spoofing'] })
  const sToken = b.caScenario(caRemove, [H4, H5], 'The cloud service marks the account removed but a cached session token stays valid for 30 days', { cause: 'receiver', element: caRemove })
  const sDrift = b.caScenario(caAuth, [H5], 'The control unit accepts the code of a user that exists in its table but is not known to the cloud service any more', { cause: 'receiver', element: caAuth })
  const sKeypad = b.caScenario(caRevoke, [H5], 'The control unit applies the revocation to the list, but a code stored in the keypad remains valid', { cause: 'receiver', element: caRevoke })
  const sArmedSvc = b.caScenario(caService, [H11, H12, H13], 'The control unit accepts a remote start of service mode while armed and drops the arming without telling the residents', { cause: 'receiver', element: caService })
  const sEndLost = b.caScenario(caEndService, [H11, H13], 'The end-of-service command from the maintenance tool is lost when the technician walks out of range', { cause: 'delivery', element: caEndService })
  const sFlash = b.caScenario(caUpdate, [H11, H12, H13], 'The flash memory of the unit wears out and the new image is corrupt', { cause: 'receiver', element: caUpdate })
  const sTablet = b.caScenario(caShow, [H4], 'A family tablet stays signed in to the app, so a visitor or a former tenant who uses it sees the status and the event log', { cause: 'receiver', element: caShow, adversarial: false, stride: ['Information disclosure'] })
  const sUnits = b.caScenario(caDelays, [H11, H13, H3], 'The control unit stores delays in the wrong unit (minutes instead of seconds) after a firmware change', { cause: 'receiver', element: caDelays })

  /* ---- requirements and mitigations */
  // a scenario of the M list, by the start of its title
  const sc = (prefix: string) => Object.values(b.project.items).find((it) => it.kind === 'scenario' && it.title.startsWith(prefix))!.id as Id<'scenario'>
  b.requirement('The control unit shall flag a contact or sensor not heard from for 24 hours as a fault, tell the residents, and treat the opening as unprotected', sc('The unit lost its sensor link'))
  b.requirement('The control unit shall tell the residents when it is armed while a contact is faulty or an opening is bypassed', sBypass)
  b.requirement('A bypass shall end at the next disarm, and the control unit shall remind the residents of an active bypass each time it arms', sBypass)
  b.requirement('The control unit shall require two independent detections (or a breach detection) before sounding the siren for motion alone, and ignore motion of pets up to a configured size', sPet)
  b.mitigation('The control unit shall continue the alarm on battery for at least 24 hours, tell the residents of mains loss, and send an alert when the battery is low or the unit is tampered with', s7)
  b.requirement('The siren shall stop on its own after the legal maximum time, independent of the controller software (hardware timer)', s8)
  b.requirement('The app shall require device authentication (biometrics or PIN) for arm and disarm, and the control unit shall limit failed attempts', sPhone)
  b.mitigation('A resident shall be able to remove a lost phone from any other device or by calling the provider; removal shall take effect within one minute', sPhone)
  b.requirement('The cloud service shall require a second factor for sign-in and for every invitation, and notify all residents of a new invitation', sTake)
  b.requirement('Removing a user shall revoke their code in the control unit, confirmed by the unit; the app shall show users whose revocation is pending', sFormer)
  b.requirement('Remote maintenance shall need a resident\'s approval for each session (time-limited, shown in the app), with individual technician accounts and a log of every session', sRemote)
  b.requirement('The control unit shall not enter service mode remotely while armed and shall keep alerting residents while in service mode, and shall return to disarmed after a maximum of 8 hours', sRemote)
  b.requirement('The cloud service shall show the status and the event log only to users with a current authorisation', sLog)
  b.requirement('Updates shall be signed, installed into a second slot, and activated only after a successful self-test; the previous image stays as fallback', sUpd)
  b.requirement('The control unit shall report loss of connection to the cloud service to the residents and shall use a second path (SMS or a second network) for alerts', c2)
  b.requirement('The alert shall name the zone or sensor that fired and the resident shall be asked to check the house before calling the police', sc('A badly seated window contact'))
  b.requirement('An alert that no resident has acknowledged within two minutes shall be repeated and escalated to the other residents', sSilent)
  b.requirement('The entry delay shall end with the siren unless a valid code was entered; a wrong code shall not cancel it', sc('The firmware cancels the pending alarm'))
  b.requirement('The technician tool shall show whether the unit is in service mode and warn before contacts are tested in an armed unit', sc('The technician forgets to start service mode'))
  b.requirement('Before disarming, the keypad and the app shall show where motion or an opening was detected since arming, so a resident coming home is warned of an intruder inside', sc('The resident believes the sound upstairs'))
  b.requirement('The siren shall have its own tamper switch and battery, so cutting its wire or the mains sounds it', c1)
  // further requirements, one or more per scenario that had none
  b.requirement('A contact shall report tampering (cover opened, magnet held against it) and the control unit shall treat a tampered contact as an open opening', sc('The intruder enters through an opening whose contact'))
  b.requirement('The control unit shall supervise the motion detector (anti-masking) and report a blocked detector to the residents', sc('The motion detector is blocked'))
  b.requirement('The installer shall check the detection coverage of every room with a walk test, and the app shall show rooms without motion coverage', sc('The motion detector has a blind spot'))
  b.requirement('A breach or a forced opening shall sound the siren and send the alert at once, without an entry delay', sc('The firmware starts the entry delay'))
  b.requirement('The siren output shall be switched off on every restart of the control unit, and the siren timer shall not restart with the unit', sc('The unit crashes while the siren is on'))
  b.requirement('The siren shall have its own battery and keep sounding for its full time when the control unit loses power', sc('The intruder cuts mains power'))
  b.requirement('Service mode shall end only by an explicit command or its maximum time, never by a timeout of the maintenance session, and the tool shall show the time left', sc('The unit leaves service mode when the maintenance session'))
  b.requirement('The entry delay shall be counted from the opening event that started it', sc('The entry delay is counted'))
  b.requirement('The control unit shall read back the siren state (current sensing) and report a siren that sounds after a silence command', sc('The unit infers the siren state'))
  b.requirement('Silencing during an alarm shall need a code that is not shared with the app, and silencing shall be reported to all residents', sc('The intruder enters a stolen code'))
  b.requirement('The control unit shall supervise its notification service and fall back to SMS when push messages cannot be sent', sc('The notification service of the unit crashes'))
  b.requirement('The alert shall be sent at the end of the entry delay unless a valid code was entered; an arrival shall show only on the keypad', sc('The firmware sends the alert at the start'))
  b.requirement('An alert shall say how urgent it is (forced opening, intruder inside) and keep ringing until acknowledged', sc('The resident is in a meeting'))
  b.requirement('The control unit shall remind the residents in the app when the last phone leaves the house and the alarm is not armed', sc('Each resident believes another resident'))
  b.requirement('Arming away shall be refused while motion is detected inside, with a warning on the keypad and in the app', sc('The resident believes everyone is leaving'))
  b.requirement('The ready light shall show red as long as any monitored opening is open, and the keypad shall name it', sc('The keypad shows a green'))
  b.requirement('The entry delay shall announce itself with an increasing tone and a spoken "please disarm"', sc('The resident does not take the beeping'))
  b.requirement('The entry delay shall be configurable per entrance and checked with a walk from the door to the keypad at installation', sc('The entry delay is too short'))
  b.requirement('The entry delay shall be configurable per entrance and checked with a walk from the door to the keypad at installation', sc('The resident stops at the door'))
  b.requirement('The keypad shall offer to bypass a single opening in stay mode', sc('The keypad offers no way to bypass'))
  b.requirement('The invitation screen shall explain each role in words and show the rights it gives before sending', sc('The resident does not see the difference'))
  b.requirement('An invitation shall be accepted only after the invited person confirms a code shown to the inviting resident', sc('The phone number was mistyped'))
  b.requirement('An invitation shall be bound to one device and expire after 24 hours; the resident shall confirm the new user before access is granted', sIntercept)
  b.requirement('The app shall explain that guests need an invitation to disarm and offer to invite one when a guest code is set', sc('The resident believes that the guest'))
  b.requirement('Removing a user shall need confirmation showing the user\'s photo or phone number, and shall be undoable for 24 hours', sc('The resident removes the wrong entry'))
  b.requirement('Guest access shall have an end date, and the app shall remind the owner of accounts with access that were not used for 30 days', sc('The owner does not think of the babysitter'))
  b.requirement('Guest access shall have an end date, and the app shall remind the owner of accounts with access that were not used for 30 days', sCleaner)
  b.requirement('The control unit shall confirm every authorisation and revocation; the cloud service shall retry until it is confirmed and show pending ones in the app', sc('The first authorisation does not reach'))
  b.requirement('The control unit shall confirm every authorisation and revocation; the cloud service shall retry until it is confirmed and show pending ones in the app', sOffline)
  b.requirement('The control unit shall confirm every authorisation and revocation; the cloud service shall retry until it is confirmed and show pending ones in the app', sRevLost)
  b.requirement('An authorisation shall carry the end date of its invitation, and the control unit shall drop it at that date by itself', sc('The cloud service ties the authorisation'))
  b.requirement('A removal shall be sent to the control unit at once, not with the next status upload', sc('The cloud service marks the user as removed but only'))
  b.requirement('Users shall be identified by a unique id, and a revocation shall show the user\'s photo or phone number for confirmation', sc('The cloud service confuses two users'))
  b.requirement('The cloud service shall monitor its push certificate and alert the operator weeks before it expires; the control unit shall send SMS when push fails', sc('The app has no push notifications'))
  b.requirement('The app shall sign out after a period without use and ask for the user\'s PIN or biometrics before showing status or the event log', sTablet)
  b.requirement('Push notifications shall show no status details on a locked screen', sLock)
  b.requirement('Removing a user shall end all their sessions and tokens at once', sToken)
  b.requirement('The control unit shall check every code against the list the cloud service last confirmed and drop codes the cloud service does not know', sDrift)
  b.requirement('Codes shall be stored only in the control unit; the keypad shall not keep copies', sKeypad)
  b.requirement('Service visits shall be confirmed by the owner in the app before service mode can be started remotely', sc('The technician is told by phone'))
  b.requirement('Service mode shall end after a maximum time, and the app shall show the residents that detection is off', sc('The technician believes service mode ends'))
  b.requirement('Service mode shall end after a maximum time, and the app shall show the residents that detection is off', sAway)
  b.requirement('The end of service mode shall be confirmed by the control unit on the maintenance tool, and the app shall show the residents when service mode is on', sEndLost)
  b.requirement('The control unit shall refuse to enter service mode while armed and report every change of mode to the app', sArmedSvc)
  b.requirement('Service mode shall not be ended while an update runs, and the tool shall show update progress, not the ready light, as the end of an update', sc('The technician sees the "ready" light'))
  b.requirement('The maintenance tool shall offer updates only when the unit is disarmed', sc('The maintenance tool offers updates'))
  b.requirement('Security updates shall be installed remotely with the owner\'s standing agreement, without waiting for a visit', sc('The service contract has'))
  b.requirement('The maintenance procedure shall say what to do with an update that hangs, and the unit shall keep the previous image until the new one passes its self-test', sUpdHang)
  b.requirement('The control unit shall monitor the wear of its flash memory and report it before it fails', sFlash)
  b.requirement('Delays shall be stored with their unit, and the tool shall read back the stored delay after each change', sUnits)
  b.requirement('Test settings made by the technician shall be restored automatically at the end of the visit', sShort)
  b.requirement('The entry delay shall not exceed 45 s; motion detectors shall be chosen for the pet instead of lengthening the delay', sc('The technician deliberately trades'))
  b.requirement('Commands from the app shall carry a counter and a time stamp, and the control unit shall reject repeated ones', sReplay)
  b.requirement('The siren shall be a non-latching model that follows the silence command', sLatch)
  b.requirement('The siren relay shall be monitored, and the siren shall have a second, independent switch-off', sRelay)
  b.requirement('The control unit shall tell the resident on the keypad and in the app when it refuses to arm, and name the open opening', sc('The control unit ignores an arm command'))
  b.requirement('Bypasses shall be stored by sensor id, not by zone number, and the keypad shall name the opening that is bypassed', sc('The bypass is stored'))
  b.mitigation('The residents shall have a second way to call for help (a landline or an emergency button with its own connection)', sc('The phone has no signal'))
  b.requirement('The keypad shall warn of a low battery weeks ahead, and a physical key or tag shall disarm when keypad and app fail', sc('The keypad is dark'))

  /* ---- laws, initial condition, scope */
  b.assumption('Law: an intrusion in progress counts as a break-in', { role: 'law', about: [house], when: { k: 'imp', a: intrusion(), b: is(vBreak, 'true') } })
  b.assumption('Law: a person who lives in the house may enter it', { role: 'law', about: [person], when: every('person', person, { k: 'imp', a: is(vLives, 'true', 'person'), b: is(vMay, 'true', 'person') }) })
  b.assumption('Start of operation: all openings closed and intact, nobody inside or warned, no loud sound, nothing taken, no break-in; people who may not enter know nothing and hold no means', { role: 'initial', about: [house, opening, person], when: and(every('opening', opening, and(is(vPos, 'closed', 'opening'), is(vCond, 'intact', 'opening'))), every('person', person, and(is(vInside, 'false', 'person'), is(vWarned, 'false', 'person'), { k: 'imp', a: is(vMay, 'false', 'person'), b: and(is(vKnows, 'false', 'person'), is(vMeans, 'false', 'person')) })), is(vLoud, 'false'), is(vTaken, 'false'), is(vBreak, 'false'), is(vResp, 'none')) })
  b.assumption('There is no professional monitoring station: residents are the only ones warned; the police are called by a resident', { about: [person] })
  b.assumption('The siren, the contacts and the motion detector are wireless components of the control unit, powered by their own batteries')
  b.assumption('Cameras and smart locks are outside this analysis')
  void [caShow, w1, caArm, caRespond, caBypass, caInvite, caRemove, caRevoke, caService, caEndService, caUpdate, caDelays, caSilence, caAuth, caDisarm, s1, s2, s3, s4, s5, s6, s7, s8, q1, q2, n1, n2, n3, r1, r2, r3, d1, d2, d4, b1, b2, i1, i2, i3, e1, e2, e3, z1, z2, v1, v2, v3, t1, t3, t4, t5, p1, p2, p3, l1, l2, s9, t6, isNot, vIntent]
  /* ---- relationship predicates are defined by their relationship */
  b.update((p) => {
    const items = { ...p.items } as Record<string, any>
    for (const v of Object.values(items)) {
      if (v.kind !== 'variable' || String(v.definition ?? '').trim()) continue
      const pred = v.layer === 'domain' && items[v.parent]?.kind === 'relationship'
      const definition = pred ? String(items[v.parent].description ?? '') : ''
      if (definition) items[v.id] = { ...v, definition }
    }
    for (const s of Object.values(items)) {
      if (s.kind !== 'scenario' || s.description) continue
      const note = SCENARIO_NOTES.find(([k]) => s.title.startsWith(k))
      if (note) items[s.id] = { ...s, description: note[1] }
    }
    // a drafted trace for every scenario, told in the scenario's own words
    const q = { ...p, items } as Project
    for (const s of Object.values(items)) {
      if (s.kind !== 'scenario') continue
      const draft = draftTrace(q, s)
      const notes = TRACE_NOTES.find(([k]) => s.title.startsWith(k))?.[1]
      if (notes) draft.steps.forEach((st, i) => {
        const ctx = s.scenarioType === 'uca' && i === 1 ? say(q, (items[s.uca] as { when: Expr | null }).when) : ''
        st.note = [notes[i], ctx && `${ctx[0].toUpperCase()}${ctx.slice(1)}.`, i === (s.scenarioType === 'uca' ? 2 : 1) ? st.note : ''].filter(Boolean).join(' ')
      })
      const patch = TRACE_PATCH.find(([k]) => s.title.startsWith(k))?.[1]
      const cut = new Set<Lane>()
      // a lane of a variable about many instances names one: the instance the draft already has, else the entity's first (person1)
      const nameFor = (v: Variable): string[] => ownerEnds(q, v).map((e) => (e.many ? universe(q, draft.instances, draft.lanes, e.entity)[0] ?? `${(items[e.entity] as { title: string }).title.toLowerCase().replace(/\W+/g, '')}1` : ''))
      if (patch) {
        const ca = items[s.scenarioType === 'uca' ? (items[s.uca] as { ca: Id }).ca : s.ca] as { from: Id }
        for (const [key, vals] of Object.entries(patch)) {
          if (key === 'events') {
            vals.split(';').map((x) => x.trim()).forEach((x, i) => {
              const st = draft.steps[i]
              if (!x || x === '-') return
              if (x === 'clear') st.events = []
              else if (x.startsWith('from')) st.events = draft.steps[+x.slice(4)].events.map((e) => ({ ...e }))
              else if (x === 'absent' || x === 'occurs' || x === 'lost') st.events = st.events.map((e) => ({ ...e, what: x }))
              else st.events = x.split(',').map((y) => {
                const [t, what] = y.trim().split(/:(?=[a-z]+$)/)
                const on = Object.values(items).filter((it) => ['ca', 'feedback', 'information', 'operation'].includes(it.kind) && it.title === t).sort((a, b) => +((b as { to?: Id }).to === ca.from) - +((a as { to?: Id }).to === ca.from))[0]
                if (!on) throw new Error(`alarm trace patch: no event target ${t} in "${s.title}"`)
                return { on: on.id as TraceEvent['on'], what: what as TraceEvent['what'] }
              })
            })
            continue
          }
          const [layer, name0] = key.split(/:(.*)/), [name, inst] = name0.split('@')
          const fits = (v: Item | undefined): v is Variable => v?.kind === 'variable' && v.layer.slice(0, 3) === ({ wor: 'dom', sig: 'sig', bel: 'bel', int: 'int' } as Record<string, string>)[layer] && [variableName(q, v), v.title].some((x) => x.replace(/ \(\w+\)$/, '') === name.replace(/ \(\w+\)$/, ''))
          let hit = draft.lanes.filter((l) => l.kind === 'var' && fits(items[l.id]) && (!inst || l.at.includes(inst)))
          // a lane the draft does not have is added
          if (!hit.length) { hit = Object.values(items).filter(fits).map((v) => Lane.variable(v.id, inst ? [inst] : nameFor(v))); draft.lanes.push(...hit) }
          if (!hit.length) throw new Error(`alarm trace patch: no lane for ${key} in "${s.title}"`)
          for (const l of hit) vals.split(' ').forEach((x, i) => { if (x === 'x') { draft.steps[i].values.delete(l); cut.add(l) } else if (x !== '-') draft.steps[i].values.set(l, x.replace(/_/g, ' ')) })
        }
      }
      draft.lanes = draft.lanes.filter((l) => !cut.has(l) || draft.steps.some((st) => st.values.has(l)))
      // an explicit command has its effect in the same step, unless the scenario is about the actuator failing
      const failed = s.scenarioType === 'ca' && (s.cause === 'actuator' || s.cause === 'controlled-process')
      for (const st of draft.steps) for (const e of [...st.events]) {
        const c = items[e.on]
        if (c?.kind === 'ca' && c.actuation === 'explicit' && c.operation && e.what === 'occurs' && !st.events.some((y) => y.on === c.operation)) st.events.push({ on: c.operation, what: failed ? 'absent' : 'occurs' })
      }
      // the failing actuator's effect does not happen later either
      const target = s.scenarioType === 'ca' ? (items[s.ca] as { operation?: Id }).operation : undefined
      if (failed && target) for (const st of draft.steps) st.events = st.events.filter((e) => !(e.on === target && e.what === 'occurs'))
      // "Someone inside" is defined from the people inside: a trace that says someone is inside says who
      const someone = draft.lanes.find((l) => l.kind === 'var' && l.id === vSomeone)
      if (someone && !draft.lanes.some((l) => l.kind === 'var' && l.id === vInside)) {
        const l = Lane.variable(vInside, nameFor(items[vInside] as Variable))
        draft.lanes.push(l)
        draft.steps.forEach((st) => { const x = st.values.get(someone); if (x !== undefined) st.values.set(l, x) })
      }
      items[s.id] = { ...s, trace: syncInstances({ ...p, items } as Project, draft) }
    }
    return { ...p, items } as Project
  })
  return b.project
}


