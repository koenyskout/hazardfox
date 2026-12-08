import { projectBuilder } from '../builder/build'
import { predicateOf } from '../../domain/relations'
import { defineType } from '../../domain/namedTypes'
import { itemsOfKind } from '../../project/tree'
import { varsOf } from '../../lang/literals'
import { typeSpec } from '../../types/typeSpec'
import { and, count, eq, every, ge, implies, gt, iff, is, le, isNot, lt, ne, none, not, num, or, primed, some, param, val, variable } from '../../expr/build'
import { draftTrace } from '../../simulation/traceDraft'
import { syncInstances } from '../../simulation/lanes'
import { analyzeScenario } from '../../simulation/analysis'
import { scenarioHazards } from '../../stpa/hazards'
import type { Expr } from '../../expr/ast'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'

/**
 * Remote patient monitoring: a wearable measures a patient, a phone app collects the measurements and uploads them to a
 * (third-party) platform, where clinicians see them on a dashboard, and a doctor sets bounds (thresholds): a measurement outside them is flagged.
 * The analysis is on the collecting solution (watch, phone app and the way it uses the platform and dashboard), not on the platform's internals
 * or the hospital systems (assumptions 2.8 and 2.9). Losses, hazards (with sub-hazards worded as states) and assumptions come from the project's
 * own analysis; everything else is a starter set, to be adapted.
 *
 * The domain model has only what is true of the world (patients, their heart rate, consent and phone, the watch and who wears it and how often it samples,
 * a measurement and where it is, the bounds the doctor sets, who looked at whose data) and, next to it, what the solution conveys about it (the recorded value,
 * quality and time, the copy on the phone, the warning and the follow-up flag). Quality goals (effort, response time, delay, sampling) are an actual quantity next to
 * what the care plan requires or a person accepts. Every hazard and UCA is formal: a comparison of such quantities, a difference between what the world is and what
 * the solution holds or shows, or a count over instances, never an attribute that merely says "the hazard holds".
 */
