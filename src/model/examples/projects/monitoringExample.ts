import { projectBuilder } from '../builder/build'
import { predicateOf } from '../../domain/relations'
import { applyStructType, defineType } from '../../domain/namedTypes'
import { itemsOfKind } from '../../project/tree'
import { varsOf } from '../../lang/literals'
import { updateItem } from '../../project/edit'
import { typeSpec } from '../../types/typeSpec'
import { add, and, contains, count, eq, every, excluding, ge, gt, iff, implies, is, isNot, le, lt, nameRef, ne, none, not, num, or, param, primed, size, some, sub, val, variable } from '../../expr/build'
import { draftTrace } from '../../simulation/traceDraft'
import { analyzeScenario } from '../../simulation/analysis'
import { scenarioHazards } from '../../stpa/hazards'
import type { Expr } from '../../expr/ast'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'

/**
 * Remote follow-up of patients: the hospital hands out a wearable (Garmin watch), the patient logs in to a monitoring app on their phone with
 * their own account (OAuth), the app fetches measurements from the watch over Bluetooth and uploads them to a third-party platform (Comarch e-Care),
 * where the care team sees them on a dashboard. A doctor sets bounds per patient in the portal (they stay there; the patient sees only their latest value)
 * and a measurement outside them flags the patient for follow-up. It is not an alarm or emergency system.
 *
 * Scope: the collecting solution (watch, app, phone) and how the hospital uses the platform (enrolment, access, bounds, flags and notices);
 * not the platform's or the hospital systems' internals (assumptions 2.8, 2.9).
 *
 * Domain model: what is true of the world (who wears which watch, whose body a measurement was taken from, its value, time, quality and activity,
 * who treats whom, consent, who is in the care team, what a phone is and who holds it) next to what the solution holds about it (the copy on the phone,
 * the recorded measurement and the patient it is recorded for, the bounds applied, access granted, accounts, sessions, flags and notices).
 * Hazards are differences between the two, so each is formal without an attribute that names it; each top-level hazard is the failure of
 * a domain notion (a named condition) that its sub-hazards refine.
 */
export function monitoringExampleProject(): Project {
  const b = projectBuilder({
    name: 'Patient monitoring platform',
    description: 'Remote follow-up of patients: a hospital-issued watch measures the patient, an app on the patient\'s phone (own account, OAuth login) fetches the measurements and uploads them to a third-party platform (e-Care), the care team sees them on a dashboard, and a measurement outside the bounds a doctor set in the portal flags the patient for follow-up. Not an alarm or emergency system. STPA and STPA-Sec analysis of the collecting solution and the hospital\'s use of the platform.',
  })

  /* ---- losses: what the stakeholders (patients, the hospital) must not lose */
  const L1 = b.loss('A patient is harmed', { description: 'Physical harm (a deterioration that is not acted on in time, a treatment changed on wrong data) or psychological harm (needless worry, a needless call-in).' })
  const L2 = b.loss('A patient\'s health data is disclosed to people or organisations not entitled to it', { description: 'Loss of privacy and of control over one\'s own health data.' })
  const L3 = b.loss('The hospital cannot follow up its patients remotely as intended', { description: 'Patients are not followed up as their care plan says, the picture of their condition over time is not obtained, or patients and clinicians stop using the solution (mission loss).' })
  const L4 = b.loss('Care resources are wasted', { description: 'Clinician time, consultations and admissions spent on patients who did not need them.' })
  const L5 = b.loss('The hospital faces legal, regulatory or reputational damage', { description: 'Fines and claims (GDPR, medical-device and patient-rights rules) and the loss of reputation that follows a breach or an incident.' })

  /* ---- hazards: system states; the sub-hazards are the ways the parent's domain notion fails */
  const H1 = b.hazard('The solution shows data about a patient that misrepresents the patient', [L1, L3, L4, L5], { description: 'Worst case: the care team acts on, or fails to act on, a picture of the patient that is false (another person\'s data, wrong values or times, a flag that means something else).' })
  const H11 = b.hazard('A measurement is shown for another patient than the one it was taken from, or for nobody (subject mismatch)', [], { parent: H1 })
  const H12 = b.hazard('A measurement is shown with another time than the time it was taken (temporal mismatch)', [], { parent: H1 })
  const H13 = b.hazard('A measurement is shown with another value than the one measured (value mismatch)', [], { parent: H1 })
  const H14 = b.hazard('The bounds applied to a patient differ from the bounds the doctor set (meaning mismatch)', [], { parent: H1, description: 'Units, rounding, defaults or a save that did not take: the flag then means something else than the doctor intends.' })
  const H15 = b.hazard('The follow-up flag of a patient does not fit the patient\'s measurements: flagged without a measurement outside the bounds, or not flagged with one', [], { parent: H1 })
  const H16 = b.hazard('An enrolled patient has no bounds, so nothing about them can be flagged while the dashboard shows no flag', [], { parent: H1 })
  const H2 = b.hazard('The solution presents a patient\'s data as more complete, reliable or current than it is', [L1, L3], { description: 'Worst case: silence or a calm trend is read as "the patient is fine" while it means "we do not know".' })
  const H21 = b.hazard('Measurements of a patient are lost for good and no notice says the data is incomplete (coverage)', [], { parent: H2 })
  const H22 = b.hazard('The watch measures a patient less often than the care plan requires and no notice says so (sampling)', [], { parent: H2 })
  const H23 = b.hazard('A measurement of poor quality is recorded as good and no notice says so (quality)', [], { parent: H2 })
  const H24 = b.hazard('A measurement is judged against bounds meant for another activity (e.g. exercise against rest bounds) and no notice says so (scope)', [], { parent: H2 })
  const H25 = b.hazard('Measurements wait on a phone without connection while the data looks current and no notice says so (freshness)', [], { parent: H2 })
  const H3 = b.hazard('A patient\'s data does not reach the care team when it is needed', [L1, L3], { description: 'Worst case: a deterioration that was measured is never seen.' })
  const H31 = b.hazard('A measurement is lost before it reaches the platform', [], { parent: H3 })
  const H33 = b.hazard('A measurement reached the platform later than the clinical use allows', [], { parent: H3 })
  const H34 = b.hazard('A measurement that was on the platform has been deleted', [], { parent: H3, description: 'For example when the patient\'s app account is closed, although the data belongs to the medical record.' })
  const H35 = b.hazard('An authorised patient has no active care-team member with access (orphaned patient)', [], { parent: H3 })
  const H4 = b.hazard('A patient\'s health data is accessible outside the authorised scope', [L2, L5], { security: true, description: 'Outside the authorised scope: to someone who does not treat the patient, after consent ended, beyond a role, to a third party without agreement, or through an untrustworthy device.' })
  const H41 = b.hazard('Data is accessible through an account that should no longer exist: a clinician who left the care team, or a closed patient account', [], { parent: H4, security: true })
  const H42 = b.hazard('A clinician has seen data of a patient they do not treat', [], { parent: H4, security: true })
  const H43 = b.hazard('A clinician has been offered more of a patient\'s data than their role permits', [], { parent: H4, security: true })
  const H44 = b.hazard('A clinician has seen data of a patient who is not (or no longer) authorised for monitoring', [], { parent: H4, security: true })
  const H45 = b.hazard('A patient\'s readings are displayed on a phone that is locked or in someone else\'s hands', [], { parent: H4, security: true })
  const H46 = b.hazard('A third party holds a patient\'s data without the patient\'s agreement (vendor cloud, backup, analytics)', [], { parent: H4, security: true })
  const H47 = b.hazard('A patient\'s session is active on a compromised phone (rooted, malware, repackaged app)', [], { parent: H4, security: true })
  const H48 = b.hazard('A patient\'s measurements are held by an app logged in to another patient\'s account', [], { parent: H4, security: true })
  const H5 = b.hazard('A patient who is to be followed up is not being measured', [L1, L3], { description: 'Worst case: the care team believes the patient is monitored while nothing is collected.' })
  const H51 = b.hazard('An authorised patient has no working set-up (no watch bonded to a phone logged in to their account)', [], { parent: H5 })
  const H52 = b.hazard('The watch a patient wears runs out of battery before the patient\'s charging routine comes round', [], { parent: H5 })
  const H6 = b.hazard('A clinician has more patients needing attention (flagged or with a data notice) than they can review', [L1, L3, L4], { description: 'Worst case: a flagged patient waits unreviewed, or the care team stops trusting flags and notices.' })

  b.constraint('Every measurement must be shown for the patient it was taken from', H11)
  b.constraint('Every measurement must be shown with the time it was taken', H12)
  b.constraint('Every measurement must be shown with the value measured', H13)
  b.constraint('The bounds applied must be the bounds the doctor set, and the bounds in force must be shown back to the doctor', H14)
  b.constraint('A patient must be flagged exactly when a measurement of theirs is outside their bounds', H15)
  b.constraint('An enrolled patient without bounds must be shown as "no bounds set", never as "no flag"', H16)
  b.constraint('Incomplete data must be marked as incomplete', H21)
  b.constraint('A sampling rate below the care plan must be marked', H22)
  b.constraint('The quality of each measurement must be kept and shown', H23)
  b.constraint('A measurement must be judged only against bounds meant for its activity, or be marked', H24)
  b.constraint('Data must be marked as not current while measurements wait to be uploaded', H25)
  b.constraint('Measurements must reach the platform before the watch or phone discards them', H31)
  b.constraint('Measurements must reach the platform within the maximum delay of the care plan', H33)
  b.constraint('Measurements must be kept for the retention period of the medical record', H34)
  b.constraint('Every authorised patient must have at least one active care-team member with access', H35)
  b.constraint('Accounts must end when the clinician leaves the care team or the patient account is closed', H41)
  b.constraint('A clinician may see only the patients they treat', H42)
  b.constraint('A clinician may see only the detail their role permits', H43)
  b.constraint('Data may be seen only while the patient is authorised for monitoring', H44)
  b.constraint('Readings must not be displayed on a locked phone or to someone else', H45)
  b.constraint('Data may go only to third parties the patient agreed to', H46)
  b.constraint('Sessions must not continue on a compromised phone', H47)
  b.constraint('Every authorised patient must be able to get a working set-up without help, or get help', H51)
  b.constraint('The watch\'s battery must outlast the patient\'s charging routine', H52)
  b.constraint('The patients needing attention must stay within what the care team can review', H6)
  b.constraint('An app must hold only measurements of the patient whose account is logged in', H48)

  /* ---- domain model */
  const patient = b.entity('Patient', { many: true, description: 'A person followed up remotely by the hospital.' })
  const clinician = b.entity('Clinician', { many: true, description: 'A doctor or nurse with a dashboard account.' })
  const watch = b.entity('Watch', { many: true, description: 'The wearable handed out by the hospital (Garmin). It measures whoever wears it; it cannot tell whose wrist it is on.' })
  const phone = b.entity('Phone', { many: true, description: 'A phone running the monitoring app: often the patient\'s own, sometimes shared, old or rooted (assumption 2.3).' })
  const measurement = b.entity('Measurement', { many: true, lifecycle: 'created', description: 'One heart-rate sample, followed from the watch over the phone to the platform.' })
  const bounds = b.entity('Bounds', { many: true, description: 'The lower and upper bound a doctor sets for a patient in the portal. A measurement outside them (below or above, the difference does not matter here) flags the patient for follow-up.' })
  const party = b.entity('Third party', { many: true, description: 'An organisation outside the care relationship that can receive data: the watch vendor\'s cloud, a phone backup service, an analytics or crash-reporting provider, a push-notification service.' })
  b.update((p) => defineType(p, 'range', 'Heart rate', { min: 0, max: 250, unit: 'bpm' }))
  b.update((p) => defineType(p, 'range', 'Seconds', { min: 0, max: 604800, unit: 's' }))
  b.update((p) => defineType(p, 'range', 'Hours', { min: 0, max: 2000, unit: 'hours' }))
  b.update((p) => defineType(p, 'enum', 'Watch state', { states: ['worn and working', 'not worn', 'battery empty', 'faulty'] }))
  b.update((p) => defineType(p, 'enum', 'Quality', { states: ['good', 'poor'] }))
  b.update((p) => defineType(p, 'enum', 'Activity', { states: ['rest', 'exercise'] }))
  b.update((p) => defineType(p, 'enum', 'Whereabouts', { states: ['on watch', 'on phone', 'on platform', 'lost', 'deleted'] }))
  b.update((p) => defineType(p, 'enum', 'Integrity', { states: ['intact', 'compromised'] }))
  const VIEWS = ['summary', 'raw values', 'contact details', 'export']
  b.update((p) => defineType(p, 'enum', 'View', { states: VIEWS }))
  // one reading, held three times: as measured, as the app holds it, as the platform records it
  b.update((p) => defineType(p, 'struct', 'Reading', { fields: [
    { name: 'value', ...typeSpec({ type: 'range', unit: 'bpm', min: 0, max: 250, rangeType: 'Heart rate' }) },
    { name: 'time', ...typeSpec({ type: 'symbolic', symbolicType: 'Timestamp' }) },
    { name: 'quality', ...typeSpec({ states: ['good', 'poor'], enumType: 'Quality' }) }] }))
  const bpm = { type: 'range' as const, unit: 'bpm', min: 0, max: 250, rangeType: 'Heart rate' }
  const sec = { type: 'range' as const, unit: 's', min: 0, max: 604800, rangeType: 'Seconds' }
  const hours = { type: 'range' as const, unit: 'hours', min: 0, max: 2000, rangeType: 'Hours' }
  const stamp = { type: 'symbolic' as const, symbolicType: 'Timestamp' }
  const rel = (title: string, from: Id<'entity'>, to: Id<'entity'>, fc: string, tc: string, reading: string, description = '') =>
    b.predicate(b.relationship(title, from, to, fc, tc, { reading, description })) as Id<'variable'>
  // who and what, in the world
  const vWorn = rel('is worn by', watch, patient, '*', '0..1', '{1} is worn by {2}', 'Who wears the watch now. Someone who is not a patient (a relative) or nobody: no patient.')
  const vTreats = rel('treats', clinician, patient, '*', '*', '{1} treats {2}', 'The care relationship: the clinician is part of this patient\'s care.')
  const vAgreed = rel('has agreed to', patient, party, '*', '*', '{1} has agreed to share data with {2}')
  const vTakenBy = rel('was taken by', measurement, watch, '*', '0..1', '{1} was taken by {2}')
  const vFrom = rel('was taken from', measurement, patient, '*', '0..1', '{1} was taken from {2}', 'Whose body was measured (no patient: someone else wore the watch).')
  // what the solution holds
  const vBonded = rel('is bonded to', watch, phone, '*', '0..1', '{1} is bonded to {2}', 'The Bluetooth pairing between the watch and the phone.')
  const vLogged = rel('is logged in as', phone, patient, '*', '0..1', '{1} is logged in as {2}', 'The app on the phone has a session of the patient\'s account; uploads go under that account.')
  const vHeld = rel('is held by', measurement, phone, '*', '0..1', '{1} is held by {2}', 'The phone that fetched the measurement from the watch.')
  const vRecFor = rel('is recorded for', measurement, patient, '*', '0..1', '{1} is recorded for {2}', 'The patient the platform shows the measurement under.')
  const vApplies = rel('applies to', bounds, patient, '*', '0..1', '{1} apply to {2}')
  const vAccess = rel('has access to', clinician, patient, '*', '*', '{1} has access to {2}', 'Access granted on the platform (by the care coordinator).')
  const vSeen = rel('has seen data of', clinician, patient, '*', '*', '{1} has seen the data of {2}')
  const vHolds = rel('holds data of', party, patient, '*', '*', '{1} holds data of {2}')
  /** Relationships that are records: once made, they stay (checked by `rel-lifetime`). */
  const stays = (...vs: Id<'variable'>[]) => b.update((p) => vs.reduce((q, v) => updateItem(q, (q.items[v] as { parent: Id }).parent as Id<'relationship'>, { lifetime: 'stays-once-made' }), p))
  stays(vTakenBy, vFrom, vApplies, vSeen)

  const pAuth = b.boolean(patient, 'Monitoring authorised', { definition: 'The patient has consented and the care plan that includes remote follow-up is running.' })
  const pEnrolled = b.boolean(patient, 'Enrolled', { definition: 'The patient is enrolled on the platform: measurements are accepted and shown.' })
  const pAcct = b.boolean(patient, 'App account active', { definition: 'The patient\'s account at the identity provider (OAuth) exists and is not closed.' })
  const pFlag = b.boolean(patient, 'Flagged for follow-up', { definition: 'The dashboard marks the patient as having a measurement outside their bounds, for the care team to follow up (not an alarm).' })
  const pNotice = b.boolean(patient, 'Data notice shown', { definition: 'The dashboard tells the care team that the patient\'s data is incomplete, sparse, of poor quality, judged against other conditions, or not current.' })
  const pReq = b.variable(patient, 'Required interval', { ...sec, definition: 'The longest time between two measurements that the care plan allows.' })
  const pMaxDelay = b.variable(patient, 'Maximum delay', { ...sec, definition: 'The longest time from taking a measurement to having it on the platform that the care plan allows.' })
  const pCharge = b.variable(patient, 'Charging routine', { ...hours, definition: 'How often the patient actually charges the watch.' })
  const cMember = b.boolean(clinician, 'Member of the care team', { definition: 'The person still works in the care team.' })
  const cActive = b.boolean(clinician, 'Account active', { definition: 'The dashboard account can be used.' })
  const cPermitted = b.variable(clinician, 'Permitted views', { type: 'set', definition: 'What the clinician\'s role permits them to see or do with a patient\'s data (summary, raw values, contact details, export).' })
  const cDetail = b.variable(clinician, 'Views offered', { type: 'set', definition: 'What the dashboard actually shows or offers the clinician.' })
  for (const v of [cPermitted, cDetail]) b.set(v, { enumType: 'View' })
  const cCap = b.variable(clinician, 'Review capacity', { type: 'range', min: 0, max: 500, definition: 'The number of patients needing attention the clinician can review in one round.' })
  const wState = b.variable(watch, 'State', { states: ['worn and working', 'not worn', 'battery empty', 'faulty'], enumType: 'Watch state' })
  const wInterval = b.variable(watch, 'Sampling interval', { ...sec, definition: 'The time between two measurements the watch takes (it lowers the rate in battery-saving modes).' })
  const wBattery = b.variable(watch, 'Battery life', { ...hours, definition: 'How long the watch runs on one charge with the configured measuring.' })
  const wCap = b.variable(watch, 'Buffer capacity', { type: 'range', min: 0, max: 100000, definition: 'The number of measurements the watch keeps before it overwrites the oldest.' })
  const fOnline = b.boolean(phone, 'Online', { definition: 'The phone has a connection to the platform.' })
  const fLocked = b.boolean(phone, 'Locked', { definition: 'The phone is locked.' })
  const fOther = b.boolean(phone, 'In someone else\'s hands', { definition: 'Someone other than the person whose account is logged in uses the phone.' })
  const fShows = b.boolean(phone, 'Shows latest value', { definition: 'The app displays the latest value (on screen, in a widget or a notification).' })
  const fNow = b.variable(phone, 'Current time', { ...stamp, definition: 'The time on the phone\'s clock; the app reads it to tell how old a measurement is.' })
  const fIntegrity = b.variable(phone, 'Integrity', { states: ['intact', 'compromised'], enumType: 'Integrity', definition: 'Whether the phone and the app on it can be trusted: compromised when rooted, infected or running a repackaged app.' })
  const reading = (name: string, definition: string[]) => {
    b.update((p) => applyStructType(p, 'Reading', name, measurement))
    return (['value', 'time', 'quality'] as const).map((path, i) => {
      const id = b.find('variable', (v) => v.parent === measurement && v.title === `${name}.${path}`) as Id<'variable'>
      b.set(id, { definition: definition[i] })
      return id
    })
  }
  const [mValue, mTaken, mQuality] = reading('measured', ['The heart rate measured.', 'When the measurement was taken (watch clock).', 'The actual quality: poor with a loose strap, movement or signal loss.'])
  const mActivity = b.variable(measurement, 'Activity', { states: ['rest', 'exercise'], enumType: 'Activity', definition: 'What the patient was doing.' })
  const mWhere = b.variable(measurement, 'Whereabouts', { states: ['on watch', 'on phone', 'on platform', 'lost', 'deleted'], enumType: 'Whereabouts', definition: 'Where the measurement is: lost = discarded before it reached the platform; deleted = removed from the platform.' })
  const mArrived = b.variable(measurement, 'Arrived at', { ...stamp, definition: 'When the platform received it; the delay is the time from measured.time to this.' })
  const [mPhoneValue, mPhoneTime, mPhoneQuality] = reading('on phone', ['The app\'s copy of the value.', 'The time the app attaches to it.', 'The quality indication the app holds.'])
  const [mRecValue, mRecTime, mRecQuality] = reading('on platform', ['The value the platform records.', 'The time the platform records.', 'The quality the platform records.'])
  const tSet = b.variable(bounds, 'Upper bound set', { ...bpm, definition: 'What the doctor entered.' })
  const tSetLo = b.variable(bounds, 'Lower bound set', { ...bpm, definition: 'What the doctor entered.' })
  const tApplied = b.variable(bounds, 'Upper bound applied', { ...bpm, definition: 'What the platform uses to flag.' })
  const tAppliedLo = b.variable(bounds, 'Lower bound applied', { ...bpm, definition: 'What the platform uses to flag.' })
  const tFor = b.variable(bounds, 'Meant for', { states: ['rest', 'exercise'], enumType: 'Activity', definition: 'The activity the doctor set the bounds for.' })
  for (const v of [mArrived, fNow]) b.set(v, { symbolicType: 'Timestamp' })

  /* ---- named conditions: the domain notions behind the top-level hazards */
  const R = (v: Id<'variable'>, ...at: string[]) => is(v, 'true', ...at)
  const N = (v: Id<'variable'>, ...at: string[]) => is(v, 'false', ...at)
  const V = variable
  /** The dashboard offers clinician c something c's role does not permit. */
  const beyond = (c: string) => or(...VIEWS.map((x) => and(contains(V(cDetail, c), val(x)), not(contains(V(cPermitted, c), val(x))))))
  const delay = (m: string) => sub(V(mArrived, m), V(mTaken, m))
  const age = (m: string, f: string) => sub(V(fNow, f), V(mTaken, m))
  const where = (m: string, w: string) => is(mWhere, w, m)
  const pending = (t: string) => or(ne(V(tApplied, t), V(tSet, t)), ne(V(tAppliedLo, t), V(tSetLo, t)))
  const def = (title: string, description: string, params: [string, Id<'entity'>][], body: Expr) => {
    const id = b.definition(title, { description, params: params.map(([name, entity]) => ({ name, entity })), body })
    return (...args: string[]): Expr => ({ k: 'call', def: id, args })
  }
  const outside = def('is outside the bounds of', 'Measurement m is below the lower or above the upper bound the doctor set for patient p.', [['m', measurement], ['p', patient]],
    some('t', bounds, and(R(vApplies, 't', 'p'), or(gt(V(mValue, 'm'), V(tSet, 't')), lt(V(mValue, 'm'), V(tSetLo, 't'))))))
  const hasCause = def('has a measurement outside its bounds', 'A measurement taken from patient p is outside p\'s bounds.', [['p', patient]],
    some('m', measurement, and(R(vFrom, 'm', 'p'), outside('m', 'p'))))
  const faithful = def('is conveyed faithfully', 'What the solution shows about patient p corresponds to p: measurements are shown for the patient they were taken from, with their time and value; the bounds applied are the ones set; the flag fits the measurements; and an enrolled patient has bounds.', [['p', patient]], and(
    every('m', measurement, and(
      implies(R(vRecFor, 'm', 'p'), R(vFrom, 'm', 'p')),
      implies(and(R(vFrom, 'm', 'p'), where('m', 'on platform')), and(R(vRecFor, 'm', 'p'), eq(V(mRecTime, 'm'), V(mTaken, 'm')), eq(V(mRecValue, 'm'), V(mValue, 'm')))))),
    every('t', bounds, implies(R(vApplies, 't', 'p'), not(pending('t')))),
    iff(R(pFlag, 'p'), hasCause('p')),
    implies(R(pEnrolled, 'p'), some('t', bounds, R(vApplies, 't', 'p')))))
  const trustworthy = def('has data that can be taken at face value', 'Either the dashboard shows a data notice for patient p, or nothing is wrong with p\'s data: nothing lost, sampled often enough, no poor measurement recorded as good, bounds meant for the activity, nothing waiting on an offline phone.', [['p', patient]], or(R(pNotice, 'p'), and(
    none('m', measurement, and(R(vFrom, 'm', 'p'), where('m', 'lost'))),
    none('w', watch, and(R(vWorn, 'w', 'p'), gt(V(wInterval, 'w'), V(pReq, 'p')))),
    none('m', measurement, and(R(vFrom, 'm', 'p'), where('m', 'on platform'), is(mQuality, 'poor', 'm'), is(mRecQuality, 'good', 'm'))),
    none('m', measurement, some('t', bounds, and(R(vFrom, 'm', 'p'), R(vApplies, 't', 'p'), ne(V(mActivity, 'm'), V(tFor, 't'))))),
    none('m', measurement, some('f', phone, and(R(vFrom, 'm', 'p'), where('m', 'on phone'), R(vHeld, 'm', 'f'), N(fOnline, 'f')))))))
  const available = def('has its data available to the care team', 'No measurement of patient p is lost or deleted, those on the platform arrived within the maximum delay, and an authorised p has an active care-team member with access.', [['p', patient]], and(
    none('m', measurement, and(R(vFrom, 'm', 'p'), or(where('m', 'lost'), where('m', 'deleted')))),
    every('m', measurement, implies(and(R(vFrom, 'm', 'p'), where('m', 'on platform')), le(delay('m'), V(pMaxDelay, 'p')))),
    implies(R(pAuth, 'p'), some('c', clinician, and(R(vAccess, 'c', 'p'), R(cActive, 'c'), R(cMember, 'c'))))))
  const mayAccess = def('may see the data of', 'Clinician c is in the care team, treats patient p, p is authorised, and c is shown no more detail than the role permits.', [['c', clinician], ['p', patient]],
    and(R(cMember, 'c'), R(vTreats, 'c', 'p'), R(pAuth, 'p'), not(beyond('c'))))
  const protectedData = def('has its data kept to those who may see it', 'Only clinicians who may see patient p\'s data have seen it; p\'s readings are displayed only on an unlocked phone in p\'s hands with an active account; p\'s sessions are on intact phones; no app logged in to another patient holds p\'s measurements; and only third parties p agreed to hold p\'s data.', [['p', patient]], and(
    every('c', clinician, implies(R(vSeen, 'c', 'p'), mayAccess('c', 'p'))),
    every('f', phone, implies(R(vLogged, 'f', 'p'), and(
      implies(R(fShows, 'f'), and(N(fLocked, 'f'), N(fOther, 'f'), R(pAcct, 'p'))),
      is(fIntegrity, 'intact', 'f')))),
    every('m', measurement, every('f', phone, implies(and(R(vFrom, 'm', 'p'), R(vHeld, 'm', 'f')), none('q', patient, and(ne(nameRef('q'), nameRef('p')), R(vLogged, 'f', 'q')))))),
    every('x', party, implies(R(vHolds, 'x', 'p'), R(vAgreed, 'p', 'x')))))
  const attention = (c: string) => count('q', patient, and(R(vAccess, c, 'q'), or(R(pFlag, 'q'), R(pNotice, 'q'))))
  const beingMeasured = def('is being measured', 'An authorised patient p has a working set-up, and the watch p wears outlasts p\'s charging routine.', [['p', patient]], and(
    implies(R(pAuth, 'p'), some('w', watch, some('f', phone, and(R(vBonded, 'w', 'f'), R(vLogged, 'f', 'p'))))),
    every('w', watch, implies(R(vWorn, 'w', 'p'), ge(V(wBattery, 'w'), V(pCharge, 'p'))))))

  const hc: [Id<'hazard'>, Expr][] = [
    [H1, some('p', patient, not(faithful('p')))],
    [H11, some('m', measurement, some('p', patient, or(and(R(vRecFor, 'm', 'p'), N(vFrom, 'm', 'p')), and(R(vFrom, 'm', 'p'), where('m', 'on platform'), N(vRecFor, 'm', 'p')))))],
    [H12, some('m', measurement, some('p', patient, and(R(vFrom, 'm', 'p'), where('m', 'on platform'), ne(V(mRecTime, 'm'), V(mTaken, 'm')))))],
    [H13, some('m', measurement, some('p', patient, and(R(vFrom, 'm', 'p'), where('m', 'on platform'), ne(V(mRecValue, 'm'), V(mValue, 'm')))))],
    [H14, some('t', bounds, some('p', patient, and(R(vApplies, 't', 'p'), pending('t'))))],
    [H15, some('p', patient, not(iff(R(pFlag, 'p'), hasCause('p'))))],
    [H16, some('p', patient, and(R(pEnrolled, 'p'), none('t', bounds, R(vApplies, 't', 'p'))))],
    [H2, some('p', patient, not(trustworthy('p')))],
    [H21, some('p', patient, some('m', measurement, and(R(vFrom, 'm', 'p'), where('m', 'lost'), N(pNotice, 'p'))))],
    [H22, some('w', watch, some('p', patient, and(R(vWorn, 'w', 'p'), gt(V(wInterval, 'w'), V(pReq, 'p')), N(pNotice, 'p'))))],
    [H23, some('m', measurement, some('p', patient, and(R(vFrom, 'm', 'p'), where('m', 'on platform'), is(mQuality, 'poor', 'm'), is(mRecQuality, 'good', 'm'), N(pNotice, 'p'))))],
    [H24, some('m', measurement, some('p', patient, some('t', bounds, and(R(vFrom, 'm', 'p'), R(vApplies, 't', 'p'), ne(V(mActivity, 'm'), V(tFor, 't')), N(pNotice, 'p')))))],
    [H25, some('m', measurement, some('p', patient, some('f', phone, and(R(vFrom, 'm', 'p'), where('m', 'on phone'), R(vHeld, 'm', 'f'), N(fOnline, 'f'), N(pNotice, 'p')))))],
    [H3, some('p', patient, not(available('p')))],
    [H31, some('m', measurement, some('p', patient, and(R(vFrom, 'm', 'p'), where('m', 'lost'))))],
    [H33, some('m', measurement, some('p', patient, and(R(vFrom, 'm', 'p'), where('m', 'on platform'), gt(delay('m'), V(pMaxDelay, 'p')))))],
    [H34, some('m', measurement, some('p', patient, and(R(vFrom, 'm', 'p'), where('m', 'deleted'))))],
    [H35, some('p', patient, and(R(pAuth, 'p'), none('c', clinician, and(R(vAccess, 'c', 'p'), R(cActive, 'c'), R(cMember, 'c')))))],
    [H4, some('p', patient, not(protectedData('p')))],
    [H41, some('p', patient, or(some('c', clinician, and(R(vSeen, 'c', 'p'), N(cMember, 'c'))), some('f', phone, and(R(vLogged, 'f', 'p'), R(fShows, 'f'), N(pAcct, 'p')))))],
    [H42, some('c', clinician, some('p', patient, and(R(vSeen, 'c', 'p'), N(vTreats, 'c', 'p'))))],
    [H43, some('c', clinician, some('p', patient, and(R(vSeen, 'c', 'p'), beyond('c'))))],
    [H44, some('c', clinician, some('p', patient, and(R(vSeen, 'c', 'p'), N(pAuth, 'p'))))],
    [H45, some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), R(fShows, 'f'), or(R(fLocked, 'f'), R(fOther, 'f')))))],
    [H46, some('x', party, some('p', patient, and(R(vHolds, 'x', 'p'), N(vAgreed, 'p', 'x'))))],
    [H48, some('m', measurement, some('f', phone, some('p', patient, some('q', patient, and(ne(nameRef('p'), nameRef('q')), R(vFrom, 'm', 'p'), R(vHeld, 'm', 'f'), R(vLogged, 'f', 'q'))))))],
    [H47, some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), is(fIntegrity, 'compromised', 'f'))))],
    [H5, some('p', patient, not(beingMeasured('p')))],
    [H51, some('p', patient, and(R(pAuth, 'p'), none('w', watch, some('f', phone, and(R(vBonded, 'w', 'f'), R(vLogged, 'f', 'p'))))))],
    [H52, some('w', watch, some('p', patient, and(R(vWorn, 'w', 'p'), lt(V(wBattery, 'w'), V(pCharge, 'p')))))],
    [H6, some('c', clinician, gt(attention('c'), V(cCap, 'c')))],
  ]
  for (const [h, when] of hc) b.set(h, { when })

  /* ---- control structure */
  const coord = b.node('Care coordinator', 'controller', { description: 'Hospital staff who enrol patients, hand out watches, give and withdraw clinicians\' access and end monitoring.' })
  const doctor = b.node('Clinician', 'controller', { entities: [clinician], description: 'Doctor or nurse of the care team. Sets bounds in the portal and reviews flagged patients and notices on the dashboard.' })
  const ecare = b.node('e-Care platform (portal and dashboard)', 'controller', { entities: [bounds, measurement], description: 'Operated by a third party (Comarch). Stores measurements, applies bounds, flags patients, shows data and notices, manages app sessions. Its internals are out of scope (assumption 2.8); its use and behaviour at the interfaces are in scope.' })
  const app = b.node('Monitoring app', 'controller', { entities: [phone], description: 'Runs on the patient\'s phone; the patient logs in with their own account (OAuth). Fetches measurements from the watch over Bluetooth and uploads them under the logged-in account; shows the patient their latest value and reminders.' })
  const pat = b.node('Patient', 'controller', { entities: [patient], description: 'Logs in, pairs the watch with the phone, wears and charges the watch.' })
  const pw = b.node('Patient and watch', 'process', { entities: [patient, watch, measurement], description: 'The patient\'s body and the watch on the wrist (Garmin firmware and Bluetooth are the vendor\'s, assumption 2.4).' })
  const ehr = b.node('Hospital EHR and identity provider', 'external', { description: 'Patient identity, consent, care team and clinician accounts; out of scope (assumption 2.9).' })
  const providers = b.node('Service providers', 'external', { entities: [party], description: 'Watch vendor cloud, push-notification services, analytics and crash reporting, phone backups.' })

  const caEnrol = b.ca('Enrol patient', coord, ecare, { actuator: 'Admin portal', duration: 'instantaneous', description: 'Creates the patient on the platform, activates the app account and hands out the watch.' })
  const caGrant = b.ca('Give clinician access', coord, ecare, { actuator: 'Admin portal', duration: 'instantaneous' })
  const caRevoke = b.ca('Withdraw clinician access', coord, ecare, { actuator: 'Admin portal', duration: 'instantaneous' })
  const caDeact = b.ca('Deactivate clinician account', coord, ecare, { actuator: 'Admin portal', duration: 'instantaneous' })
  const caEnd = b.ca('End monitoring', coord, ecare, { actuator: 'Admin portal', duration: 'instantaneous' })
  const caThr = b.ca('Set bounds', doctor, ecare, { actuator: 'Portal', duration: 'instantaneous', description: 'Lower and upper bound per patient, for an activity.' })
  const caShow = b.ca('Show patient data', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Measurements, trend, flag and notices of a patient, in the views the dashboard offers the clinician (summary, raw values, contact details, export).' })
  const caFlag = b.ca('Flag patient for follow-up', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous' })
  const caNotice = b.ca('Show data notice', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Data incomplete, sparse, of poor quality, judged against other conditions, or not current.' })
  const caEndSession = b.ca('End app session', ecare, app, { actuator: 'Token revocation', duration: 'instantaneous' })
  const caFetch = b.ca('Fetch measurements from watch', app, pw, { actuator: 'Bluetooth', duration: 'instantaneous' })
  const caUpload = b.ca('Upload measurements', app, ecare, { actuator: 'Internet (TLS)', duration: 'instantaneous', description: 'Value, time, quality and activity, under the logged-in account.' })
  const caLatest = b.ca('Show latest value to patient', app, pat, { actuator: 'Screen, widget, notification', duration: 'instantaneous', description: 'The patient sees only the latest value, never the bounds.' })
  const caRemind = b.ca('Remind patient', app, pat, { actuator: 'Notification', duration: 'instantaneous', description: 'To wear or charge the watch, or to open the app so it can sync.' })
  const caShare = b.ca('Share data with service providers', app, providers, { actuator: 'SDKs, OS services', duration: 'instantaneous' })
  const caLogin = b.ca('Log in to the app', pat, app, { actuator: 'OAuth login', duration: 'instantaneous' })
  const caBond = b.ca('Pair watch with phone', pat, app, { actuator: 'Bluetooth pairing', duration: 'instantaneous' })
  const caWear = b.ca('Wear and charge the watch', pat, pw, { actuator: 'Wrist, charger', duration: 'continuous' })

  const fbMeas = b.feedback('Measurements', pw, app, { sensor: 'Watch (Bluetooth)' })
  const fbReceipt = b.feedback('Upload receipt', ecare, app, { sensor: 'Platform API' })
  const fbSession = b.feedback('Session and account status', ecare, app, { sensor: 'OAuth token' })
  const fbStatus = b.feedback('Device and sync status', app, ecare, { sensor: 'Platform API' })
  const fbBounds = b.feedback('Bounds in force', ecare, doctor, { sensor: 'Portal' })
  const fbAdmin = b.feedback('Enrolment and access overview', ecare, coord, { sensor: 'Admin portal' })
  const fbPatient = b.feedback('What the patient tells', pat, doctor, { sensor: 'Consultation, phone call' })
  const infoEhr = b.information('Identity, consent and care team', ehr, coord, { description: 'Consent, care plan and care team as recorded in the hospital (the EHR ↔ e-Care interface where it exists).' })

  b.signal(fbMeas, mValue); b.signal(fbMeas, mTaken); b.signal(fbMeas, mQuality); b.signal(fbMeas, mActivity); b.signal(fbMeas, wState); b.signal(fbMeas, vTakenBy)
  b.signal(fbMeas, vFrom, { description: 'The watch cannot sense whose body it measures: this signal is an assumption, wrong whenever someone else wears it.' })
  b.signal(fbReceipt, mWhere)
  b.signal(fbSession, pAcct); b.signal(fbSession, pEnrolled)
  b.signal(fbStatus, wState); b.signal(fbStatus, wInterval); b.signal(fbStatus, fOnline)
  b.signal(fbBounds, tApplied); b.signal(fbBounds, tAppliedLo)
  b.signal(fbAdmin, vAccess); b.signal(fbAdmin, cActive)
  b.signal(fbPatient, mActivity); b.signal(fbPatient, pCharge)
  b.signal(infoEhr, pAuth); b.signal(infoEhr, vTreats); b.signal(infoEhr, cMember)

  /* ---- operations */
  const P = 'patient', C = 'clinician', W = 'watch', F = 'phone', M = 'measurement', T = 'bounds', X = 'party'
  const op = (title: string, params: { name: string; entity: Id<'entity'> | ''; data?: ReturnType<typeof typeSpec> }[], pre: Expr | null, post: Expr[], spontaneous = false) =>
    b.operation(title, { params: params as never, pre, post, spontaneous })
  const pP = { name: P, entity: patient }, cP = { name: C, entity: clinician }, wP = { name: W, entity: watch }, fP = { name: F, entity: phone }, mP = { name: M, entity: measurement }, mNewP = { ...mP, new: true }, tP = { name: T, entity: bounds }, xP = { name: X, entity: party }
  const valP = (name: string, spec: Parameters<typeof typeSpec>[0]) => ({ name, entity: '' as const, data: typeSpec({ ...spec, states: spec?.states ?? [] }) })
  const hrP = (name: string) => valP(name, bpm)
  const timeP = valP('time', { ...stamp, ordered: true, time: true })
  const T_ = (v: Id<'variable'>, ...at: string[]) => eq(primed(v, ...at), val('true'))
  const F_ = (v: Id<'variable'>, ...at: string[]) => eq(primed(v, ...at), val('false'))
  const set = (v: Id<'variable'>, at: string, e: Expr) => eq(primed(v, at), e)
  const opEnrol = op('Enrol', [pP], N(pEnrolled, P), [T_(pEnrolled, P), T_(pAcct, P)])
  const opGrant = op('Grant access', [cP, pP], null, [T_(vAccess, C, P)])
  const opRevoke = op('Revoke access', [cP, pP], null, [F_(vAccess, C, P)])
  const opDeact = op('Deactivate account', [cP], null, [F_(cActive, C)])
  const opEnd = op('End monitoring', [pP], R(pEnrolled, P), [F_(pEnrolled, P)])
  const opBounds = op('Set bounds', [tP, pP, hrP('upper'), hrP('lower'), valP('activity', { type: 'enum', states: ['rest', 'exercise'], enumType: 'Activity' })], none('x', patient, R(vApplies, T, 'x')), [
    T_(vApplies, T, P), set(tSet, T, param('upper')), set(tSetLo, T, param('lower')), set(tApplied, T, param('upper')), set(tAppliedLo, T, param('lower')), set(tFor, T, param('activity'))])
  const opShow = op('Show data', [cP, pP], R(cActive, C), [T_(vSeen, C, P)])
  const opFlag = op('Flag', [pP], null, [T_(pFlag, P)])
  const opNotice = op('Show notice', [pP], null, [T_(pNotice, P)])
  const opEndSession = op('End session', [fP, pP], R(vLogged, F, P), [F_(vLogged, F, P), F_(fShows, F)])
  const opFetch = op('Fetch', [mP, wP, fP], and(R(vTakenBy, M, W), R(vBonded, W, F), where(M, 'on watch'), none('g', phone, R(vHeld, M, 'g'))), [
    set(mWhere, M, val('on phone')), T_(vHeld, M, F), set(mPhoneValue, M, V(mValue, M)), set(mPhoneTime, M, V(mTaken, M)), set(mPhoneQuality, M, V(mQuality, M))])
  const opUpload = op('Record', [mP, fP, pP], and(where(M, 'on phone'), R(vHeld, M, F), R(vLogged, F, P), R(fOnline, F), R(pEnrolled, P), none('x', patient, R(vRecFor, M, 'x'))), [
    T_(vRecFor, M, P), set(mRecValue, M, V(mPhoneValue, M)), set(mRecTime, M, V(mPhoneTime, M)), set(mRecQuality, M, V(mPhoneQuality, M)), set(mArrived, M, V(fNow, F)), set(mWhere, M, val('on platform'))])
  const opLatest = op('Display latest value', [fP, pP], R(vLogged, F, P), [T_(fShows, F)])
  const opShare = op('Share', [xP, pP], null, [T_(vHolds, X, P)])
  const opLogin = op('Log in', [fP, pP], and(R(pAcct, P), N(fLocked, F), none('x', patient, R(vLogged, F, 'x'))), [T_(vLogged, F, P)])
  const opBond = op('Bond', [wP, fP], none('g', phone, R(vBonded, W, 'g')), [T_(vBonded, W, F)])
  const opWear = op('Put on and charge', [wP, pP], and(isNot(wState, 'faulty', W), none('x', patient, R(vWorn, W, 'x'))), [T_(vWorn, W, P), set(wState, W, val('worn and working'))])
  for (const [ca, o] of [[caEnrol, opEnrol], [caGrant, opGrant], [caRevoke, opRevoke], [caDeact, opDeact], [caEnd, opEnd], [caThr, opBounds], [caShow, opShow], [caFlag, opFlag], [caNotice, opNotice],
    [caEndSession, opEndSession], [caFetch, opFetch], [caUpload, opUpload], [caLatest, opLatest], [caShare, opShare], [caLogin, opLogin], [caBond, opBond], [caWear, opWear]] as const) b.set(ca, { operation: o })
  // what happens without a command
  const measureP = [hrP('value'), timeP, valP('quality', { type: 'enum', states: ['good', 'poor'], enumType: 'Quality' }), valP('activity', { type: 'enum', states: ['rest', 'exercise'], enumType: 'Activity' })]
  const measured = [set(mValue, M, param('value')), set(mTaken, M, param('time')), set(mQuality, M, param('quality')), set(mActivity, M, param('activity')), set(mWhere, M, val('on watch')), T_(vTakenBy, M, W)]
  op('Patient consents (care plan starts)', [pP], N(pAuth, P), [T_(pAuth, P)], true)
  op('Patient withdraws consent or care plan ends', [pP], R(pAuth, P), [F_(pAuth, P)], true)
  op('Clinician leaves the care team', [cP], R(cMember, C), [F_(cMember, C)], true)
  op('Care relationship starts', [cP, pP], N(vTreats, C, P), [T_(vTreats, C, P)], true)
  op('Care relationship ends', [cP, pP], R(vTreats, C, P), [F_(vTreats, C, P)], true)
  op('Patient account is closed', [pP], R(pAcct, P), [F_(pAcct, P)], true)
  op('Watch measures its wearer', [mNewP, wP, pP, ...measureP], and(R(vWorn, W, P), is(wState, 'worn and working', W)), [...measured, T_(vFrom, M, P)], true)
  op('Watch measures someone who is not a patient', [mNewP, wP, ...measureP], and(none('x', patient, R(vWorn, W, 'x')), is(wState, 'worn and working', W)), measured, true)
  op('Watch is taken off', [wP, pP], R(vWorn, W, P), [F_(vWorn, W, P), set(wState, W, val('not worn'))], true)
  op('Someone who is not a patient puts on the watch', [wP], is(wState, 'not worn', W), [set(wState, W, val('worn and working'))], true)
  op('Battery runs out', [wP], is(wState, 'worn and working', W), [set(wState, W, val('battery empty'))], true)
  op('Watch overwrites an unfetched measurement', [mP, wP], and(R(vTakenBy, M, W), where(M, 'on watch')), [set(mWhere, M, val('lost'))], true)
  op('App discards an unsent measurement', [mP, fP], and(where(M, 'on phone'), R(vHeld, M, F)), [set(mWhere, M, val('lost')), F_(vHeld, M, F)], true)
  op('App erases its copy of an uploaded measurement', [mP, fP], and(where(M, 'on platform'), R(vHeld, M, F)), [F_(vHeld, M, F)], true)
  op('Time passes', [fP, timeP], gt(param('time'), V(fNow, F)), [set(fNow, F, param('time'))], true)
  op('Role is reduced', [cP, valP('view', { states: VIEWS, enumType: 'View' })], contains(V(cPermitted, C), param('view')), [set(cPermitted, C, excluding(V(cPermitted, C), param('view')))], true)
  op('App copy is changed', [mP, hrP('changed'), timeP], where(M, 'on phone'), [set(mPhoneValue, M, param('changed')), set(mPhoneTime, M, param('time'))], true)
  op('Quality indication is lost', [mP], where(M, 'on phone'), [set(mPhoneQuality, M, val('good'))], true)
  op('Platform deletes a measurement', [mP, pP], and(where(M, 'on platform'), R(vRecFor, M, P)), [set(mWhere, M, val('deleted')), F_(vRecFor, M, P)], true)
  op('Platform applies other bounds than entered', [tP, hrP('upper'), hrP('lower')], some('x', patient, R(vApplies, T, 'x')), [set(tApplied, T, param('upper')), set(tAppliedLo, T, param('lower'))], true)
  op('Pairing is removed (watch reset or unpaired on the phone)', [wP, fP], R(vBonded, W, F), [F_(vBonded, W, F)], true)
  op('Phone loses connection', [fP], R(fOnline, F), [F_(fOnline, F)], true)
  op('Phone regains connection', [fP], N(fOnline, F), [T_(fOnline, F)], true)
  op('Phone is locked', [fP], N(fLocked, F), [T_(fLocked, F)], true)
  op('Phone changes hands', [fP], N(fOther, F), [T_(fOther, F)], true)
  op('Phone is compromised', [fP], is(fIntegrity, 'intact', F), [set(fIntegrity, F, val('compromised'))], true)
  op('Someone else logs in with the patient\'s credentials', [fP, pP], and(R(pAcct, P), none('x', patient, R(vLogged, F, 'x'))), [T_(vLogged, F, P), T_(fOther, F)], true)
  op('Clinician sees data outside the dashboard\'s checks', [cP, pP], null, [T_(vSeen, C, P)], true)
  op('Patient agrees to share data with a third party', [pP, xP], N(vAgreed, P, X), [T_(vAgreed, P, X)], true)
  op('Patient withdraws the agreement', [pP, xP], R(vAgreed, P, X), [F_(vAgreed, P, X)], true)
  op('Third party erases the patient\'s data', [xP, pP], R(vHolds, X, P), [F_(vHolds, X, P)], true)
  op('Watch vendor syncs the wearer\'s data to its cloud', [xP, wP, pP], R(vWorn, W, P), [T_(vHolds, X, P)], true)

  /* ---- UCAs: `override` is the statement as people read it; `when` is its context, formal */
  type Guide = 'not-provided' | 'provided' | 'too-early-late' | 'stopped-too-soon'
  const u = (ca: Id<'ca'>, guide: Guide, statement: string, hazards: Id<'hazard'>[], when: Expr, constraint: string) => b.uca(ca, guide, { hazards, when, constraint, override: statement })
  const onlyOne = (p: string) => le(count('d', clinician, and(R(vAccess, 'd', p), R(cActive, 'd'), R(cMember, 'd'))), num(1))
  // care coordinator
  const uE1 = u(caEnrol, 'provided', 'The coordinator enrols a patient who has not consented (or whose care plan has no remote follow-up)', [H44], some('p', patient, and(N(pAuth, 'p'), N(pEnrolled, 'p'))), 'The coordinator must enrol only patients whose consent and care plan are recorded')
  const uE2 = u(caEnrol, 'not-provided', 'The coordinator does not enrol a patient who consented to remote follow-up', [H51], some('p', patient, and(R(pAuth, 'p'), N(pEnrolled, 'p'), some('t', bounds, R(vApplies, 't', 'p')))), 'Every patient who consented must be enrolled before they leave with the watch')
  const uE3 = u(caEnrol, 'provided', 'The coordinator enrols a patient before the doctor has set bounds', [H16], some('p', patient, and(N(pEnrolled, 'p'), none('t', bounds, R(vApplies, 't', 'p')))), 'Enrolment must require bounds, or show the patient as "no bounds set" until they are')
  const uA1 = u(caGrant, 'provided', 'The coordinator gives a clinician access to a patient the clinician does not treat', [H42], some('c', clinician, some('p', patient, N(vTreats, 'c', 'p'))), 'Access must follow the care relationship recorded in the hospital')
  const uA2 = u(caGrant, 'not-provided', 'The coordinator does not give a treating team member access to an authorised patient nobody can see', [H35], some('c', clinician, some('p', patient, and(R(pAuth, 'p'), R(vTreats, 'c', 'p'), R(cMember, 'c'), R(cActive, 'c'), le(add(attention('c'), num(1)), V(cCap, 'c')), none('d', clinician, and(R(vAccess, 'd', 'p'), R(cActive, 'd'), R(cMember, 'd')))))), 'Every authorised patient must have an active team member with access')
  const uA3 = u(caGrant, 'provided', 'The coordinator gives a clinician another patient needing attention while the clinician already has as many as they can review', [H6], some('c', clinician, some('p', patient, and(N(vAccess, 'c', 'p'), or(R(pFlag, 'p'), R(pNotice, 'p')), gt(add(attention('c'), num(1)), V(cCap, 'c'))))), 'Assignments must take the clinician\'s review load into account')
  const uR1 = u(caRevoke, 'not-provided', 'The coordinator does not withdraw the access of a clinician who no longer treats the patient', [H42], some('c', clinician, some('p', patient, and(R(vAccess, 'c', 'p'), N(vTreats, 'c', 'p')))), 'Access must be withdrawn when the care relationship ends')
  const uR2 = u(caRevoke, 'provided', 'The coordinator withdraws the access of the only treating clinician of an authorised patient', [H35], some('c', clinician, some('p', patient, and(R(vAccess, 'c', 'p'), R(vTreats, 'c', 'p'), R(cMember, 'c'), R(cActive, 'c'), R(pAuth, 'p'), onlyOne('p')))), 'Access may be withdrawn only when another team member has access')
  const uD1 = u(caDeact, 'not-provided', 'The coordinator does not deactivate the account of a clinician who left the care team', [H41], some('c', clinician, and(N(cMember, 'c'), R(cActive, 'c'))), 'Accounts must be deactivated when the person leaves the care team')
  const uD2 = u(caDeact, 'provided', 'The coordinator deactivates the account of a team member who is the only one with access to an authorised patient', [H35], some('c', clinician, some('p', patient, and(R(cMember, 'c'), R(cActive, 'c'), R(vAccess, 'c', 'p'), R(pAuth, 'p'), onlyOne('p')))), 'Before an account is deactivated, its patients must be handed over')
  const uN1 = u(caEnd, 'not-provided', 'The coordinator does not end the monitoring of a patient who withdrew consent or whose care plan ended', [H44], some('p', patient, and(N(pAuth, 'p'), R(pEnrolled, 'p'))), 'Monitoring must end on the platform when consent or the care plan ends')
  const uN2 = u(caEnd, 'provided', 'The coordinator ends the monitoring of a patient whose care plan is still running', [H31, H51], some('p', patient, and(R(pAuth, 'p'), R(pEnrolled, 'p'))), 'Monitoring may end only when the care plan or consent ends')
  // clinician
  const uB1 = u(caThr, 'not-provided', 'The treating clinician does not set bounds for a patient who is to be monitored', [H16], some('c', clinician, some('p', patient, and(R(vTreats, 'c', 'p'), R(pAuth, 'p'), none('t', bounds, R(vApplies, 't', 'p')), none('m', measurement, R(vFrom, 'm', 'p'))))), 'Every patient to be monitored must have bounds before measurements start')
  const uB2 = u(caThr, 'provided', 'A clinician sets bounds for a patient they do not treat (the wrong patient selected)', [H14, H15], some('c', clinician, some('p', patient, and(R(vAccess, 'c', 'p'), N(vTreats, 'c', 'p')))), 'The portal must make the patient unmistakable when bounds are set')
  const uB3 = u(caThr, 'provided', 'A clinician sets bounds and relies on them while the platform applies other bounds', [H14], some('t', bounds, some('p', patient, and(R(vApplies, 't', 'p'), pending('t')))), 'The bounds in force must be shown back after every change')
  const uB4 = u(caThr, 'provided', 'A clinician sets bounds meant for one activity for a patient whose measurements are also taken during another', [H24], some('p', patient, some('m', measurement, R(vFrom, 'm', 'p'))), 'Bounds must say which activity they are for, and measurements of other activities must be judged against their own bounds or marked')
  const uB5 = u(caThr, 'too-early-late', 'The clinician sets the bounds only after measurements of the patient have arrived', [H16, H15], some('p', patient, and(R(pEnrolled, 'p'), none('t', bounds, R(vApplies, 't', 'p')), some('m', measurement, and(R(vFrom, 'm', 'p'), where('m', 'on platform'))))), 'Bounds must be set at enrolment')
  const uB6 = u(caThr, 'provided', 'A clinician sets or changes bounds while earlier measurements are not judged against them again', [H15], some('p', patient, some('m', measurement, R(vFrom, 'm', 'p'))), 'New bounds must be applied to the measurements already there, and flags updated')
  // platform
  const uS1 = u(caShow, 'provided', 'The dashboard shows a patient\'s data to a clinician who does not treat them', [H42], some('c', clinician, some('p', patient, N(vTreats, 'c', 'p'))), 'The dashboard must show data only to clinicians who treat the patient')
  const uS2 = u(caShow, 'provided', 'The dashboard shows data to the account of someone who left the care team', [H41], some('c', clinician, N(cMember, 'c')), 'The dashboard must refuse accounts of people who left')
  const uS3 = u(caShow, 'provided', 'The dashboard shows data of a patient who is no longer authorised', [H44], some('p', patient, N(pAuth, 'p')), 'The dashboard must not show data of a patient without authorisation')
  const uS4 = u(caShow, 'provided', 'The dashboard shows more detail than the clinician\'s role permits', [H43], some('c', clinician, beyond('c')), 'What a role permits must be enforced on the server, and follow role changes')
  const uS5 = u(caShow, 'provided', 'The dashboard shows a measurement under a patient it was not taken from', [H11], some('m', measurement, some('p', patient, and(R(vRecFor, 'm', 'p'), N(vFrom, 'm', 'p')))), 'The dashboard must show the provenance (watch, phone, wearer confirmation) of each measurement')
  const uF1 = u(caFlag, 'not-provided', 'The dashboard does not flag a patient with a measurement outside their bounds', [H15], some('p', patient, and(hasCause('p'), N(pFlag, 'p'))), 'Every measurement outside the bounds must flag the patient')
  const uF2 = u(caFlag, 'provided', 'The dashboard flags a patient who has no measurement outside their bounds', [H15, H6], some('p', patient, not(hasCause('p'))), 'Only a measurement outside the bounds may flag a patient')
  const uF3 = u(caFlag, 'too-early-late', 'The dashboard flags a patient long after the measurement outside the bounds arrived', [H15, H33], some('p', patient, some('m', measurement, and(R(vFrom, 'm', 'p'), outside('m', 'p'), where('m', 'on platform'), N(pFlag, 'p')))), 'A flag must follow the measurement within the review cycle')
  const uW1 = u(caNotice, 'not-provided', 'The dashboard does not show that measurements of a patient are lost for good', [H21], some('p', patient, some('m', measurement, and(R(vFrom, 'm', 'p'), where('m', 'lost'), N(pNotice, 'p')))), 'Lost measurements must be shown as a gap')
  const uW2 = u(caNotice, 'not-provided', 'The dashboard does not show that the watch measures less often than the care plan requires', [H22], some('w', watch, some('p', patient, and(R(vWorn, 'w', 'p'), gt(V(wInterval, 'w'), V(pReq, 'p')), N(pNotice, 'p')))), 'A sampling rate below the care plan must be shown')
  const uW3 = u(caNotice, 'not-provided', 'The dashboard does not show that a measurement is of poor quality', [H23], some('m', measurement, some('p', patient, and(R(vFrom, 'm', 'p'), where('m', 'on platform'), is(mQuality, 'poor', 'm'), is(mRecQuality, 'good', 'm'), N(pNotice, 'p')))), 'Measurements of poor or unknown quality must be shown as such')
  const uW4 = u(caNotice, 'not-provided', 'The dashboard does not show that a measurement was taken during another activity than its bounds are for', [H24], some('m', measurement, some('p', patient, some('t', bounds, and(R(vFrom, 'm', 'p'), R(vApplies, 't', 'p'), ne(V(mActivity, 'm'), V(tFor, 't')), N(pNotice, 'p'))))), 'A measurement judged against bounds for another activity must be shown as such')
  const uW5 = u(caNotice, 'not-provided', 'The dashboard does not show that measurements are waiting on a phone without connection', [H25], some('m', measurement, some('p', patient, some('f', phone, and(R(vFrom, 'm', 'p'), where('m', 'on phone'), R(vHeld, 'm', 'f'), N(fOnline, 'f'), N(pNotice, 'p'))))), 'The time of the latest data and a "no data since" notice must be shown')
  const uW6 = u(caNotice, 'provided', 'The dashboard shows a data notice for a patient whose data is fine', [H6], some('p', patient, and(
    none('m', measurement, and(R(vFrom, 'm', 'p'), where('m', 'lost'))),
    none('w', watch, and(R(vWorn, 'w', 'p'), gt(V(wInterval, 'w'), V(pReq, 'p')))),
    none('m', measurement, and(R(vFrom, 'm', 'p'), where('m', 'on platform'), is(mQuality, 'poor', 'm'), is(mRecQuality, 'good', 'm'))),
    none('m', measurement, some('t', bounds, and(R(vFrom, 'm', 'p'), R(vApplies, 't', 'p'), ne(V(mActivity, 'm'), V(tFor, 't'))))),
    none('m', measurement, some('f', phone, and(R(vFrom, 'm', 'p'), where('m', 'on phone'), R(vHeld, 'm', 'f'), N(fOnline, 'f')))))), 'Notices must be raised only for real problems, with limits agreed with the care team')
  const uX1 = u(caEndSession, 'not-provided', 'The platform does not end the app session of a patient whose account was closed or whose monitoring ended', [H41, H44], some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), or(N(pAcct, 'p'), N(pEnrolled, 'p'))))), 'Sessions must end when the account is closed or monitoring ends')
  const uX2 = u(caEndSession, 'not-provided', 'The platform does not end a session on a compromised phone', [H47], some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), is(fIntegrity, 'compromised', 'f')))), 'The platform must check the integrity of the app and phone and end sessions that fail')
  const uX3 = u(caEndSession, 'not-provided', 'The platform does not end a session on a phone that is now in someone else\'s hands', [H45, H11], some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), R(fOther, 'f')))), 'Sessions must expire and require the patient to re-authenticate')
  const uX4 = u(caEndSession, 'provided', 'The platform ends the session of an enrolled patient on their own intact phone without telling them', [H31, H51], some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), R(pAcct, 'p'), R(pEnrolled, 'p'), is(fIntegrity, 'intact', 'f'), N(fOther, 'f')))), 'An ended session must be explained to the patient, with a way back in')
  // app
  const uG1 = u(caFetch, 'not-provided', 'The app does not fetch a measurement of the logged-in patient waiting on the bonded watch while the phone is online', [H31], some('m', measurement, some('w', watch, some('f', phone, some('p', patient, and(R(vTakenBy, 'm', 'w'), R(vBonded, 'w', 'f'), R(vLogged, 'f', 'p'), R(vFrom, 'm', 'p'), where('m', 'on watch'), R(fOnline, 'f')))))), 'The app must fetch in the background, also when it is not opened')
  const uG2 = u(caFetch, 'too-early-late', 'The app fetches only after the watch has filled its buffer and overwritten measurements', [H31], some('w', watch, some('m', measurement, and(R(vTakenBy, 'm', 'w'), where('m', 'on watch'), ge(count('n', measurement, and(R(vTakenBy, 'n', 'w'), where('n', 'on watch'))), V(wCap, 'w'))))), 'The app must fetch well before the watch buffer is full')
  const uG4 = u(caFetch, 'provided', 'The app fetches into the logged-in patient\'s account a measurement the watch took from someone else (its previous wearer, or a new wearer while the watch is still paired with this phone)', [H11, H48], some('m', measurement, some('w', watch, some('f', phone, some('p', patient, and(R(vTakenBy, 'm', 'w'), R(vBonded, 'w', 'f'), R(vLogged, 'f', 'p'), where('m', 'on watch'), N(vFrom, 'm', 'p')))))), 'The app must fetch only what the watch measured on this patient: after the pairing, and never measurements already in the watch\'s memory at pairing')
  const uG3 = u(caFetch, 'provided', 'The app fetches measurements to a phone without connection and nothing tells the care team they are waiting', [H25], some('m', measurement, some('w', watch, some('f', phone, some('p', patient, and(R(vTakenBy, 'm', 'w'), R(vBonded, 'w', 'f'), R(vFrom, 'm', 'p'), where('m', 'on watch'), N(fOnline, 'f'), N(pNotice, 'p')))))), 'Data waiting on the phone must be reported as soon as there is connection, and its absence noticed by the platform')
  const sameCopy = (m: string) => and(eq(V(mPhoneValue, m), V(mValue, m)), eq(V(mPhoneTime, m), V(mTaken, m)), eq(V(mPhoneQuality, m), V(mQuality, m)))
  const onPhoneOf = (m: string, f: string, p: string) => and(where(m, 'on phone'), R(vHeld, m, f), R(vLogged, f, p))
  const uU1 = u(caUpload, 'not-provided', 'The app does not upload a correct measurement of the logged-in patient while it can', [H31, H33], some('m', measurement, some('f', phone, some('p', patient, and(onPhoneOf('m', 'f', 'p'), R(vFrom, 'm', 'p'), R(fOnline, 'f'), R(pAuth, 'p'), R(pEnrolled, 'p'), is(fIntegrity, 'intact', 'f'), le(age('m', 'f'), V(pMaxDelay, 'p')), sameCopy('m'))))), 'The app must upload until the platform confirms receipt, and only then discard')
  const uU2 = u(caUpload, 'provided', 'The app uploads a measurement under the logged-in patient although it was taken from someone else', [H11], some('m', measurement, some('f', phone, some('p', patient, and(onPhoneOf('m', 'f', 'p'), N(vFrom, 'm', 'p'))))), 'The app must confirm who wore the watch when that is uncertain, and mark measurements it cannot attribute')
  const uU3 = u(caUpload, 'provided', 'The app uploads a measurement with another value or time than the watch measured', [H12, H13], some('m', measurement, and(where('m', 'on phone'), or(ne(V(mPhoneValue, 'm'), V(mValue, 'm')), ne(V(mPhoneTime, 'm'), V(mTaken, 'm'))))), 'The app must upload the watch\'s value and time unchanged, with an integrity check from the watch')
  const uU4 = u(caUpload, 'provided', 'The app uploads measurements of a patient who is no longer authorised', [H44], some('m', measurement, some('f', phone, some('p', patient, and(onPhoneOf('m', 'f', 'p'), N(pAuth, 'p'))))), 'The app must stop uploading when consent or the care plan ends')
  const uU5 = u(caUpload, 'provided', 'The app uploads a poor measurement as good', [H23], some('m', measurement, and(where('m', 'on phone'), is(mQuality, 'poor', 'm'), is(mPhoneQuality, 'good', 'm'))), 'The app must upload the quality indication, and "unknown" where the watch gives none')
  const uU6 = u(caUpload, 'provided', 'The app uploads a measurement that is already older than the care plan allows, without saying it is late', [H33], some('m', measurement, some('f', phone, some('p', patient, and(onPhoneOf('m', 'f', 'p'), gt(age('m', 'f'), V(pMaxDelay, 'p')))))), 'Late measurements must be marked as late')
  const uU7 = u(caUpload, 'provided', 'The app uploads from a compromised phone', [H13, H47], some('m', measurement, some('f', phone, and(where('m', 'on phone'), R(vHeld, 'm', 'f'), is(fIntegrity, 'compromised', 'f')))), 'Uploads from an app or phone that fails integrity checks must be refused or marked')
  const uL1 = u(caLatest, 'provided', 'The app displays the latest value on a locked phone or one in someone else\'s hands', [H45], some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), or(R(fLocked, 'f'), R(fOther, 'f'))))), 'No readings on the lock screen, in notifications or widgets; re-authenticate after a while')
  const uL2 = u(caLatest, 'provided', 'The app displays the latest value after the patient\'s account was closed', [H41], some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), N(pAcct, 'p')))), 'The app must clear its data when the account or session ends')
  const uM1 = u(caRemind, 'not-provided', 'The app does not remind the patient when the watch is not worn or empty', [H31, H21], some('w', watch, some('f', phone, some('p', patient, and(R(vBonded, 'w', 'f'), R(vLogged, 'f', 'p'), R(pAuth, 'p'), isNot(wState, 'worn and working', 'w'))))), 'The app must notice an unworn or empty watch and remind the patient')
  const uZ1 = u(caShare, 'provided', 'The app (or the watch vendor\'s app) shares a patient\'s data with a third party the patient did not agree to', [H46], some('x', party, some('p', patient, N(vAgreed, 'p', 'x'))), 'No data may leave the app except to the platform and to third parties in the patient\'s agreement')
  // patient
  const uI1 = u(caLogin, 'provided', 'The patient logs in on a phone that someone else uses', [H45, H11], some('f', phone, some('p', patient, and(R(pAcct, 'p'), R(fOther, 'f')))), 'The app must ask who is using it when that is unclear and support only personal phones with a screen lock')
  const uI2 = u(caLogin, 'provided', 'The patient logs in on a compromised phone', [H47], some('f', phone, is(fIntegrity, 'compromised', 'f')), 'The app must check phone and app integrity before it accepts a login')
  const uI4 = u(caLogin, 'provided', 'A patient logs in on a phone whose app still holds another patient\'s measurements', [H48], some('m', measurement, some('f', phone, some('p', patient, some('q', patient, and(ne(nameRef('p'), nameRef('q')), R(vHeld, 'm', 'f'), R(vFrom, 'm', 'q'), R(pAcct, 'p')))))), 'The app must erase all data of an account when its session ends, before another account can log in')
  const uI3 = u(caLogin, 'not-provided', 'An enrolled patient does not log in on their own phone', [H51], some('f', phone, some('p', patient, and(R(pAcct, 'p'), R(pEnrolled, 'p'), R(pAuth, 'p'), none('g', phone, R(vLogged, 'g', 'p')), is(fIntegrity, 'intact', 'f'), N(fOther, 'f')))), 'Logging in must be possible without help, with a recovery path')
  const uP1 = u(caBond, 'provided', 'The patient pairs to their phone a watch that someone else is wearing', [H11], some('w', watch, some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), N(vWorn, 'w', 'p'), is(wState, 'worn and working', 'w'))))), 'Pairing must check that the patient wears the watch (e.g. by a code shown on the watch)')
  const uP2 = u(caBond, 'provided', 'The patient pairs a watch that measures less often than their care plan requires', [H22], some('w', watch, some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), gt(V(wInterval, 'w'), V(pReq, 'p')))))), 'Pairing must set and check the sampling the care plan requires')
  const uP3 = u(caBond, 'not-provided', 'The patient does not pair the watch they wear with the phone they are logged in on', [H51], some('w', watch, some('f', phone, some('p', patient, and(R(vLogged, 'f', 'p'), R(vWorn, 'w', 'p'), R(pAuth, 'p'), none('g', phone, R(vBonded, 'w', 'g')), le(V(wInterval, 'w'), V(pReq, 'p')))))), 'Pairing must be completable by the patient, or done at enrolment')
  const uK1 = u(caWear, 'not-provided', 'The patient does not wear or charge the watch that is set up', [H31, H21], some('w', watch, some('f', phone, some('p', patient, and(R(vBonded, 'w', 'f'), R(vLogged, 'f', 'p'), R(pAuth, 'p'), isNot(wState, 'worn and working', 'w'), ge(V(wBattery, 'w'), V(pCharge, 'p')), le(V(wInterval, 'w'), V(pReq, 'p')))))), 'Wearing and charging must fit the patient\'s routine and gaps must be noticed')
  const uK2 = u(caWear, 'stopped-too-soon', 'The patient takes the watch off for long stretches during the monitoring period', [H21, H31], some('w', watch, some('p', patient, and(R(vWorn, 'w', 'p'), R(pAuth, 'p')))), 'The patient must know when wearing matters, and gaps must be visible')
  const uK4 = u(caWear, 'provided', 'The patient wears a watch that measures less often than their care plan requires, and nobody notices', [H22], some('w', watch, some('p', patient, and(gt(V(wInterval, 'w'), V(pReq, 'p')), N(pNotice, 'p')))), 'The sampling of the watch must be set to the care plan when it is handed out')
  const uK3 = u(caWear, 'provided', 'The patient wears a watch whose battery runs out before their charging routine', [H52], some('w', watch, some('p', patient, lt(V(wBattery, 'w'), V(pCharge, 'p')))), 'The measuring configuration must give a battery life that fits the patient\'s routine')

  // every controller's process model covers the world variables its UCA contexts mention
  for (const x of itemsOfKind(b.project, 'uca')) {
    const node = (b.project.items[x.ca] as { from: Id<'node'> }).from
    for (const v of varsOf(x.when, b.project)) b.belief(node, v)
  }

  /* ---- loss scenarios */
  type Cause = 'controller-failure' | 'control-algorithm' | 'process-model' | 'feedback' | 'other-controller'
  type Stride = 'Spoofing' | 'Tampering' | 'Repudiation' | 'Information disclosure' | 'Denial of service' | 'Elevation of privilege'
  const sc = (uca: Id<'uca'>, title: string, cause: Cause, element: Id<'node'>, stride: Stride[] = []) => {
    const id = b.scenario(uca, title, { cause, element, adversarial: stride.length > 0 })
    if (stride.length) b.set(id, { stride })
    return id
  }
  const s = {
    E1: sc(uE1, 'Consent is signed on paper at the outpatient clinic; enrolment is done later from a list in which a patient who declined is still present, and the admin portal does not ask for a consent reference', 'process-model', coord),
    E2: sc(uE2, 'Enrolment waits for the patient\'s hospital number to reach e-Care, which takes days; the patient leaves with a watch that collects nothing and the coordinator has no list of pending enrolments', 'feedback', coord),
    E3: sc(uE3, 'The admin portal lets the coordinator enrol before bounds exist, to get the patient home quickly; the doctor sets bounds "later"', 'control-algorithm', coord),
    A3: sc(uA3, 'The coordinator sees no workload per clinician and assigns new patients round-robin, also to a clinician whose patients are flagged after a heat wave', 'feedback', coord),
    A1: sc(uA1, 'The coordinator searches the patient by name and picks a namesake; the result list shows no date of birth', 'feedback', coord),
    A1b: sc(uA1, 'Access is given to the whole department by default, because assigning per patient is slow', 'control-algorithm', coord),
    A2: sc(uA2, 'The treating cardiologist changes in the EHR, but care-team changes do not flow to e-Care, so the platform still lists the previous one', 'process-model', coord),
    R1: sc(uR1, 'After a transfer to another ward the old team keeps access; nobody owns removing it and the overview does not show when access was last used', 'feedback', coord),
    R2: sc(uR2, 'When a clinician moves on, the coordinator removes all their assignments at once, including patients without a successor', 'control-algorithm', coord),
    D1: sc(uD1, 'Dashboard accounts are local to e-Care, not linked to the hospital identity provider; HR offboarding never reaches them (assumption 2.9)', 'process-model', coord),
    D2: sc(uD2, 'A leave of absence is handled by deactivating the account, which silently orphans the clinician\'s patients', 'control-algorithm', coord),
    N1: sc(uN1, 'The patient withdraws consent by phone with a nurse; it is noted in the EHR, but ending monitoring in e-Care is a separate manual step', 'process-model', coord),
    N2: sc(uN2, 'e-Care ends monitoring at a default end date of three months, although the doctor extended the care plan in the EHR', 'process-model', coord),
    B1: sc(uB1, 'Bounds are optional at enrolment and the dashboard shows "no flag" for a patient without bounds, so the doctor assumes defaults apply', 'feedback', doctor),
    B2: sc(uB2, 'The doctor works through several patients in one session and the portal keeps the previous patient selected after a reload', 'feedback', doctor),
    B3: sc(uB3, 'The portal rounds or converts the entry, or keeps the old bounds when the save times out, and only says "saved" without the bounds in force', 'feedback', doctor),
    B4: sc(uB4, 'The doctor sets one pair of bounds, thinking of rest, without knowing that the watch also reports heart rate during walks and exercise', 'process-model', doctor),
    B5: sc(uB5, 'Bounds are set at the first follow-up consultation, a week after the watch was handed out', 'control-algorithm', doctor),
    B6: sc(uB6, 'The doctor believes changed bounds are applied to past data; the platform applies them only to measurements that arrive afterwards', 'process-model', doctor),
    S1: sc(uS1, 'The dashboard lists every patient of the department and checks the department, not the care relationship; a nurse looks up a neighbour out of curiosity', 'control-algorithm', ecare, ['Information disclosure', 'Elevation of privilege']),
    S2: sc(uS2, 'A former employee\'s account is still active (no offboarding) and still works from home', 'process-model', ecare, ['Spoofing', 'Elevation of privilege']),
    S2b: sc(uS2, 'An attacker phishes a clinician\'s password; the dashboard has no second factor and is reachable from the internet (assumption 2.5)', 'process-model', ecare, ['Spoofing', 'Information disclosure']),
    S3: sc(uS3, 'The withdrawal of consent reaches e-Care late or not at all, so the dashboard keeps the patient active', 'process-model', ecare),
    S4: sc(uS4, 'What a role may see is filtered in the browser; the API returns everything to every role', 'control-algorithm', ecare, ['Information disclosure', 'Elevation of privilege']),
    S4b: sc(uS4, 'A clinician\'s role is reduced (no more exports), but the dashboard keeps the permissions it cached at login and still offers the export', 'process-model', ecare, ['Elevation of privilege']),
    S5: sc(uS5, 'The platform takes the patient identity from the upload and shows measurements uploaded under the wrong account as that patient\'s, with no sign of who wore the watch', 'process-model', ecare),
    F1: sc(uF1, 'The platform flags on an hourly average; a short excursion outside the bounds is averaged away', 'control-algorithm', ecare),
    F1b: sc(uF1, 'The bounds were set for another patient (B2); the measurement is outside the doctor\'s intended bounds but inside the ones applied', 'process-model', ecare),
    F2: sc(uF2, 'A measurement of poor quality (loose strap at night) reads 35 bpm and flags the patient although they are fine', 'process-model', ecare),
    F2b: sc(uF2, 'After bounds were widened, old flags stay until a clinician clears them by hand', 'control-algorithm', ecare),
    F3: sc(uF3, 'A backlog uploaded after days offline is evaluated in arrival order behind other patients\' data', 'control-algorithm', ecare),
    W1: sc(uW1, 'The platform shows only what it has: a day without data looks like a calm day in the trend chart', 'process-model', ecare),
    W2: sc(uW2, 'The watch lowers its sampling in battery-saving mode; neither the app nor the platform knows the rate the care plan requires', 'process-model', ecare),
    W3: sc(uW3, 'The upload format agreed with the platform has no quality field, so poor measurements arrive as plain values', 'control-algorithm', ecare),
    W4: sc(uW4, 'The watch reports the activity, but the upload carries only heart rate and time', 'feedback', ecare),
    W5: sc(uW5, 'The platform has no expectation of when data should arrive, so it cannot tell "no data yet" from "no data"', 'process-model', ecare),
    W6: sc(uW6, 'A notice is raised for every gap of ten minutes, including every shower and every night on the charger; clinicians learn to ignore notices', 'control-algorithm', ecare),
    X1: sc(uX1, 'The app holds a refresh token valid for 90 days; closing the account at the identity provider or ending monitoring does not revoke it', 'control-algorithm', ecare),
    X2: sc(uX2, 'The platform cannot tell a rooted phone or a repackaged app from a genuine one (no attestation), so a stolen token works from anywhere', 'process-model', ecare, ['Spoofing', 'Tampering', 'Information disclosure']),
    X3: sc(uX3, 'The phone is passed on to a family member or sold; the session is tied to the device, not the person, and never asks again', 'process-model', ecare),
    X4: sc(uX4, 'A password reset at the identity provider ends all sessions; the app stops uploading silently and the patient does not know they must log in again', 'feedback', ecare),
    G1: sc(uG1, 'The phone OS suspends the app in the background (battery optimisation) and Bluetooth sync only runs when the app is opened', 'controller-failure', app),
    G2: sc(uG2, 'The watch keeps about a day of detailed data; the patient opens the app every few days', 'process-model', app),
    G4: sc(uG4, 'A returned watch is handed to the next patient without a reset; its memory still holds the previous patient\'s last unsynced measurements, and the new patient\'s app fetches them as the new patient\'s', 'process-model', app, ['Information disclosure']),
    G4b: sc(uG4, 'A watch handed to a new patient stays paired with the previous patient\'s phone; whenever that phone is in range (the previous patient returns for a check-up, or watches are swapped within a family) the old app fetches the new wearer\'s measurements into the previous account', 'process-model', app, ['Information disclosure']),
    G3: sc(uG3, 'The app fetches whenever the watch is in range, also without connection, and the platform has no way to know data is waiting', 'control-algorithm', app),
    U1: sc(uU1, 'An upload times out but the app marks the batch as sent; the measurements are purged from the phone later', 'process-model', app),
    U2: sc(uU2, 'A relative wears the watch for a day while the patient is in hospital; the watch cannot tell, and the app uploads under the logged-in patient', 'process-model', app),
    U2b: sc(uU2, 'A patient lets someone else wear the watch to look compliant, or to avoid being called in', 'process-model', app, ['Spoofing', 'Repudiation']),
    U3: sc(uU3, 'The app stamps measurements with the phone clock at sync time, or the phone\'s time zone is wrong after travel', 'control-algorithm', app),
    U3b: sc(uU3, 'A local database migration after an app update corrupts stored values', 'controller-failure', app),
    U4: sc(uU4, 'The app has no notion of consent and keeps uploading in the background after the patient withdrew', 'process-model', app),
    U5: sc(uU5, 'The watch gives no quality for some samples and the app fills in "good"', 'control-algorithm', app),
    U6: sc(uU6, 'After a week offline the app uploads the backlog in one batch, with the upload time as the time of the measurements', 'control-algorithm', app),
    U7: sc(uU7, 'Malware on a rooted phone, or a repackaged app, alters measurements before upload or reads the session token', 'other-controller', app, ['Tampering', 'Spoofing', 'Information disclosure']),
    L1: sc(uL1, 'The app shows the latest value in a widget and in notifications, which appear on the lock screen and on a paired car display', 'control-algorithm', app),
    L2: sc(uL2, 'The app keeps cached data after logout or account closure', 'control-algorithm', app),
    M1: sc(uM1, 'The app cannot tell "watch not worn" from "no change", so it never reminds and the patient does not know the watch stopped measuring', 'process-model', app),
    Z1: sc(uZ1, 'The app embeds an analytics and crash-reporting SDK that sends identifiers and screen contents abroad, outside the patient\'s agreement', 'control-algorithm', app, ['Information disclosure']),
    Z1b: sc(uZ1, 'The watch is also paired with the vendor\'s own app, which syncs all heart-rate data to the vendor cloud under the patient\'s or a hospital account', 'process-model', app),
    I1: sc(uI1, 'The patient logs in on a family tablet because their own phone is too old to run the app', 'process-model', pat),
    I1b: sc(uI1, 'A phishing message asks the patient to "log in again"; the attacker uses the credentials on their own phone', 'process-model', pat, ['Spoofing', 'Information disclosure']),
    I2: sc(uI2, 'The patient\'s phone runs an outdated, unpatched OS or is rooted; nothing tells the patient it is unsafe', 'feedback', pat),
    I4: sc(uI4, 'The app ends a session but keeps its local database; the next account that logs in on the phone (a family member, or a phone handed in and given out again) sees the previous patient\'s readings', 'process-model', pat, ['Information disclosure']),
    I3: sc(uI3, 'The login needs a browser redirect and an e-mail address the patient does not use; the patient gives up and nobody notices', 'feedback', pat),
    P1: sc(uP1, 'Two patients get watches the same day and the boxes are swapped; each pairs the other\'s watch', 'process-model', pat),
    P2: sc(uP2, 'The watch model in stock samples every ten minutes outside activities by default; nobody checks it against the care plan', 'process-model', pat),
    P3: sc(uP3, 'Bluetooth pairing fails on some Android versions; the patient believes the watch is connected because the vendor\'s app is', 'feedback', pat),
    K1: sc(uK1, 'The watch needs charging every two to four days; the patient forgets and nothing reminds them', 'feedback', pat),
    K2: sc(uK2, 'The watch is uncomfortable at night and in the shower; the patient takes it off and puts it back the next day', 'feedback', pat),
    K4: sc(uK4, 'Watches are handed out with the vendor\'s default settings, which measure every few minutes outside activities', 'process-model', pat),
    K3: sc(uK3, 'Continuous measuring gives three days of battery and the patient charges only at weekends', 'process-model', pat),
  }
  const cs = (ca: Id<'ca'>, hazards: Id<'hazard'>[], title: string, cause: 'actuator' | 'controlled-process' | 'delivery' | 'receiver' | 'environment', stride: Stride[] = []) => {
    const id = b.caScenario(ca, hazards, title, { cause, element: ca, adversarial: stride.length > 0 })
    if (stride.length) b.set(id, { stride })
    return id
  }
  const c = {
    up: cs(caUpload, [H13, H11, H46], 'An upload is intercepted or altered on public Wi-Fi or by a rogue proxy (no certificate pinning), or sent to a spoofed endpoint', 'delivery', ['Tampering', 'Information disclosure', 'Spoofing']),
    up2: cs(caUpload, [H13, H12], 'Uploads are replayed or measurements fabricated with a stolen token; the platform accepts them because they are well formed', 'delivery', ['Spoofing', 'Tampering', 'Repudiation']),
    fetch: cs(caFetch, [H13, H11], 'A device near the patient impersonates the watch over Bluetooth and feeds the app made-up measurements, or eavesdrops on an unencrypted link', 'controlled-process', ['Spoofing', 'Tampering', 'Information disclosure']),
    fetch2: cs(caFetch, [H31], 'The request does not reach the watch (out of range, watch in power saving, Bluetooth stack stuck) or the watch returns only part of its buffer', 'receiver'),
    show: cs(caShow, [H11, H44], 'The dashboard page is served from a browser or proxy cache, so a shared workstation shows the previous user\'s patient', 'delivery', ['Information disclosure']),
    flag: cs(caFlag, [H15], 'The flag is on a page clinicians rarely open, or only in a colour that does not show on the ward screens', 'receiver'),
    notice: cs(caNotice, [H21, H25], 'The notice is shown in a collapsed panel next to the trend chart', 'receiver'),
    thr: cs(caThr, [H14], 'The entry is lost between the browser and the platform (session timeout, decimal comma read as thousands separator)', 'delivery'),
    end: cs(caEndSession, [H41, H47], 'The revocation never reaches an app that stays offline, and the app keeps showing cached data', 'receiver'),
    login: cs(caLogin, [H51], 'The OAuth redirect back to the app fails (browser in another profile, expired code), so login never completes', 'receiver'),
    latest: cs(caLatest, [H45], 'The operating system mirrors notification content to a smartwatch, a car display or a shared tablet', 'environment', ['Information disclosure']),
    wear: cs(caWear, [H11], 'A relative wears the watch for a day (to try it, or while the patient is in hospital)', 'environment'),
    remind: cs(caRemind, [H31], 'The patient disabled notifications for the app, or the OS silences them in focus mode', 'receiver'),
    enrol: cs(caEnrol, [H51, H11], 'The patient record is created twice (EHR import plus manual entry); the app account is linked to the duplicate nobody watches', 'receiver'),
    grant: cs(caGrant, [H35], 'The access change is saved in the admin portal but the job that copies it to the dashboard fails silently', 'receiver'),
    revoke: cs(caRevoke, [H42], 'Withdrawn access stops the patient list but not links and exports the clinician saved earlier', 'receiver', ['Information disclosure']),
    deact: cs(caDeact, [H41], 'Deactivation blocks the login page but not API tokens or sessions issued before', 'receiver', ['Elevation of privilege']),
    endMon: cs(caEnd, [H44], 'Ending monitoring hides the patient on the dashboard but the app keeps its session and keeps uploading', 'receiver'),
    bond: cs(caBond, [H11], 'Several watches of the same model are in range at the clinic; the patient picks the wrong one from the Bluetooth list', 'environment'),
    share: cs(caShare, [H46], 'Phone backups to a consumer cloud include the app\'s local database', 'environment', ['Information disclosure']),
  }

  /* ---- requirements (from the scenarios) */
  const rq = (text: string, ...src: Id<'scenario'>[]) => b.requirement(text, src.length === 1 ? src[0] : src)
  rq('Enrolment requires a reference to the recorded consent and care plan; the admin portal lists patients with consent but without enrolment', s.E1, s.E2)
  rq('Prevent duplicate patient records: enrol only from the EHR identity, show date of birth and hospital number in every patient search', s.A1, c.enrol)
  rq('Derive access from the care relationship recorded in the EHR, per patient; review and expire unused access', s.A1b, s.A2, s.R1)
  rq('Block withdrawing access or deactivating an account while a patient would be left without an active team member; show orphaned patients', s.R2, s.D2)
  rq('Link dashboard accounts to the hospital identity provider (SSO, MFA); offboarding deactivates them', s.D1, s.S2, s.S2b)
  rq('End monitoring automatically when consent is withdrawn or the care plan ends in the EHR; never end it on a default date', s.N1, s.N2, s.S3, s.U4)
  rq('Require bounds at enrolment; show "no bounds set" prominently for a patient without bounds', s.B1, s.B5)
  rq('Show the patient\'s name, date of birth and photo while setting bounds, and read the bounds in force back after every save', s.B2, s.B3, c.thr)
  rq('Bounds state the activity they are for; measurements carry the activity, and those of other activities are judged against their own bounds or marked', s.B4, s.W4)
  rq('Re-evaluate the measurements already on the platform, and update flags, whenever bounds change', s.B6, s.F2b)
  rq('Check the care relationship on every request on the server; enforce what each role permits on the server and re-read it on every request', s.S1, s.S4, s.S4b)
  rq('Show the provenance of each measurement (watch, phone, wearer confirmed or not)', s.S5)
  rq('Evaluate every measurement, in order of the time it was taken, against the patient\'s bounds; never on averages only', s.F1, s.F1b, s.F3)
  rq('Do not flag on a measurement of poor or unknown quality without a confirming measurement', s.F2)
  rq('Show flags in the clinician\'s work list with more than colour; show notices at the top of the patient view', c.flag, c.notice)
  rq('Number measurements per watch; the platform shows gaps and partial data', s.W1, s.U1)
  rq('Report the watch\'s sampling rate and compare it with the care plan; configure the rate at pairing', s.W2, s.P2)
  rq('Carry the quality indication from the watch to the dashboard; "unknown" where the watch gives none', s.W3, s.U5)
  rq('The platform knows when data is due from each patient and shows "no data since" when it is late', s.W5, s.G3)
  rq('Agree notice thresholds with the care team and suppress notices for expected gaps (charging, night)', s.W6)
  rq('Short-lived tokens, revoked when the account closes, monitoring ends or the password is reset; the app clears its data when the session ends', s.X1, c.end, s.L2)
  rq('App and device attestation; refuse logins and uploads from rooted phones or repackaged apps', s.X2, s.U7, s.I2)
  rq('Sessions require the phone\'s screen lock and periodic re-authentication; the app asks who is using it after a long pause', s.X3, s.I1)
  rq('Tell the patient clearly when they are logged out, and how to log in again; tell the care team when a patient stops uploading', s.X4, s.I3, c.login)
  rq('Background sync that survives battery optimisation; fetch well before the watch buffer is full and check that all of it arrived', s.G1, s.G2, c.fetch2)
  rq('Upload until the platform confirms receipt; keep measurements until then', s.U1)
  rq('Erase the app\'s local data of an account when its session ends, and before another account logs in', s.I4)
  rq('Before a watch is handed out again, fetch and upload what it still holds, then factory-reset it (pairings and memory) and record the reset with its serial number', s.G4, s.G4b)
  rq('The app fetches only measurements taken after the watch was paired to this phone; the platform rejects measurements from a watch not assigned to the patient at the time they were taken', s.G4, s.G4b)
  rq('Ask the patient to confirm they wore the watch when it was off the wrist or after a long gap; mark unconfirmed measurements', s.U2, c.wear)
  rq('Use the watch\'s time for every measurement, with the clock offset recorded at sync; mark late measurements', s.U3, s.U6)
  rq('Integrity check on stored measurements in the app (checksum from the watch to the platform)', s.U3b)
  rq('Mutual TLS with certificate pinning; sign uploads and reject replays (sequence numbers, nonces)', c.up, c.up2)
  rq('Use the watch vendor\'s encrypted, authenticated Bluetooth pairing; confirm pairing with a code shown on the watch', c.fetch, s.P1)
  rq('Never show readings on the lock screen, in notifications, widgets or mirrored displays', s.L1, c.latest)
  rq('Detect a watch that is not worn or empty and remind the patient; tell the care team when reminders go unanswered', s.M1, s.K1, c.remind)
  rq('No third-party SDKs that receive health data; exclude the app database from cloud backups; configure the watch so it does not sync to the vendor cloud', s.Z1, s.Z1b, c.share)
  rq('Support only phones with a screen lock and a supported OS version; offer a hospital phone to patients who have none', s.I1, s.I2)
  rq('Pair the watch at enrolment, with the patient, and verify the first measurements arrive', s.P3, s.E2)
  rq('Choose a measuring configuration whose battery life fits the patient\'s routine; agree on wearing times (not in the shower)', s.K2, s.K3)
  rq('Never cache patient data in the browser; bind each page to the clinician\'s session', c.show)
  rq('Admin changes (access, deactivation, end of monitoring) take effect everywhere at once: dashboard, API tokens, exports and the app; the overview shows the effective state', c.grant, c.revoke, c.deact, c.endMon)
  rq('Pair at the clinic one patient at a time, confirming with a code shown on the watch', c.bond)
  rq('Show each clinician\'s review load when assigning patients; spread or prioritise flagged patients', s.A2)
  b.mitigation('Tell patients and clinicians that the solution is for follow-up, not for emergencies', uF3)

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
  const atMostOne = (e: Id<'entity'>, name: string, body: (x: string) => Expr) => le(count(name, e, body(name)), num(1))
  b.assumption('Each measurement is taken from at most one person by one watch, and a watch is worn by at most one person', { role: 'law', about: [measurement, watch], when: and(
    every('m', measurement, and(atMostOne(patient, 'p', (p) => R(vFrom, 'm', p)), atMostOne(watch, 'w', (w) => R(vTakenBy, 'm', w)))),
    every('w', watch, atMostOne(patient, 'p', (p) => R(vWorn, 'w', p)))) })
  const noRelations = () => itemsOfKind(b.project, 'relationship').filter((r) => !['treats', 'has agreed to'].includes(r.title)).map((r) => {
    const pv = predicateOf(b.project, r.id)!.id as Id<'variable'>
    const names = r.ends.map((_, i) => `r${i + 1}`)
    return r.ends.reduceRight((body: Expr, e, i) => every(names[i], e.entity, body), is(pv, 'false', ...names))
  })
  b.assumption('Start: nobody is enrolled, paired, logged in, flagged or has seen data; phones are intact; no measurement exists yet', { role: 'initial', about: [patient, clinician, watch, phone, measurement, bounds, party], when: and(
    ...noRelations(),
    every('p', patient, and(N(pAuth, 'p'), N(pEnrolled, 'p'), N(pAcct, 'p'), N(pFlag, 'p'), N(pNotice, 'p'))),
    every('c', clinician, and(eq(size(V(cDetail, 'c')), num(0)), R(cMember, 'c'))),
    every('w', watch, is(wState, 'not worn', 'w')),
    every('f', phone, and(N(fShows, 'f'), N(fOther, 'f'), is(fIntegrity, 'intact', 'f'))),
  ) })

  // a first rating (1..5) and a drafted trace per scenario; severity by top-level hazard, likelihood 3 for design flaws, 2 for attacks and failures in transit or the environment
  const severityOf: [Id<'hazard'>, number][] = [[H1, 4], [H2, 4], [H3, 4], [H4, 3], [H5, 3], [H6, 3]]
  b.update((p) => {
    const items = { ...p.items }
    const q = { ...p, items } as Project
    const root = (id: Id): Id => { let h = items[id] as { parent: Id | null }; let cur = id; while (h?.parent) { cur = h.parent; h = items[cur] as { parent: Id | null } } return cur }
    for (const x of Object.values(items)) {
      if (x.kind !== 'scenario') continue
      const severity = Math.max(...scenarioHazards(q, x).map((h) => severityOf.find(([r]) => r === root(h))?.[1] ?? 0), 1)
      const likelihood = x.adversarial || ['delivery', 'environment', 'controlled-process'].includes(x.cause) ? 2 : 3
      const drafted = { ...x, severity, likelihood, trace: draftTrace(q, x) } as typeof x
      items[x.id] = analyzeScenario(q, drafted).some((f) => f.type === 'no-witness' || f.type === 'law') ? { ...x, severity, likelihood } : drafted
    }
    return { ...p, items } as Project
  })
  void [fbPatient, uG1, uG2, uG3, uE3, uA3, uK4]
  return b.project
}