export function monitoringExampleProject(): Project {
  const b = projectBuilder({
    name: 'Patient monitoring platform (starter)',
    description: 'Remote patient monitoring: a wearable measures the patient, a phone app collects the measurements and uploads them to a third-party platform, a doctor sets bounds (thresholds) in the online portal (they stay there; neither the app nor the patient sees them), and a measurement outside its bounds is flagged on the clinician dashboard. Losses, hazards and assumptions are from the project; everything else is a starter set. The domain model has only true domain attributes; hazards and UCAs are formal where it can say them and in words otherwise.',
  })

  /* ---- losses */
  const L1 = b.loss('Patient harm', { description: 'The patient suffers physical or psychological harm as a consequence of clinical management influenced by monitoring information.' })
  const L2 = b.loss('Loss of clinical/research benefit', { description: 'The intended longitudinal understanding of the patient condition is not obtained, reducing the clinical/research value of monitoring even if no patient harm occurs.' })
  const L3 = b.loss('Loss of confidentiality', { description: 'Patient information is disclosed to, or becomes accessible by, persons or organisations that should not have access to it, resulting in loss of privacy and/or breach of applicable data-protection requirements.' })
  const L4 = b.loss('Loss of trust / acceptance', { description: 'Clinicians, patients, or healthcare organisations lose trust in or cease accepting remote monitoring for reasons not already captured by L1–L3.' })

  /* ---- hazards (system states, so each sub-hazard says what the solution does or is) */
  const H1 = b.hazard('The monitoring solution conveys information that does not adequately correspond to the monitored patient state', [L1, L2])
  const H11 = b.hazard('Information is conveyed for another patient than the one it was measured on (subject mismatch)', [], { parent: H1 })
  const H12 = b.hazard('Information is conveyed with a time other than the time it was measured (temporal mismatch)', [], { parent: H1 })
  const H13 = b.hazard('Information is conveyed with a value other than the measured one (value mismatch)', [], { parent: H1 })
  const H14 = b.hazard('Information is conveyed with another meaning than intended: the bounds the portal uses to flag differ from the ones the doctor set (semantic/context mismatch)', [], { parent: H1, description: 'Units, labels, metric definitions and reference ranges are not modelled: the model keeps one unit per variable.' })
  const H15 = b.hazard('A derived state (the follow-up flag) does not correspond to the patient state it summarises', [], { parent: H1, description: 'Trends, summaries and scores are derived states as well; the model has the follow-up flag, the one derived state the doctor sets bounds for.' })
  const H2 = b.hazard('The monitoring solution conveys information as complete or reliable when it is not', [L1, L2])
  const H21 = b.hazard('Data is presented as complete although measurements are permanently missing (coverage inadequacy)', [], { parent: H2 })
  const H22 = b.hazard('Data is presented as reliable although the watch samples less often than the clinical use requires (sampling inadequacy)', [], { parent: H2 })
  const H23 = b.hazard('A measurement of poor quality (signal loss, motion artefacts, watch not worn) is presented as good (quality inadequacy)', [], { parent: H2 })
  const H24 = b.hazard('Data is presented as valid for a purpose or condition other than the one it was collected for (scope inadequacy)', [], { parent: H2, description: 'For example a measurement taken during exercise judged against bounds meant for rest.' })
  const H25 = b.hazard('Old data is presented as current although measurements that should have arrived are still missing (freshness inadequacy)', [], { parent: H2 })
  const H3 = b.hazard('Monitoring information required for the intended clinical use is unavailable when needed', [L1, L2])
  const H31 = b.hazard('A measurement cannot be obtained any more (lost before it reached the platform)', [], { parent: H3 })
  const H32 = b.hazard('The data of a patient is only partially available: some measurements are on the platform, others are lost', [], { parent: H3 })
  const H33 = b.hazard('A measurement became available only after the time it was needed', [], { parent: H3 })
  const H34 = b.hazard('A measurement that was available is no longer accessible', [], { parent: H3 })
  const H4 = b.hazard('Patient monitoring information is available to an unauthorised party or outside the authorised scope', [L3], { security: true })
  const H41 = b.hazard('A party without a valid account has access', [], { parent: H4, security: true })
  const H42 = b.hazard('A clinician has access to a patient they are not responsible for', [], { parent: H4, security: true })
  const H43 = b.hazard('A party has access to more categories or detail than permitted', [], { parent: H4, security: true })
  const H44 = b.hazard('Information is accessible outside the authorised period (the patient has not consented, or no longer)', [], { parent: H4, security: true })
  const H45 = b.hazard('Readings are exposed where unintended recipients can see them (locked or shared phone)', [], { parent: H4, security: true })
  const H5 = b.hazard('The monitoring solution makes its intended clinical use impractical or discourages continued use', [L2, L4])
  const H51 = b.hazard('Setting up takes more effort than a patient accepts', [], { parent: H5 })
  const H52 = b.hazard('The dashboard responds slower than a clinician accepts', [], { parent: H5 })
  const H53 = b.hazard('Keeping the monitoring going (charging, wearing, configuring) takes more effort than a patient or clinician accepts', [], { parent: H5 })
  const H54 = b.hazard('Interpreting the information takes more effort than a clinician accepts', [], { parent: H5 })
  const H55 = b.hazard('The solution disturbs clinicians or patients more often than they accept (e.g. repeated false flags)', [], { parent: H5 })

  b.constraint('Every measurement must be conveyed for the patient it was measured on', H11)
  b.constraint('Every measurement must keep the time it was measured, and the clocks involved must be synchronised', H12)
  b.constraint('A measurement must not be changed between the watch and the clinician; its value is conveyed as measured', H13)
  b.constraint('The bounds used to flag a measurement must be the bounds the doctor set, in the unit they were set in, and the bounds in force must be shown back to the doctor', H14)
  b.constraint('The follow-up flag must follow the bounds the doctor set and the data it claims to summarise', H15)
  b.constraint('Gaps in the data must be visible whenever measurements are missing', H21)
  b.constraint('The sampling achieved must be compared with what the clinical use requires, and a shortfall must be shown', H22)
  b.constraint('The quality of a measurement must be recorded and shown with it', H23)
  b.constraint('Data must be marked as unreliable when it was taken in other conditions than its bounds are meant for', H24)
  b.constraint('Data must be marked when measurements that should have arrived are missing', H25)
  b.constraint('Measurements must be fetched from the watch before they are lost, and a loss must be noticed', H31)
  b.constraint('A partial set of data must be shown as partial', H32)
  b.constraint('Measurements must reach the clinician within the time the clinical use requires', H33)
  b.constraint('Collected measurements must remain accessible for the whole retention period', H34)
  b.constraint('Only parties with a valid account may access monitoring information', H41)
  b.constraint('A clinician may access only the patients they are responsible for', H42)
  b.constraint('A party may access only the level of detail it is permitted', H43)
  b.constraint('Monitoring information must be accessible only while the patient has authorised monitoring', H44)
  b.constraint('Readings must not be shown on a locked or shared phone', H45)
  b.constraint('Set-up (pairing, enrolment) must stay within the effort a patient accepts, without help', H51)
  b.constraint('The dashboard must respond within the time a clinician accepts', H52)
  b.constraint('Charging, wearing and configuring must stay within the effort people accept', H53)
  b.constraint('Information must be presented so that a clinician interprets it with the effort they accept', H54)
  b.constraint('The solution must not disturb people more often than they accept, and must avoid false flags', H55)

  /* ---- domain model: what is true of the world, and what the solution conveys about it. The platform, app and dashboard are in the control structure. */
  const patient = b.entity('Patient', { many: true })
  const clinician = b.entity('Clinician', { many: true, description: 'A doctor or other member of the care team with a dashboard account.' })
  const device = b.entity('Device', { many: true, description: 'The wearable (watch) that measures the patient.' })
  const measurement = b.entity('Measurement', { many: true, description: 'One reading of one vital sign, followed from the watch over the phone to the platform.' })
  const threshold = b.entity('Threshold', { many: true, description: 'The bounds the doctor sets for a patient: a measurement outside them (below the lower or above the upper bound) is to be flagged. Whether it is below or above does not matter for this analysis.' })
  b.update((p) => defineType(p, 'range', 'Heart rate', { min: 0, max: 250, unit: 'bpm' }))
  b.update((p) => defineType(p, 'enum', 'Device state', { states: ['worn and working', 'not worn', 'battery empty', 'faulty'] }))
  b.update((p) => defineType(p, 'enum', 'Quality', { states: ['good', 'poor'] }))
  b.update((p) => defineType(p, 'enum', 'Whereabouts', { states: ['on watch', 'on phone', 'on platform', 'lost', 'deleted'] }))
  b.update((p) => defineType(p, 'enum', 'Activity', { states: ['rest', 'exercise'] }))
  b.update((p) => defineType(p, 'range', 'Seconds', { min: 0, max: 86400, unit: 'sec' }))
  const sec = (max = 86400) => ({ type: 'range' as const, unit: 'sec', min: 0, max, rangeType: 'Seconds' })
  const bpm = { type: 'range' as const, unit: 'bpm', min: 0, max: 250, rangeType: 'Heart rate' }
  const stamp = { type: 'symbolic' as const, symbolicType: 'Timestamp' }
  const rP = (r: Id<'relationship'>) => predicateOf(b.project, r)!.id as Id<'variable'>
  const vWorn = rP(b.relationship('is worn by', device, patient, '*', '0..1', { reading: '{1} is worn by {2}', description: 'Who actually wears the device now (not whom it is paired to). Nobody of ours: a relative or no one.' }))
  const vPaired = rP(b.relationship('is paired to', device, patient, '*', '0..1', { reading: '{1} is paired to {2}', description: 'What the app was told at pairing: the patient it attributes the device\'s measurements to.' }))
  const vTakenBy = rP(b.relationship('was taken by', measurement, device, '*', '1', { reading: '{1} was taken by {2}' }))
  const vTakenFrom = rP(b.relationship('was taken from', measurement, patient, '*', '0..1', { reading: '{1} was taken from {2}', description: 'Whose body was measured.' }))
  const vRecFor = rP(b.relationship('is recorded for', measurement, patient, '*', '0..1', { reading: '{1} is recorded for {2}', description: 'What the solution conveys: the patient the measurement is shown under.' }))
  const vApplies = rP(b.relationship('applies to', threshold, patient, '*', '1', { reading: '{1} applies to {2}' }))
  const vResp = rP(b.relationship('is responsible for', clinician, patient, '*', '*', { reading: '{1} is responsible for {2}' }))
  const vAccessed = rP(b.relationship('has accessed data of', clinician, patient, '*', '*', { reading: '{1} has accessed the data of {2}', description: 'The clinician was shown monitoring information of the patient.' }))
  const pHr = b.variable(patient, 'Heart rate', { ...bpm, definition: 'The actual heart rate of the patient (the vital sign that is monitored; any other vital sign works the same).' })
  const pAuth = b.boolean(patient, 'Monitoring authorised', { definition: 'The patient has consented to monitoring and the period of the care plan has not ended.' })
  const pAlert = b.boolean(patient, 'Flagged for follow-up', { definition: 'The patient is marked on the dashboard as outside the bounds of a threshold, for the clinician to follow up. The solution is not an alarm or emergency system (assumption 2.1): a flag is for follow-up, not for an immediate response.' })
  const cValid = b.boolean(clinician, 'Account valid', { definition: 'The account is still valid: the person belongs to the care team and its credentials are theirs.' })
  const dState = b.variable(device, 'Device state', { states: ['worn and working', 'not worn', 'battery empty', 'faulty'], enumType: 'Device state' })
  const mValue = b.variable(measurement, 'Value', { ...bpm, definition: 'What the device measured.' })
  const mTaken = b.variable(measurement, 'Taken at', { ...stamp, definition: 'When the measurement was taken.' })
  const mQuality = b.variable(measurement, 'Quality', { states: ['good', 'poor'], enumType: 'Quality', definition: 'The actual quality (signal, fit of the watch) of the measurement.' })
  const mWhere = b.variable(measurement, 'Whereabouts', { states: ['on watch', 'on phone', 'on platform', 'lost', 'deleted'], enumType: 'Whereabouts', definition: 'Where the measurement is: still on the watch, fetched to the phone, stored on the platform, or lost (overwritten on the watch before it was fetched).' })
  const mRecValue = b.variable(measurement, 'Recorded value', { ...bpm, definition: 'The value the platform stores and shows.' })
  const mRecTime = b.variable(measurement, 'Recorded time', { ...stamp, definition: 'The time the platform stores and shows.' })
  const tSet = b.variable(threshold, 'Upper bound set', { ...bpm, definition: 'The upper bound the doctor set.' })
  const tSetLo = b.variable(threshold, 'Lower bound set', { ...bpm, definition: 'The lower bound the doctor set.' })
  const tApplied = b.variable(threshold, 'Upper bound applied', { ...bpm, definition: 'The upper bound the solution actually uses (in the portal) to flag measurements.' })
  const tAppliedLo = b.variable(threshold, 'Lower bound applied', { ...bpm, definition: 'The lower bound the solution actually uses (in the portal) to flag measurements.' })
  // what a care plan, a device and the people involved make of it: actual quantities next to what is required or accepted
  const pWarn = b.boolean(patient, 'Data warning shown', { definition: 'The dashboard warns the clinician that the data of this patient is incomplete, late, sparsely sampled, of poor quality or judged outside its conditions.' })
  const pReq = b.variable(patient, 'Required interval', { ...sec(), definition: 'The longest time between two measurements that the care plan allows.' })
  const pMaxDelay = b.variable(patient, 'Maximum delay', { ...sec(), definition: 'The longest time from taking a measurement to having it on the platform that the clinical use accepts.' })
  const pOnline = b.boolean(patient, 'Phone online', { definition: 'The phone has a connection to the platform.' })
  const pLocked = b.boolean(patient, 'Phone locked', { definition: 'The phone is locked.' })
  const pAcct = b.boolean(patient, 'App account valid', { definition: 'The patient has an account for the app (through an OAuth identity provider) that has not been closed or revoked.' })
  const pLogged = b.boolean(patient, 'Logged in to the app', { definition: 'The app has a session for the patient\'s account (an OAuth login that has not ended).' })
  const pOther = b.boolean(patient, 'Phone used by someone else', { definition: 'Someone other than the patient is using the phone.' })
  const pShown = b.boolean(patient, 'Latest value displayed', { definition: 'The app displays the latest value on the phone (the patient sees nothing else).' })
  const pSetup = b.variable(patient, 'Set-up effort', { type: 'range', unit: 'min', min: 0, max: 600, definition: 'What pairing and enrolment cost this patient.' })
  const pSetupOk = b.variable(patient, 'Accepted set-up effort', { type: 'range', unit: 'min', min: 0, max: 600, definition: 'What this patient accepts for pairing and enrolment.' })
  const pCare = b.variable(patient, 'Weekly care effort', { type: 'range', unit: 'min', min: 0, max: 2000, definition: 'What wearing, charging and configuring cost this patient per week.' })
  const pCareOk = b.variable(patient, 'Accepted weekly care effort', { type: 'range', unit: 'min', min: 0, max: 2000, definition: 'What this patient accepts per week.' })
  const dInterval = b.variable(device, 'Sampling interval', { ...sec(), definition: 'The time between two measurements the device takes.' })
  const dCap = b.variable(device, 'Buffer capacity', { type: 'range', min: 0, max: 10000, definition: 'The number of measurements the device holds before it overwrites the oldest.' })
  const mDelay = b.variable(measurement, 'Delay', { ...sec(), definition: 'The time since the measurement was taken, until it is on the platform (then fixed).' })
  const mActivity = b.variable(measurement, 'Activity', { states: ['rest', 'exercise'], enumType: 'Activity', definition: 'What the patient was doing when it was taken.' })
  const mPhoneValue = b.variable(measurement, 'Value on phone', { ...bpm, definition: 'The copy of the value the app holds.' })
  const mPhoneQuality = b.variable(measurement, 'Quality on phone', { states: ['good', 'poor'], enumType: 'Quality', definition: 'The quality indication the app holds.' })
  const mRecQuality = b.variable(measurement, 'Recorded quality', { states: ['good', 'poor'], enumType: 'Quality', definition: 'The quality the platform stores and shows.' })
  const tFor = b.variable(threshold, 'Meant for', { states: ['rest', 'exercise'], enumType: 'Activity', definition: 'The activity the doctor set the bounds for.' })
  const cDetail = b.variable(clinician, 'Detail shown', { states: ['summary', 'full'], ordered: true, definition: 'The level of detail the dashboard shows this clinician.' })
  const cPermitted = b.variable(clinician, 'Permitted detail', { states: ['summary', 'full'], ordered: true, definition: 'The level of detail this clinician\'s role permits.' })
  const cResp = b.variable(clinician, 'Response time', { ...sec(), definition: 'How long the dashboard takes to respond to this clinician.' })
  const cRespOk = b.variable(clinician, 'Accepted response time', { ...sec(), definition: 'How long this clinician accepts to wait.' })
  const cInterp = b.variable(clinician, 'Interpretation effort', { type: 'range', unit: 'min', min: 0, max: 600, definition: 'What it costs this clinician to interpret the information of one patient.' })
  const cInterpOk = b.variable(clinician, 'Accepted interpretation effort', { type: 'range', unit: 'min', min: 0, max: 600, definition: 'What this clinician accepts.' })
  const cFlagsOk = b.variable(clinician, 'Accepted flags', { type: 'range', min: 0, max: 100, definition: 'The number of patients flagged without cause at one time that this clinician accepts.' })
  for (const v of [mTaken, mRecTime]) b.set(v, { symbolicType: 'Timestamp' })
  const pending = (t: string): Expr => or(ne(variable(tApplied, t), variable(tSet, t)), ne(variable(tAppliedLo, t), variable(tSetLo, t)))
  const from = (m: string, p: string) => is(vTakenFrom, 'true', m, p)
  const where = (m: string, w: string) => is(mWhere, w, m)

  // named condition: the patient is outside the bounds the doctor set (the physical situation; whether it is flagged is up to the solution)
  const exceeds = (() => {
    const id = b.definition('is outside its bounds', { description: 'The actual heart rate of patient p is outside the bounds (below the lower or above the upper) of a threshold that the doctor set for p.', params: [{ name: 'p', entity: patient }], body: some('t', threshold, and(is(vApplies, 'true', 't', 'p'), or(gt(variable(pHr, 'p'), variable(tSet, 't')), lt(variable(pHr, 'p'), variable(tSetLo, 't'))))) })
    return (p: string): Expr => ({ k: 'call', def: id, args: [p] })
  })()

  // the top-level hazards are the failure of a domain notion; the sub-hazards are the ways it fails (checked by the solver as `hazard-refine`)
  const def = (title: string, description: string, params: [string, Id<'entity'>][], body: Expr) => {
    const id = b.definition(title, { description, params: params.map(([name, entity]) => ({ name, entity })), body })
    return (...args: string[]): Expr => ({ k: 'call', def: id, args })
  }
  const faithful = def('is conveyed faithfully', 'Everything the solution conveys about patient p corresponds to the patient: the measurements recorded for p were taken from p, at the recorded time and with the recorded value, the bounds in force are the ones the doctor set, and the follow-up flag fits the bounds.', [['p', patient]], and(
    every('m', measurement, and(
      implies(is(vRecFor, 'true', 'm', 'p'), from('m', 'p')),
      implies(and(from('m', 'p'), where('m', 'on platform')), and(is(vRecFor, 'true', 'm', 'p'), eq(variable(mRecTime, 'm'), variable(mTaken, 'm')), eq(variable(mRecValue, 'm'), variable(mValue, 'm')))))),
    every('t', threshold, implies(is(vApplies, 'true', 't', 'p'), not(pending('t')))),
    iff(is(pAlert, 'true', 'p'), exceeds('p'))))
  const trustworthy = def('has data that can be taken at face value', 'Either the dashboard warns about the data of patient p, or nothing is wrong with it: no measurement is lost, every paired watch samples as often as the care plan requires, no measurement is recorded as better than it was, the conditions fit the bounds, and nothing waits on an offline phone.', [['p', patient]], or(is(pWarn, 'true', 'p'), and(
    none('m', measurement, and(from('m', 'p'), where('m', 'lost'))),
    none('d', device, and(is(vPaired, 'true', 'd', 'p'), gt(variable(dInterval, 'd'), variable(pReq, 'p')))),
    none('m', measurement, and(from('m', 'p'), where('m', 'on platform'), is(mQuality, 'poor', 'm'), is(mRecQuality, 'good', 'm'))),
    none('m', measurement, some('t', threshold, and(from('m', 'p'), is(vApplies, 'true', 't', 'p'), ne(variable(mActivity, 'm'), variable(tFor, 't'))))),
    none('m', measurement, and(from('m', 'p'), where('m', 'on phone'), is(pOnline, 'false', 'p'))))))
  const available = def('has its data available when needed', 'No measurement of patient p is lost or deleted, and the ones on the platform arrived within the maximum delay.', [['p', patient]], and(
    none('m', measurement, and(from('m', 'p'), or(where('m', 'lost'), where('m', 'deleted')))),
    every('m', measurement, implies(and(from('m', 'p'), where('m', 'on platform')), le(variable(mDelay, 'm'), variable(pMaxDelay, 'p'))))))
  const mayAccess = def('may see the data of', 'Clinician c has a valid account, is responsible for patient p, p has authorised monitoring, and c is shown no more detail than the role permits.', [['c', clinician], ['p', patient]], and(
    is(cValid, 'true', 'c'), is(vResp, 'true', 'c', 'p'), is(pAuth, 'true', 'p'), le(variable(cDetail, 'c'), variable(cPermitted, 'c'))))
  const protectedData = def('has its data kept to those who may see it', 'Only clinicians who may see the data of patient p have seen it, and the latest value is displayed only in a session of the patient\'s valid account, on a phone that is unlocked and not used by someone else.', [['p', patient]], and(
    every('c', clinician, implies(is(vAccessed, 'true', 'c', 'p'), mayAccess('c', 'p'))),
    implies(is(pShown, 'true', 'p'), and(is(pLogged, 'true', 'p'), is(pAcct, 'true', 'p'), is(pLocked, 'false', 'p'), is(pOther, 'false', 'p')))))
  const practical = def('is practical to use for', 'Following up patient p with clinician c stays within what people accept: set-up and care effort of the patient, response time, interpretation effort and unnecessary flags of the clinician.', [['c', clinician], ['p', patient]], and(
    le(variable(pSetup, 'p'), variable(pSetupOk, 'p')), le(variable(pCare, 'p'), variable(pCareOk, 'p')),
    le(variable(cResp, 'c'), variable(cRespOk, 'c')), le(variable(cInterp, 'c'), variable(cInterpOk, 'c')),
    le(count('q', patient, and(is(vResp, 'true', 'c', 'q'), is(pAlert, 'true', 'q'), not(exceeds('q')))), variable(cFlagsOk, 'c'))))

  /* ---- hazard conditions */
    const hc: [Id<'hazard'>, Expr][] = [
    [H11, some('m', measurement, some('p', patient, or(and(is(vRecFor, 'true', 'm', 'p'), is(vTakenFrom, 'false', 'm', 'p')), and(from('m', 'p'), where('m', 'on platform'), is(vRecFor, 'false', 'm', 'p')))))],
    [H12, some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on platform'), ne(variable(mRecTime, 'm'), variable(mTaken, 'm')))))],
    [H13, some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on platform'), ne(variable(mRecValue, 'm'), variable(mValue, 'm')))))],
    [H14, some('t', threshold, some('p', patient, and(is(vApplies, 'true', 't', 'p'), pending('t'))))],
    [H15, some('p', patient, not(iff(is(pAlert, 'true', 'p'), exceeds('p'))))],
    [H21, some('p', patient, some('m', measurement, and(from('m', 'p'), where('m', 'lost'), is(pWarn, 'false', 'p'))))],
    [H22, some('d', device, some('p', patient, and(is(vPaired, 'true', 'd', 'p'), gt(variable(dInterval, 'd'), variable(pReq, 'p')), is(pWarn, 'false', 'p'))))],
    [H23, some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on platform'), is(mQuality, 'poor', 'm'), is(mRecQuality, 'good', 'm'), is(pWarn, 'false', 'p'))))],
    [H24, some('m', measurement, some('p', patient, some('t', threshold, and(from('m', 'p'), is(vApplies, 'true', 't', 'p'), ne(variable(mActivity, 'm'), variable(tFor, 't')), is(pWarn, 'false', 'p')))))],
    [H25, some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on phone'), is(pOnline, 'false', 'p'), is(pWarn, 'false', 'p'))))],
    [H31, some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'lost'))))],
    [H32, some('p', patient, some('m', measurement, some('n', measurement, and(from('m', 'p'), from('n', 'p'), where('m', 'on platform'), where('n', 'lost')))))],
    [H33, some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on platform'), gt(variable(mDelay, 'm'), variable(pMaxDelay, 'p')))))],
    [H34, some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'deleted'))))],
    [H41, or(some('c', clinician, some('p', patient, and(is(vAccessed, 'true', 'c', 'p'), is(cValid, 'false', 'c')))), some('p', patient, and(is(pShown, 'true', 'p'), or(is(pLogged, 'false', 'p'), is(pAcct, 'false', 'p'))))) ],
    [H42, some('c', clinician, some('p', patient, and(is(vAccessed, 'true', 'c', 'p'), is(vResp, 'false', 'c', 'p'))))],
    [H43, some('c', clinician, some('p', patient, and(is(vAccessed, 'true', 'c', 'p'), gt(variable(cDetail, 'c'), variable(cPermitted, 'c')))))],
    [H44, some('c', clinician, some('p', patient, and(is(vAccessed, 'true', 'c', 'p'), is(pAuth, 'false', 'p'))))],
    [H45, some('p', patient, and(is(pShown, 'true', 'p'), or(is(pLocked, 'true', 'p'), is(pOther, 'true', 'p'))))],
    [H51, some('c', clinician, some('p', patient, gt(variable(pSetup, 'p'), variable(pSetupOk, 'p'))))],
    [H52, some('c', clinician, some('p', patient, gt(variable(cResp, 'c'), variable(cRespOk, 'c'))))],
    [H53, some('c', clinician, some('p', patient, gt(variable(pCare, 'p'), variable(pCareOk, 'p'))))],
    [H54, some('c', clinician, some('p', patient, gt(variable(cInterp, 'c'), variable(cInterpOk, 'c'))))],
    [H55, some('c', clinician, some('p', patient, gt(count('q', patient, and(is(vResp, 'true', 'c', 'q'), is(pAlert, 'true', 'q'), not(exceeds('q')))), variable(cFlagsOk, 'c'))))],
  ]
  for (const [h, when] of hc) b.set(h, { when })
  b.set(H1, { when: some('p', patient, not(faithful('p'))) })
  b.set(H2, { when: some('p', patient, not(trustworthy('p'))) })
  b.set(H3, { when: some('p', patient, not(available('p'))) })
  b.set(H4, { when: some('p', patient, not(protectedData('p'))) })
  b.set(H5, { when: some('c', clinician, some('p', patient, not(practical('c', 'p')))) })

  /* ---- control structure */
  const doctor = b.node('Clinician', 'controller', { entities: [clinician], description: 'Doctor or care team member. Sets bounds and reviews the dashboard.' })
  const ecare = b.node('e-Care platform and dashboard', 'controller', { entities: [threshold], description: 'Operated by a third party (Comarch). Its internals are outside the analysis (assumption 2.8); what matters is how the solution uses it: what it is sent, what it is configured with and what it shows.' })
  const app = b.node('Monitoring app', 'controller', { description: 'Runs on the patient\'s phone (possibly their own, shared or outdated; assumption 2.3). The patient logs in with an account (OAuth). Collects measurements from the watch and uploads them under the logged-in account.' })
  const pat = b.node('Patient', 'controller', { entities: [patient], description: 'Wears the watch, pairs it and logs in to the app with their own account (OAuth).' })
  const pw = b.node('Patient and watch', 'process', { entities: [patient, device, measurement], description: 'The monitored patient state and the wearable (Garmin; firmware and BLE are not ours, assumption 2.4).' })
  const ehr = b.node('Hospital EHR', 'external', { description: 'Hospital systems, outside the analysis (assumption 2.9).' })

  const caThr = b.ca('Set thresholds', doctor, ecare, { actuator: 'Dashboard', duration: 'instantaneous', notApplicable: [{ guide: 'not-provided', reason: 'A patient without bounds has nothing to be outside of: the hazards are stated relative to the bounds that exist. That none are set must be shown to the doctor (see the requirement under H1.5).' }] })
  const caLogin = b.ca('Log in to the app', pat, app, { actuator: 'OAuth login', duration: 'instantaneous', description: 'The patient signs in to the app with their account at the identity provider (OAuth). Measurements are uploaded under the account that is logged in.' })
  const caPair = b.ca('Pair watch and enrol', pat, app, { actuator: 'App', duration: 'instantaneous' })
  const caWear = b.ca('Wear watch', pat, pw, { actuator: 'Wrist', duration: 'continuous', description: 'Keep the watch on, charged and in range of the phone.' })
  const caSync = b.ca('Request measurements from watch', app, pw, { actuator: 'BLE', duration: 'instantaneous' })
  const caUpload = b.ca('Upload measurements', app, ecare, { actuator: 'Internet', duration: 'instantaneous', description: 'The measurements, with patient identity, time and quality, to the platform.' })
  const caShow = b.ca('Show patient data', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Shows a patient\'s measurements, trend and follow-up flag to a clinician, at a level of detail.' })
  const caFlag = b.ca('Flag threshold breach', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Marks a patient on the dashboard as outside the bounds of a threshold. A flag for the clinician\'s follow-up of the patient, not an alarm.' })
  const caWarn = b.ca('Show data warning', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Warns that a patient\'s data is incomplete, behind, sparsely sampled, of poor quality or outside the conditions of its bounds.' })
  const caReadings = b.ca('Show latest value to patient', app, pat, { actuator: 'Phone screen and notifications', duration: 'instantaneous', description: 'The patient sees only the latest value, never the bounds.' })
  const fbMeas = b.feedback('Measurements', pw, app, { sensor: 'Garmin watch (BLE)' })
  const fbReceipt = b.feedback('Upload receipt', ecare, app, { sensor: 'Internet' })
  const fbStatus = b.feedback('Device and sync status', app, ecare, { sensor: 'Internet' })
  const fbThr = b.feedback('Bounds confirmation', ecare, doctor, { sensor: 'Dashboard' })
  const infoEhr = b.information('Patient identity and care plan', ehr, ecare, { description: 'The hospital-side part of the EHR ↔ e-Care interface (enrolment, consent, responsibility, accounts).' })

  b.signal(fbMeas, mValue); b.signal(fbMeas, mTaken); b.signal(fbMeas, vTakenBy); b.signal(fbMeas, dState); b.signal(fbMeas, mQuality)
  b.signal(fbMeas, vTakenFrom, { description: 'The watch cannot sense whose body it measures: this signal can be wrong whenever someone else wears it.' })
  b.signal(fbReceipt, mWhere)
  b.signal(fbStatus, dState)
  b.signal(fbThr, tApplied); b.signal(fbThr, tAppliedLo)
  b.signal(infoEhr, pAuth); b.signal(infoEhr, vResp); b.signal(infoEhr, cValid)

  /* ---- operations */
  const M = 'measurement', D_ = 'device', P = 'patient', C = 'clinician', T = 'threshold'
  const op = (title: string, params: { name: string; entity: Id<'entity'> | ''; data?: ReturnType<typeof typeSpec> }[], pre: Expr | null, post: Expr[], spontaneous = false) =>
    b.operation(title, { params: params as never, pre, post, spontaneous })
  const mP = { name: M, entity: measurement }, dP = { name: D_, entity: device }, pP = { name: P, entity: patient }, cP = { name: C, entity: clinician }, tP = { name: T, entity: threshold }
  const valP = (name: string, spec: Parameters<typeof typeSpec>[0]) => ({ name, entity: '' as const, data: typeSpec({ ...spec, states: spec?.states ?? [] }) })
  const hrP = (name: string) => valP(name, { type: 'range', unit: 'bpm', min: 0, max: 250, rangeType: 'Heart rate' })
  const timeP = valP('time', { type: 'symbolic', symbolicType: 'Timestamp' })
  const qualP = valP('quality', { type: 'enum', states: ['good', 'poor'], enumType: 'Quality' })
  const T_ = (v: Id<'variable'>, ...at: string[]) => eq(primed(v, ...at), val('true'))
  const F_ = (v: Id<'variable'>, ...at: string[]) => eq(primed(v, ...at), val('false'))
  const opSet = op('Set bounds', [tP, pP, hrP('upper'), hrP('lower')], none('x', patient, is(vApplies, 'true', T, 'x')), [T_(vApplies, T, P), eq(primed(tSet, T), param('upper')), eq(primed(tSetLo, T), param('lower')), eq(primed(tApplied, T), param('upper')), eq(primed(tAppliedLo, T), param('lower'))])
  op('Portal stores other bounds than entered', [tP, hrP('upper'), hrP('lower')], some('x', patient, is(vApplies, 'true', T, 'x')), [eq(primed(tApplied, T), param('upper')), eq(primed(tAppliedLo, T), param('lower'))], true)
  const opPair = op('Pair watch and enrol', [dP, pP], null, [T_(vPaired, D_, P), T_(pAuth, P), T_(pAcct, P)])
  const opLogin = op('Log in', [pP], is(pAcct, 'true', P), [T_(pLogged, P)])
  op('Account is closed or revoked', [pP], is(pAcct, 'true', P), [F_(pAcct, P)], true)
  op('Someone else logs in with the patient\'s credentials', [pP], is(pAcct, 'true', P), [T_(pLogged, P), T_(pOther, P)], true)
  const opWear = op('Put on watch', [dP, pP], is(dState, 'not worn', D_), [T_(vWorn, D_, P), eq(primed(dState, D_), val('worn and working'))])
  const opSync = op('Fetch measurement', [mP, dP], and(is(vTakenBy, 'true', M, D_), where(M, 'on watch')), [eq(primed(mWhere, M), val('on phone')), eq(primed(mPhoneValue, M), variable(mValue, M)), eq(primed(mPhoneQuality, M), variable(mQuality, M))])
  const opUpload = op('Record measurement', [mP, dP, pP, ], and(where(M, 'on phone'), is(vTakenBy, 'true', M, D_), is(vPaired, 'true', D_, P), is(pLogged, 'true', P), none('x', patient, is(vRecFor, 'true', M, 'x'))), [
    T_(vRecFor, M, P), eq(primed(mRecValue, M), variable(mPhoneValue, M)), eq(primed(mRecQuality, M), variable(mPhoneQuality, M)), eq(primed(mRecTime, M), variable(mTaken, M)), eq(primed(mWhere, M), val('on platform')),
  ])
  const opShow = op('Show patient data to clinician', [cP, pP], null, [T_(vAccessed, C, P)])
  const opFlag = op('Flag patient', [pP], null, [T_(pAlert, P)])
  op('Take measurement of the wearer', [mP, dP, pP, hrP('value'), timeP, qualP], and(is(vWorn, 'true', D_, P), is(dState, 'worn and working', D_), none('x', patient, is(vTakenFrom, 'true', M, 'x'))), [
    T_(vTakenBy, M, D_), T_(vTakenFrom, M, P), eq(primed(mValue, M), param('value')), eq(primed(mTaken, M), param('time')), eq(primed(mQuality, M), param('quality')), eq(primed(mWhere, M), val('on watch')),
  ], true)
  op('Take measurement of someone else', [mP, dP, hrP('value'), timeP, qualP], and(none('x', patient, is(vWorn, 'true', D_, 'x')), is(dState, 'worn and working', D_)), [
    T_(vTakenBy, M, D_), eq(primed(mValue, M), param('value')), eq(primed(mTaken, M), param('time')), eq(primed(mQuality, M), param('quality')), eq(primed(mWhere, M), val('on watch')),
  ], true)
  op('Watch is taken off', [dP, pP], and(is(vWorn, 'true', D_, P), is(dState, 'worn and working', D_)), [F_(vWorn, D_, P), eq(primed(dState, D_), val('not worn'))], true)
  op('Someone else puts on the watch', [dP], is(dState, 'not worn', D_), [eq(primed(dState, D_), val('worn and working'))], true)
  op('Battery runs out', [dP], is(dState, 'worn and working', D_), [eq(primed(dState, D_), val('battery empty'))], true)
  op('Patient withdraws consent', [pP], is(pAuth, 'true', P), [F_(pAuth, P)], true)
  op('Watch overwrites an unfetched measurement', [mP, dP], and(is(vTakenBy, 'true', M, D_), where(M, 'on watch')), [eq(primed(mWhere, M), val('lost'))], true)
  op('Stored value is corrupted', [mP, hrP('garbled')], where(M, 'on platform'), [eq(primed(mRecValue, M), param('garbled'))], true)
  op('Clock error on the stored time', [mP, timeP], where(M, 'on platform'), [eq(primed(mRecTime, M), param('time'))], true)
  op('Time passes for a measurement that is not on the platform yet', [mP, valP('later', sec())], isNot(mWhere, 'on platform', M), [eq(primed(mDelay, M), param('later'))], true)
  op('Copy on the phone is corrupted', [mP, hrP('garbled')], where(M, 'on phone'), [eq(primed(mPhoneValue, M), param('garbled'))], true)
  op('Quality indication is lost on the phone', [mP], where(M, 'on phone'), [eq(primed(mPhoneQuality, M), val('good'))], true)
  op('Platform deletes a measurement', [mP], where(M, 'on platform'), [eq(primed(mWhere, M), val('deleted'))], true)
  const opWarn = op('Warn about the data of a patient', [pP], null, [T_(pWarn, P)])
  const opLatest = op('Display the latest value', [pP], is(pLogged, 'true', P), [T_(pShown, P)])
  op('Clinician gets at patient data directly', [cP, pP], null, [T_(vAccessed, C, P)], true)
  for (const [ca, o] of [[caThr, opSet], [caPair, opPair], [caWear, opWear], [caSync, opSync], [caUpload, opUpload], [caShow, opShow], [caFlag, opFlag], [caWarn, opWarn], [caReadings, opLatest], [caLogin, opLogin]] as const) b.set(ca, { operation: o })

  /* ---- UCAs. `when` is the context the solver reads (a formal condition); `override` is the statement as people read it. */
  const u = (ca: Id<'ca'>, guide: 'not-provided' | 'provided' | 'too-early-late' | 'stopped-too-soon', statement: string, hazards: Id<'hazard'>[], when: Expr, constraint: string) => b.uca(ca, guide, { hazards, when, constraint, override: statement })
  const sentenceOf = (a: string) => a // statements are written out below
  void sentenceOf
  // Upload measurements
  const u11 = u(caUpload, 'not-provided', 'The app does not upload a correct measurement of an authorised patient that is waiting on the phone', [H31, H32], some('m', measurement, some('d', device, some('p', patient, and(where('m', 'on phone'), is(vTakenBy, 'true', 'm', 'd'), is(vPaired, 'true', 'd', 'p'), from('m', 'p'), is(pAuth, 'true', 'p'), is(pLogged, 'true', 'p'), is(pAcct, 'true', 'p'), le(variable(mDelay, 'm'), variable(pMaxDelay, 'p')), eq(variable(mPhoneValue, 'm'), variable(mValue, 'm')), eq(variable(mPhoneQuality, 'm'), variable(mQuality, 'm')))))), 'The app must upload every correct measurement of an authorised patient, retrying until the platform has confirmed it')
  const u12 = u(caUpload, 'provided', 'The app uploads a measurement for the patient the watch is paired to, although it was taken from someone else', [H11], some('m', measurement, some('d', device, some('p', patient, and(where('m', 'on phone'), is(vTakenBy, 'true', 'm', 'd'), is(vPaired, 'true', 'd', 'p'), is(vTakenFrom, 'false', 'm', 'p'))))), 'The app must upload a measurement only for the patient it was taken from, or ask when it is unsure who wears the watch')
  const u13 = u(caUpload, 'provided', 'The app uploads a measurement whose value or time differs from what the watch measured', [H13, H12], some('m', measurement, and(where('m', 'on phone'), ne(variable(mPhoneValue, 'm'), variable(mValue, 'm')))), 'The app must upload values and times exactly as the watch reported them and must detect a changed copy')
  const u14 = u(caUpload, 'provided', 'The app uploads measurements of a patient who has not consented, or no longer does', [H44], some('m', measurement, some('p', patient, and(where('m', 'on phone'), from('m', 'p'), is(pAuth, 'false', 'p')))), 'The app must not upload measurements of a patient who has not consented to monitoring')
  const u15 = u(caUpload, 'provided', 'The app uploads a poor-quality measurement without telling that it is poor', [H23], some('m', measurement, and(where('m', 'on phone'), is(mQuality, 'poor', 'm'), is(mPhoneQuality, 'good', 'm'))), 'The app must upload the quality of each measurement, and treat a measurement without a quality indication as unverified')
  const u16 = u(caUpload, 'too-early-late', 'The app uploads a measurement later than the clinical use accepts', [H33, H25], some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on phone'), is(pOnline, 'true', 'p')))), 'The app must upload within the maximum delay of the clinical use, and tell the clinician when it cannot')
  const u19 = u(caUpload, 'provided', 'The app uploads a measurement that is already older than the clinical use accepts, without saying that it is late', [H33], some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on phone'), gt(variable(mDelay, 'm'), variable(pMaxDelay, 'p'))))), 'The app must upload within the maximum delay and make a late measurement visible as late')
  const u17 = u(caUpload, 'provided', 'The app uploads the same measurement twice, or measurements out of order', [H15, H22], some('m', measurement, some('n', measurement, some('p', patient, and(where('m', 'on phone'), where('n', 'on platform'), from('m', 'p'), from('n', 'p'), eq(variable(mTaken, 'm'), variable(mTaken, 'n')))))), 'The app must upload each measurement once and with a sequence number, so duplicates and gaps can be seen')
  const u18 = u(caUpload, 'provided', 'The app uploads a measurement while earlier measurements of the same patient are lost, so the platform holds only part of the data', [H32], some('m', measurement, some('n', measurement, some('p', patient, and(where('m', 'on phone'), from('m', 'p'), from('n', 'p'), where('n', 'lost'))))), 'The dashboard must show the data of a patient as partial while measurements of that patient are lost')
  // Send monitoring configuration
  // Set thresholds (doctor)
  const u31 = u(caThr, 'provided', 'A clinician sets bounds for a patient they are not responsible for', [H14, H42], some('c', clinician, some('p', patient, is(vResp, 'false', 'c', 'p'))), 'The dashboard must let a clinician set bounds only for patients they are responsible for')
  const u33 = u(caThr, 'provided', 'A clinician saves bounds that the portal then keeps or uses differently from what was entered, and assumes they are in force', [H14, H15], some('t', threshold, some('p', patient, and(is(vApplies, 'true', 't', 'p'), pending('t')))), 'The portal must show the bounds in force next to what was entered, so that a difference is seen')
  const u35 = u(caThr, 'provided', 'A clinician sets the first bounds for a patient, so that measurements already on the platform and the flags no longer fit them', [H14, H15, H24], some('t', threshold, some('p', patient, is(vApplies, 'false', 't', 'p'))), 'Bounds must be evaluated for the measurements already on the platform and every flag and warning must be updated')
  // Show patient data
  const u41 = u(caShow, 'provided', 'The dashboard shows a patient\'s data to a clinician who is not responsible for the patient', [H42], some('c', clinician, some('p', patient, is(vResp, 'false', 'c', 'p'))), 'The dashboard must show a patient\'s data only to clinicians responsible for that patient')
  const u42 = u(caShow, 'provided', 'The dashboard shows data of a patient who has not consented', [H44], some('p', patient, is(pAuth, 'false', 'p')), 'The dashboard must not show data of a patient who has not consented to monitoring')
  const u43 = u(caShow, 'provided', 'The dashboard shows a measurement under a patient it was not taken from', [H11], some('m', measurement, some('p', patient, and(is(vRecFor, 'true', 'm', 'p'), is(vTakenFrom, 'false', 'm', 'p')))), 'The dashboard must show each measurement under the patient it is recorded for, which must be the patient it was taken from')
  const u44 = u(caShow, 'provided', 'The dashboard shows more detail than the clinician\'s role permits', [H43], some('c', clinician, gt(variable(cDetail, 'c'), variable(cPermitted, 'c'))), 'The dashboard must show only the level of detail the clinician\'s role permits')
  const u45 = u(caShow, 'not-provided', 'The dashboard does not show a responsible clinician the data that is on the platform', [H31, H34], some('c', clinician, some('p', patient, some('m', measurement, and(is(vResp, 'true', 'c', 'p'), is(pAuth, 'true', 'p'), is(cValid, 'true', 'c'), le(variable(cDetail, 'c'), variable(cPermitted, 'c')), le(variable(cResp, 'c'), variable(cRespOk, 'c')), le(variable(cInterp, 'c'), variable(cInterpOk, 'c')), from('m', 'p'), where('m', 'on platform'), is(vAccessed, 'false', 'c', 'p'))))), 'A responsible clinician must always be able to see the data of their patients')
  const u46 = u(caShow, 'too-early-late', 'The dashboard shows the requested data slower than the clinician accepts', [H52], some('c', clinician, gt(variable(cResp, 'c'), variable(cRespOk, 'c'))), 'The dashboard must show requested data within the response time the clinician accepts')
  const u47 = u(caShow, 'provided', 'The dashboard shows patient data to a clinician whose account is no longer valid', [H41], some('c', clinician, is(cValid, 'false', 'c')), 'The dashboard must show data only to a clinician with a valid account')
  const u48 = u(caShow, 'provided', 'The dashboard shows the data in a way that takes the clinician too long to interpret', [H54], some('c', clinician, gt(variable(cInterp, 'c'), variable(cInterpOk, 'c'))), 'The dashboard must present data so that a clinician can interpret it with the effort they accept')
  // Flag threshold breach
  const u51 = u(caFlag, 'not-provided', 'The dashboard does not flag a patient who is outside the bounds', [H15], some('p', patient, and(exceeds('p'), is(pAlert, 'false', 'p'))), 'A patient outside the bounds set by the doctor must be flagged')
  const u52 = u(caFlag, 'provided', 'The dashboard flags a patient who is not outside the bounds', [H15, H55], some('p', patient, not(exceeds('p'))), 'A patient must be flagged only when outside the bounds set by the doctor')
  const u53 = u(caFlag, 'too-early-late', 'The dashboard flags a patient only long after the measurement outside the bounds has arrived', [H15, H33], some('p', patient, some('m', measurement, and(exceeds('p'), is(pAlert, 'false', 'p'), from('m', 'p'), where('m', 'on platform')))), 'A flag must be raised as soon as the measurement outside the bounds has been stored')
  // Show data warning
  const u61 = u(caWarn, 'not-provided', 'The dashboard does not warn that measurements of a patient are missing for good', [H21], some('p', patient, some('m', measurement, and(from('m', 'p'), where('m', 'lost'), is(pWarn, 'false', 'p')))), 'The dashboard must warn when measurements of a patient are missing for good')
  const u62 = u(caWarn, 'not-provided', 'The dashboard does not warn that the watch measures less often than the care plan requires', [H22], some('d', device, some('p', patient, and(is(vPaired, 'true', 'd', 'p'), gt(variable(dInterval, 'd'), variable(pReq, 'p')), is(pWarn, 'false', 'p')))), 'The dashboard must warn when the watch measures less often than the care plan requires')
  const u63 = u(caWarn, 'not-provided', 'The dashboard does not warn about a poor-quality measurement', [H23], some('m', measurement, and(where('m', 'on platform'), is(mQuality, 'poor', 'm'), is(mRecQuality, 'good', 'm'))), 'The dashboard must show the quality of every measurement, and warn about measurements of poor or unknown quality')
  const u64 = u(caWarn, 'not-provided', 'The dashboard does not warn that a measurement was taken in other conditions than its bounds are meant for', [H24], some('m', measurement, some('p', patient, some('t', threshold, and(from('m', 'p'), is(vApplies, 'true', 't', 'p'), ne(variable(mActivity, 'm'), variable(tFor, 't')), is(pWarn, 'false', 'p'))))), 'The dashboard must warn when a measurement was taken in other conditions than its bounds are meant for')
  const u65 = u(caWarn, 'not-provided', 'The dashboard does not warn that measurements that should have arrived are still missing', [H25], some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on phone'), is(pOnline, 'false', 'p'), is(pWarn, 'false', 'p')))), 'The dashboard must warn when measurements that should have arrived are missing')
  const u66 = u(caWarn, 'provided', 'The dashboard warns about a problem that does not exist', [H55], some('p', patient, and(none('m', measurement, and(from('m', 'p'), where('m', 'lost'))), none('m', measurement, and(where('m', 'on platform'), is(mQuality, 'poor', 'm'), is(mRecQuality, 'good', 'm'))), none('m', measurement, some('t', threshold, and(from('m', 'p'), is(vApplies, 'true', 't', 'p'), ne(variable(mActivity, 'm'), variable(tFor, 't'))))), none('m', measurement, and(from('m', 'p'), where('m', 'on phone'), is(pOnline, 'false', 'p'))), none('d', device, and(is(vPaired, 'true', 'd', 'p'), gt(variable(dInterval, 'd'), variable(pReq, 'p')))))), 'The dashboard must warn only about real problems with the data, to keep warnings credible')
  // Wear watch, pair watch (patient)
  const u71 = u(caWear, 'not-provided', 'The patient does not wear the watch, or it is empty, although it is paired and in use', [H31, H21], some('d', device, some('p', patient, and(is(vPaired, 'true', 'd', 'p'), isNot(dState, 'worn and working', 'd')))), 'The solution must notice that the watch is not worn, empty or out of range and tell the patient and the clinician')
  const u73 = u(caWear, 'stopped-too-soon', 'The patient takes the watch off during the time it should be worn', [H21, H53], some('d', device, some('p', patient, and(is(vWorn, 'true', 'd', 'p'), is(pAuth, 'true', 'p')))), 'Charging and wearing must be designed so that the patient can keep the gap short, and gaps must be visible')
  const u75 = u(caWear, 'provided', 'The patient wears the watch although wearing and charging take more effort than they accept', [H53], some('p', patient, some('d', device, and(is(vPaired, 'true', 'd', 'p'), is(dState, 'worn and working', 'd'), gt(variable(pCare, 'p'), variable(pCareOk, 'p'))))), 'Wearing and charging must stay within the effort the patient accepts')
  const u81 = u(caPair, 'provided', 'The patient pairs the watch to their account while another person wears it', [H11], some('d', device, some('p', patient, some('x', patient, and(is(vWorn, 'true', 'd', 'x'), is(vWorn, 'false', 'd', 'p'))))), 'Pairing must tie the watch to the patient who wears it and show who it is paired to')
  const u82 = u(caPair, 'not-provided', 'The patient who wears a watch does not pair it, although monitoring is authorised', [H51], some('p', patient, some('d', device, and(is(pAuth, 'true', 'p'), is(vWorn, 'true', 'd', 'p'), is(vPaired, 'false', 'd', 'p'), le(variable(dInterval, 'd'), variable(pReq, 'p'))))), 'Pairing must be completable by the patient alone')
  const u84 = u(caPair, 'provided', 'The patient pairs a watch whose sampling is slower than the care plan requires', [H22], some('d', device, some('p', patient, and(is(vPaired, 'false', 'd', 'p'), gt(variable(dInterval, 'd'), variable(pReq, 'p'))))), 'Enrolment must check that the watch can sample as often as the care plan requires')
  const u83 = u(caPair, 'provided', 'The patient completes pairing after more effort than they accept', [H51], some('p', patient, some('d', device, and(is(vPaired, 'true', 'd', 'p'), gt(variable(pSetup, 'p'), variable(pSetupOk, 'p'))))), 'Pairing and enrolment must stay within the effort the patient accepts')
  // Request measurements from watch, show readings
  const u91 = u(caSync, 'not-provided', 'The app does not fetch a measurement that is waiting on the watch', [H31, H32], some('m', measurement, some('d', device, some('p', patient, and(is(vTakenBy, 'true', 'm', 'd'), from('m', 'p'), is(pOnline, 'true', 'p'), where('m', 'on watch'))))), 'The app must fetch measurements from the watch regularly, also in the background')
  const u94 = u(caSync, 'provided', 'The app fetches measurements while the phone is offline, so they sit on the phone with no warning that they have not arrived', [H25], some('m', measurement, some('p', patient, and(from('m', 'p'), where('m', 'on watch'), is(pOnline, 'false', 'p'), is(pWarn, 'false', 'p')))), 'The dashboard must warn when measurements are held on the phone for longer than the care plan allows')
  const u92 = u(caSync, 'too-early-late', 'The app fetches a measurement only after the watch has overwritten it', [H31], some('d', device, some('m', measurement, and(is(vTakenBy, 'true', 'm', 'd'), where('m', 'on watch'), ge(count('n', measurement, and(is(vTakenBy, 'true', 'n', 'd'), where('n', 'on watch'))), variable(dCap, 'd'))))), 'The app must fetch before the watch overwrites unfetched data')
  const u93 = u(caReadings, 'provided', 'The app shows readings on a phone that is locked or used by someone else', [H45], some('p', patient, or(is(pLocked, 'true', 'p'), is(pOther, 'true', 'p'))), 'The app must show readings only after the phone is unlocked and must not put readings into notifications')
  const u95 = u(caReadings, 'provided', 'The app shows the latest value although nobody is logged in, or the account has been closed', [H41], some('p', patient, or(is(pLogged, 'false', 'p'), is(pAcct, 'false', 'p'))), 'The app must show data only in a session of a valid account, and end the session when the account is closed')
  const u96 = u(caLogin, 'provided', 'The patient logs in on a phone that someone else uses, so that person sees and uploads data under the patient\'s account', [H11, H45], some('p', patient, and(is(pAcct, 'true', 'p'), is(pOther, 'true', 'p'))), 'The app must bind the session to the person (device lock, re-authentication) and end it when the phone changes hands')
  const u97 = u(caLogin, 'not-provided', 'The patient cannot log in to the app (the identity provider or the account fails), although they are enrolled', [H51, H31], some('p', patient, and(is(pAcct, 'true', 'p'), is(pLogged, 'false', 'p'), is(pOther, 'false', 'p'), is(pAuth, 'true', 'p'))), 'Logging in must work offline-tolerantly and with a recovery path, and the patient must be told when data is not collected')

  // a controller's process model covers every world variable its UCA contexts mention
  for (const x of itemsOfKind(b.project, 'uca')) {
    const node = (b.project.items[x.ca] as { from: Id<'node'> }).from
    for (const v of varsOf(x.when, b.project)) b.belief(node, v)
  }

  /* ---- loss scenarios: one per UCA (why it occurs), and how an action fails on the way */
  const sc = (uca: Id<'uca'>, title: string, cause: 'controller-failure' | 'control-algorithm' | 'process-model' | 'feedback' | 'other-controller', element: Id<'node'>, adversarial = false) => b.scenario(uca, title, { cause, element, adversarial })
  const s11 = sc(u11, 'The phone operating system suspends the app in the background (battery saving) and the sync is not triggered; the app believes there is nothing to upload', 'controller-failure', app)
  const s12 = sc(u12, 'The phone or watch is shared or handed over (a relative wears the watch); the watch cannot sense whose body it measures, so the app attributes every measurement to the paired patient', 'process-model', app)
  const s13 = sc(u13, 'A watch firmware update changes the metric (a different sampling window or unit) while the app mapping stays the same, or the copy on the phone is corrupted; values look valid but mean something else', 'feedback', app)
  const s13b = sc(u13, 'An adversary with the patient\'s phone, or a stolen app token, uploads fabricated or altered measurements; the watch does not sign measurements end to end (assumption 2.4), so the platform cannot tell', 'other-controller', app, true)
  const s14 = sc(u14, 'The patient withdrew consent on the platform side, but the app has no process model of it and keeps uploading in the background', 'process-model', app)
  const s15 = sc(u15, 'The watch gives no quality indication for some measurements (not worn, loose strap); the app treats a measurement without indication as good', 'process-model', app)
  const s16 = sc(u16, 'The phone is offline for a day (no mobile data, airplane mode); the app has no way to tell the clinician, and uploads a backlog when it is online again', 'feedback', app)
  const s17 = sc(u17, 'A sync that was interrupted is repeated from the start, and the app has no sequence number to recognise measurements the platform already has', 'control-algorithm', app)
  const s18 = sc(u18, 'A measurement arrives while earlier measurements of the same patient are lost; the dashboard shows what it has and does not say that data is missing', 'process-model', ecare)
  const s31 = sc(u31, 'The doctor\'s role grants access to all patients of the department, so bounds can be set for a patient someone else is responsible for', 'control-algorithm', ecare)
  const s35 = sc(u35, 'The first bounds are saved and the platform applies them to new measurements only, so flags and warnings for the measurements already there stay as they were', 'control-algorithm', ecare)
  const s19 = sc(u19, 'A backlog is uploaded in one batch and shown with the upload time, so a measurement that was taken days ago looks current', 'process-model', app)
  const s84 = sc(u84, 'The watch model that the hospital hands out samples every few minutes by default, and nobody compares that with the care plan', 'process-model', app)
  const s94 = sc(u94, 'The phone has no connection when the app fetches; the measurements wait on the phone and the dashboard shows nothing about them', 'feedback', app)
  const s33 = sc(u33, 'The doctor changes the bounds, sees "saved", and assumes they are in force; a unit, decimal separator or an old value in the portal makes it use other bounds, and the page does not show the bounds in force', 'feedback', doctor)
  const s41 = sc(u41, 'A clinician account is shared or compromised (phished credentials); the responsibility list is not checked on each view', 'process-model', ecare, true)
  const s42 = sc(u42, 'Consent is withdrawn on the phone, but the dashboard keeps showing the stored data and does not know about the withdrawal', 'process-model', ecare)
  const s43 = sc(u43, 'Measurements of two patients sharing one phone are recorded under the patient of the logged-in account, and the dashboard trusts the recorded patient', 'process-model', ecare)
  const s44 = sc(u44, 'The dashboard has one view for all roles and the level of detail is a client-side filter; a clinician with a summary role asks for the raw data by changing the request', 'control-algorithm', ecare, true)
  const s45 = sc(u45, 'The dashboard asks for the stored data and the request times out; it shows an empty page instead of an error', 'feedback', ecare)
  const s46 = sc(u46, 'The dashboard computes the overview of all patients on every page load, so it responds slowly when many patients have much data', 'control-algorithm', ecare)
  const s47 = sc(u47, 'A clinician left the hospital but the account is not removed from the platform, because the hospital identity provider and the platform are not synchronised (assumption 2.9)', 'process-model', ecare, true)
  const s48 = sc(u48, 'The dashboard shows raw measurements and several units and views at once; the clinician has to find what matters in a long list', 'control-algorithm', ecare)
  const s51 = sc(u51, 'The platform evaluates bounds on batches or on averages, so a short excursion inside a batch is smoothed away; or default bounds are used', 'control-algorithm', ecare)
  const s52 = sc(u52, 'A measurement of poor quality (loose strap, movement) falls outside the bounds and is flagged, although the patient is fine', 'process-model', ecare)
  const s53 = sc(u53, 'A late backlog is evaluated in the order it arrives, and the flag waits behind the older measurements in the queue', 'control-algorithm', ecare)
  const s54 = sc(u52, 'Every measurement outside the bounds sends its own flag, so one restless night produces dozens of flags a day', 'control-algorithm', ecare)
  const s61 = sc(u61, 'The dashboard shows only the data it has and has no notion of a measurement that is missing; gaps look like a patient with calm readings', 'process-model', ecare)
  const s62 = sc(u62, 'The watch lowers its sampling to save battery; the platform knows neither the actual nor the required sampling interval', 'feedback', ecare)
  const s63 = sc(u63, 'The platform stores value and time only; the quality indication does not survive the upload, so poor measurements look like good ones', 'control-algorithm', ecare)
  const s64 = sc(u64, 'The doctor set the bounds for rest, the patient exercises, and the dashboard does not know the activity of the measurement', 'process-model', ecare)
  const s65 = sc(u65, 'The dashboard shows the time of the last measurement in small print only; a backlog is not recognised as such', 'process-model', ecare)
  const s66 = sc(u66, 'Warnings are raised for every short gap (a night without the watch), so clinicians learn to ignore them', 'control-algorithm', ecare)
  const s71 = sc(u71, 'The patient forgets to charge or put on the watch again, and the app cannot tell the difference between "not worn" and "no change in the readings"', 'feedback', app)
  const s73 = sc(u73, 'The watch must be charged daily and the patient takes it off for hours; nobody tells the patient that the gap matters', 'feedback', app)
  const s75 = sc(u75, 'The watch must be charged every day and re-paired after each update', 'feedback', app)
  const s81 = sc(u81, 'Pairing is done by a relative or nurse with the patient\'s phone, who pairs the watch under the wrong account', 'process-model', app)
  const s82 = sc(u82, 'Pairing needs an account, a code from the hospital and a BLE pairing; the patient gives up half-way and nobody notices', 'feedback', app)
  const s83 = sc(u83, 'Pairing needs help at the hospital and takes an hour', 'feedback', app)
  const s91 = sc(u91, 'The BLE connection fails silently when the phone is out of range, and the app does not retry', 'controller-failure', app)
  const s92 = sc(u92, 'The watch holds a limited buffer; the app syncs once a day and the buffer is overwritten when the patient is active', 'process-model', app)
  const s95 = sc(u95, 'The patient\'s account is closed at the identity provider (or consent ends), but the app keeps its session and its token, so it still shows and uploads data', 'process-model', app)
  const s96 = sc(u96, 'The patient logs in on a family phone or hands the phone to someone; the session never expires and is not tied to the person', 'process-model', app)
  const s97 = sc(u97, 'The OAuth identity provider is unavailable or the token expires while the patient is offline, and the app can neither log in nor tell why', 'feedback', app)
  const s93 = sc(u93, 'The app shows readings in notifications for convenience; on a shared or lost phone anyone can read them', 'control-algorithm', app)
  const cs = (ca: Id<'ca'>, hazards: Id<'hazard'>[], title: string, cause: 'actuator' | 'controlled-process' | 'delivery' | 'receiver' | 'environment', adversarial = false) => b.caScenario(ca, hazards, title, { cause, element: ca, adversarial })
  const cUp = cs(caUpload, [H13, H11, H41], 'The upload is intercepted or modified in transit (untrusted Wi-Fi, a weak TLS configuration, a rogue proxy), or sent to a spoofed endpoint', 'delivery', true)
  const cFlag = cs(caFlag, [H15], 'The flag is shown on a dashboard page that the clinician does not open, or in a colour that is not visible on the hospital screens', 'receiver')
  const cThr = cs(caThr, [H14, H11], 'The doctor\'s entry is lost or corrupted between the browser and the platform (session timeout, a unit or decimal separator misread), and the dashboard still shows the old value', 'delivery')
  const cPair = cs(caPair, [H11, H51], 'The pairing code is typed wrong, expires, or the BLE bond fails; the patient ends up with a watch that is paired to nothing, or to an old account', 'receiver')
  const cSync = cs(caSync, [H31, H32], 'The request does not reach the watch (out of range, battery saving on the watch, BLE stack in a bad state), or the watch returns only part of its buffer', 'receiver')
  const cShow = cs(caShow, [H11, H44], 'The dashboard page is served from a cache or from an earlier session, so it shows data that is not the current patient\'s or that is no longer authorised', 'delivery')
  const cWarn = cs(caWarn, [H21, H25], 'The warning is rendered but hidden in a collapsed panel, or in a colour that is not visible on hospital screens', 'receiver')
  const cLogin = cs(caLogin, [H51, H31], 'The redirect to the identity provider fails (browser or app switch, expired code), so the login is not completed although the patient entered the right credentials', 'receiver')
  const cRead = cs(caReadings, [H45], 'The operating system shows notification content on the lock screen or on a paired smartwatch or car display', 'environment')
  const cWear = cs(caWear, [H11], 'A relative wears the watch for a day (to try it, or because the patient is in hospital) and the wearer is not detected', 'environment')
  b.set(s13b, { stride: ['Spoofing', 'Tampering'] }); b.set(s41, { stride: ['Spoofing', 'Elevation of privilege'] }); b.set(s44, { stride: ['Elevation of privilege', 'Information disclosure'] })
  b.set(s47, { stride: ['Spoofing'] }); b.set(cUp, { stride: ['Tampering', 'Information disclosure'] })

  /* ---- requirements / mitigations (starter set, from the scenarios) */
  const rq = (text: string, ...src: Id<'scenario'>[]) => b.requirement(text, src.length === 1 ? src[0] : src)
  rq('Use background sync that survives battery saving; detect a sync that did not run and tell the patient to open the app', s11, s91)
  rq('Bind the watch to one patient at pairing; ask the patient on every sync period whether they are still the wearer, and mark measurements for which that is unknown; the dashboard shows the patient the watch was paired to at the time of the measurement', s12, s43, cWear, s81)
  rq('Record the metric, unit and firmware version with each measurement and refuse data from a firmware version the mapping does not know; keep a checksum of every measurement from the watch to the platform', s13)
  rq('Authenticate the app and the patient on the platform; sign uploads in the app and check them on the platform', s13b)
  rq('Let the app know the consent state of the patient, and stop uploading when consent is withdrawn; the platform locks the data', s14, s42)
  rq('Record the quality of each measurement and pass it on; treat a missing indication as "unknown quality" and show it', s15, s63)
  rq('Upload the time a measurement was taken (from the watch, with an offset to the phone clock at sync) and show the time of the latest measurement with a "no data since" banner', s16, s65)
  rq('Give each measurement a sequence number per device; the platform stores it once and shows gaps and partial data', s17, s61, s18)
  rq('Re-evaluate the measurements already on the platform, and update every flag and warning, whenever bounds are set or changed', s35)
  rq('Show the time a measurement was taken and flag a measurement older than the maximum delay as late', s19)
  rq('Check at enrolment that the watch can sample as often as the care plan requires', s84)
  rq('Warn when measurements have waited on the phone for longer than the care plan allows, and tell the patient to connect', s94)
  rq('Read the bounds in force back to the doctor after every save, and show a difference with what was entered', s33)
  rq('Check the clinician\'s responsibility for the patient on every view and every change of bounds, with a role-based level of detail enforced on the server', s31, s41, s44)
  b.requirement('Show a "no bounds set" state for a monitored patient without bounds', H15)
  rq('Show a visible error and never an empty page when stored data cannot be loaded', s45)
  rq('Load the dashboard overview from a precomputed summary; keep the response times within the agreed bound', s46)
  rq('Show raw data only on request, behind a summary that answers the clinician\'s usual question', s48)
  rq('Synchronise clinician accounts with the hospital identity provider and remove an account that is no longer valid', s47)
  rq('Evaluate every single measurement against the patient-specific bounds, in order of measurement time, ahead of any backlog', s51, s53)
  rq('Do not flag a measurement of poor or unknown quality; ask for a confirming measurement first', s52)
  rq('Aggregate flags per patient and per period, and limit the number of flags per day to the number agreed with the clinician', s54)
  rq('Compare the achieved sampling interval with the care plan, and warn on a shortfall', s62)
  rq('Record the activity of each measurement (from the watch) and the conditions the bounds are meant for, and warn on a mismatch', s64)
  rq('Warn only for gaps longer than a limit agreed with the clinician', s66)
  rq('Tell the patient and the clinician when no measurement has arrived for longer than the monitoring plan allows', s71, s73)
  rq('Keep wearing and charging within the effort agreed with the patient; offer a longer battery life or a charging routine', s75)
  rq('Make pairing a guided flow of a few steps, with help at the hospital for patients who need it, and tell the hospital when it is not completed', s82, s83, cPair)
  rq('Fetch from the watch often enough that the watch buffer is never overwritten; make fetching resumable and check that all of it arrived', s92, cSync)
  rq('Bind the session to a device lock or re-authentication, expire it, and end it when the account is closed or consent ends (token revocation check on every upload)', s95, s96)
  rq('Make the login redirect robust (retry, clear error) and offer a recovery path for failed logins and tell the patient and the care team when data is not being collected because the patient cannot log in', s97, cLogin)
  rq('Never put readings in notifications; hide them behind the phone unlock and an app PIN; suppress content on the lock screen and on connected devices', s93, cRead)
  rq('Use TLS with certificate pinning for uploads and the configuration channel', cUp)
  rq('Show a flag where the clinician works, with more than colour, and require an acknowledgement; show warnings at the top of the patient view', cFlag, cWarn)
  rq('Validate the entry of bounds (unit, range, lower below upper) and read the stored bounds back to the doctor after every save', cThr)
  rq('Never cache patient data in the browser or on the platform edge; bind each page to the clinician\'s current session and consent', cShow)
  b.mitigation('Warn the clinician that the solution is not an emergency system', u51)

  /* ---- assumptions (from the project) and the formal ones */
  b.assumption('Purpose: not an alarm or emergency system', { description: 'The solution is not an alarm or emergency system. Clinicians do not rely on it for real-time response. This lowers the severity of availability threats (H3), but integrity threats (H1, H2) can still lead to L1 through wrong clinical management.', about: [pw] })
  b.assumption('Third party: Comarch operates the platform, dashboard and probably the app', { description: 'Comarch operates the e-Care platform, the dashboard and probably the app. Their security controls are outside the project\'s control; the platform side is covered by assumption 2.8. The hospitals\' own systems are likewise outside the project\'s control and are covered by assumption 2.9.', about: [ecare] })
  b.assumption('Phone: not a trusted computing base', { description: 'The phone may be the patient\'s own device (BYOD) and may be shared, outdated, rooted or jailbroken. The phone is not a trusted computing base.', about: [app] })
  b.assumption('Watch: firmware and BLE are the manufacturer\'s', { description: 'Watch firmware and the BLE protocol are Garmin\'s. The project does not change them. Measurements are not end-to-end signed by the watch (assumption, to be confirmed). Integrity therefore depends on the phone and the transport.', about: [pw] })
  b.assumption('Clinician access: individual accounts over the internet or the hospital network', { description: 'Clinicians reach the e-Care dashboard over the internet or the hospital network with individual accounts.', about: [doctor] })
  b.assumption('Separation from the housing subsystem', { description: 'The patient-monitoring system is separate from the housing subsystem: no data linkage, no shared identifiers, accounts or infrastructure.' })
  b.assumption('Threat actors: nation-state actors are out of scope', { description: 'Nation-state threat actors are out of scope (2.4).' })
  b.assumption('Comarch platform security and privacy assurance', { description: 'Comarch is assumed to have a secure software development lifecycle, to apply security best practices and to comply with the security and privacy regulation applicable to the e-Care platform. Threats located inside the platform (its internals, tenant isolation, platform database and backups, platform insiders, platform-side logging) are therefore not analysed as open threats.', about: [ecare] })
  b.assumption('Hospital systems security and privacy assurance', { description: 'The hospital systems that interact with the solution (EHR, identity provider or SSO, hospital network and server infrastructure, and the hospital-side part of the EHR ↔ e-Care interface) are assumed to be developed and procured under a secure development lifecycle, to be operated according to security best practices (patching, hardening, segmentation, backup, monitoring) and to comply with the security and privacy regulation applicable to hospitals (for example GDPR, NIS2 and national health-data rules). Threats located inside these systems (EHR internals, the identity provider, hospital infrastructure and its ransomware resilience) are therefore not analysed as open threats.', about: [ehr] })
  // nothing has happened yet: no relationship holds, nothing is flagged or lost, what is recorded equals what was measured
  const noRelations = () => itemsOfKind(b.project, 'relationship').map((r) => {
    const pv = predicateOf(b.project, r.id)!.id as Id<'variable'>
    const names = r.ends.map((_, i) => `r${i + 1}`)
    return r.ends.reduceRight((body: Expr, e, i) => every(names[i], e.entity, body), is(pv, 'false', ...names))
  })
  b.assumption('A measurement is taken from at most one person, and recorded for at most one patient', { role: 'invariant', about: [measurement], when: every('m', measurement, and(le(count('p', patient, from('m', 'p')), num(1)), le(count('p', patient, is(vRecFor, 'true', 'm', 'p')), num(1)))) })
  b.assumption('Start of operation: nobody is paired, monitored, flagged or accessing data, and what is recorded equals what was measured', { role: 'initial', about: [patient, device, threshold, measurement, clinician], when: and(
    ...noRelations(),
    every('p', patient, and(is(pAuth, 'false', 'p'), is(pAcct, 'false', 'p'), is(pLogged, 'false', 'p'), is(pAlert, 'false', 'p'), is(pShown, 'false', 'p'), le(variable(pSetup, 'p'), variable(pSetupOk, 'p')), le(variable(pCare, 'p'), variable(pCareOk, 'p')))),
    every('c', clinician, and(is(cDetail, 'summary', 'c'), le(variable(cResp, 'c'), variable(cRespOk, 'c')), le(variable(cInterp, 'c'), variable(cInterpOk, 'c')))),
    every('d', device, is(dState, 'not worn', 'd')),
    every('t', threshold, and(eq(variable(tApplied, 't'), variable(tSet, 't')), eq(variable(tAppliedLo, 't'), variable(tSetLo, 't')))),
    every('m', measurement, and(where('m', 'on watch'), eq(variable(mRecValue, 'm'), variable(mValue, 'm')), eq(variable(mRecTime, 'm'), variable(mTaken, 'm')), eq(variable(mPhoneValue, 'm'), variable(mValue, 'm')))),
  ) })

  // a first rating (1..5) and a drafted trace for every scenario. Severity follows the worst top-level hazard (harm and disclosure 4, missing data 3, impracticality 2);
  // likelihood is 3 for flaws of the design, 2 for attacks and for failures in transit or the environment. A starting point for the team to review.
  const severityOf: [Id<'hazard'>, number][] = [[H1, 4], [H2, 4], [H3, 3], [H4, 4], [H5, 2]]
  b.update((p) => {
    const items = { ...p.items }
    const q = { ...p, items } as Project
    const root = (id: Id): Id => { let h = items[id] as { parent: Id | null }; let cur = id; while (h?.parent) { cur = h.parent; h = items[cur] as { parent: Id | null } } return cur }
    for (const x of Object.values(items)) {
      if (x.kind !== 'scenario') continue
      const severity = Math.max(...scenarioHazards(q, x).map((h) => severityOf.find(([r]) => r === root(h))?.[1] ?? 0), 1)
      const likelihood = x.adversarial || ['delivery', 'environment', 'controlled-process'].includes(x.cause) ? 2 : 3
      const drafted = { ...x, severity, likelihood, trace: syncInstances(q, draftTrace(q, x)) } as typeof x
      // a draft that does not show its UCA (the drafter cannot satisfy a comparison between two variables) is left out
      items[x.id] = analyzeScenario(q, drafted).some((f) => f.type === 'no-witness') ? { ...x, severity, likelihood } : drafted
    }
    return { ...p, items } as Project
  })
  void [L4, L3]
  return b.project
}
