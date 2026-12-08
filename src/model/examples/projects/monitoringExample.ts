import { projectBuilder } from '../builder/build'
import { predicateOf } from '../../domain/relations'
import { defineType } from '../../domain/namedTypes'
import { updateItem } from '../../project/edit'
import { itemsOfKind } from '../../project/tree'
import { varsOf } from '../../lang/literals'
import { typeSpec } from '../../types/typeSpec'
import { and, eq, every, gt, iff, is, isNot, le, lt, ne, none, not, num, or, param, primed, some, ite, val, variable } from '../../expr/build'
import type { Expr } from '../../expr/ast'
import { draftTrace } from '../../simulation/traceDraft'
import { syncInstances } from '../../simulation/lanes'
import { scenarioHazards } from '../../stpa/hazards'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'

/**
 * Remote patient monitoring: a wearable measures a patient, a phone app collects the measurements and uploads them to a
 * (third-party) platform, where clinicians see them on a dashboard and a doctor sets bounds (thresholds) and a measurement outside them is flagged.
 * The analysis is on the collecting solution (watch, phone app and the way it uses the platform and dashboard), not on the platform's internals
 * or the hospital systems (assumptions 2.8 and 2.9). Losses, hazards (with sub-hazards worded as states) and assumptions come from the project's
 * own analysis; everything else is a starter set, to be adapted. It is fully formal: every hazard and every UCA has a condition over the domain
 * model, so the solver can check them, and every UCA has a loss scenario.
 *
 * The domain model follows each measurement along its way (taken by the watch, copied to the phone, recorded on the platform) and keeps what is true
 * apart from what the solution conveys (recorded value, alert shown, "marked as reliable"), so that a hazard is a mismatch between the two.
 */
export function monitoringExampleProject(): Project {
  const b = projectBuilder({
    name: 'Patient monitoring platform (starter)',
    description: 'Remote patient monitoring: a wearable measures the patient, a phone app collects the measurements and uploads them to a third-party platform, a doctor sets bounds (thresholds), and a measurement outside its bounds is flagged on the clinician dashboard. Losses, hazards and assumptions are from the project; everything else is a starter set. Fully formal: all hazards and UCAs have conditions over the domain model, which follows each measurement from the watch over the phone to the platform.',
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
  const H14 = b.hazard('Information is conveyed with another meaning than intended: the bounds used to flag differ from the ones the doctor set (semantic/context mismatch)', [], { parent: H1, description: 'Units, labels, metric definitions and reference ranges are covered by the value and the thresholds: the domain model keeps one unit per variable.' })
  const H15 = b.hazard('A derived state (alert status) does not correspond to the patient state it summarises', [], { parent: H1, description: 'Trends, summaries and scores are derived states as well; the model has the alert status, the one derived state the doctor sets thresholds for.' })
  const H2 = b.hazard('The monitoring solution conveys information as complete or reliable when it is not', [L1, L2])
  const H21 = b.hazard('Data is presented as reliable although measurements are permanently missing (coverage inadequacy)', [], { parent: H2 })
  const H22 = b.hazard('Data is presented as reliable although the watch samples less often than the clinical use requires (sampling inadequacy)', [], { parent: H2 })
  const H23 = b.hazard('A measurement of poor quality (signal loss, motion artefacts, watch not worn) is presented as good (quality inadequacy)', [], { parent: H2 })
  const H24 = b.hazard('Data is presented as reliable although it was taken in another activity than the one its threshold is valid for (scope inadequacy)', [], { parent: H2 })
  const H25 = b.hazard('Data is presented as current although measurements that should have arrived are still missing (freshness inadequacy)', [], { parent: H2 })
  const H3 = b.hazard('Monitoring information required for the intended clinical use is unavailable when needed', [L1, L2])
  const H31 = b.hazard('A measurement cannot be obtained any more (lost before it reached the platform)', [], { parent: H3 })
  const H32 = b.hazard('The data of a patient is only partially available: some measurements are there, others are overdue or lost', [], { parent: H3 })
  const H33 = b.hazard('A measurement that is needed (its deadline has passed) is still not available', [], { parent: H3 })
  const H34 = b.hazard('A measurement that was available is no longer accessible', [], { parent: H3 })
  const H4 = b.hazard('Patient monitoring information is available to an unauthorised party or outside the authorised scope', [L3], { security: true })
  const H41 = b.hazard('A party without any authorisation has access', [], { parent: H4, security: true })
  const H42 = b.hazard('A clinician has access to a patient they are not responsible for', [], { parent: H4, security: true })
  const H43 = b.hazard('A party has access to more detail than permitted', [], { parent: H4, security: true })
  const H44 = b.hazard('Information is accessible outside the authorised period', [], { parent: H4, security: true })
  const H45 = b.hazard('Readings are exposed where unintended recipients can see them (locked or shared phone)', [], { parent: H4, security: true })
  const H5 = b.hazard('The monitoring solution makes its intended clinical use impractical or discourages continued use', [L2, L4])
  const H51 = b.hazard('Setting up takes longer than a patient accepts', [], { parent: H5 })
  const H52 = b.hazard('The dashboard responds slower than a clinician accepts', [], { parent: H5 })
  const H53 = b.hazard('Keeping the monitoring going (charging, wearing) takes more effort per week than a patient accepts', [], { parent: H5 })
  const H54 = b.hazard('Interpreting the information takes longer than a clinician accepts', [], { parent: H5 })
  const H55 = b.hazard('The solution disturbs clinicians more often per day than they accept (e.g. repeated false flags)', [], { parent: H5 })

  b.constraint('Every measurement must be conveyed for the patient it was measured on', H11)
  b.constraint('Every measurement must keep the time it was measured, and the clocks involved must be synchronised', H12)
  b.constraint('A measurement must not be changed between the watch and the clinician; its value is conveyed as measured', H13)
  b.constraint('The bounds used to flag a measurement must be the bounds the doctor set, in the unit they were set in, and a change must be confirmed to the doctor', H14)
  b.constraint('The alert status must follow the thresholds the doctor set and the data it claims to summarise', H15)
  b.constraint('Gaps in the data must be visible whenever measurements are missing', H21)
  b.constraint('The sampling achieved must be compared with what the clinical use requires, and a shortfall must be shown', H22)
  b.constraint('The quality of a measurement must be recorded and shown with it', H23)
  b.constraint('Data must be marked as unreliable when taken in another activity than the one its threshold is valid for', H24)
  b.constraint('Data must be marked when measurements that should have arrived are missing', H25)
  b.constraint('Measurements must be fetched from the watch before they are lost, and a loss must be noticed', H31)
  b.constraint('A partial set of data must be shown as partial', H32)
  b.constraint('Measurements must reach the clinician within the time the clinical use requires', H33)
  b.constraint('Collected measurements must remain accessible for the whole retention period', H34)
  b.constraint('Only authenticated and authorised parties may access monitoring information', H41)
  b.constraint('A clinician may access only the patients they are responsible for', H42)
  b.constraint('A party may access only the level of detail it is permitted', H43)
  b.constraint('Monitoring information must be accessible only while the patient has authorised monitoring', H44)
  b.constraint('Readings must not be shown on a locked or shared phone', H45)
  b.constraint('Set-up (pairing, enrolment) must stay within the time a patient accepts, without help', H51)
  b.constraint('The dashboard must respond within the time a clinician accepts', H52)
  b.constraint('Charging and wearing must stay within the weekly effort a patient accepts', H53)
  b.constraint('Information must be presented so that a clinician interprets it within the accepted time', H54)
  b.constraint('The solution must not disturb a clinician more often than accepted, and must avoid false flags', H55)

  /* ---- domain model: Party (patients, clinicians, and anyone else who may get at the data), the watch, a measurement along its way, and the thresholds the
     doctor sets. The platform, app and dashboard are in the control structure; the model says what is true about the world and what the solution conveys. */
  const party = b.entity('Party', { many: true, description: 'Anyone who may get at monitoring information or wear the watch: a patient, a clinician, a relative, an attacker.' })
  const patient = b.entity('Patient', { many: true, parent: party })
  const clinician = b.entity('Clinician', { many: true, parent: party, description: 'A doctor or other member of the care team with a dashboard account.' })
  const device = b.entity('Device', { many: true, description: 'The wearable (watch) that measures the patient.' })
  const measurement = b.entity('Measurement', { many: true, description: 'One reading of one vital sign, followed from the watch (what was measured), over the phone (the app\'s copy) to the platform (what is recorded and shown).' })
  const threshold = b.entity('Threshold', { many: true, description: 'The bounds the doctor sets for a patient: a measurement outside them (below the lower or above the upper bound) is to be flagged. Whether it is below or above does not matter for this analysis.' })
  b.update((p) => defineType(p, 'range', 'Heart rate', { min: 0, max: 250, unit: 'bpm' }))
  b.update((p) => defineType(p, 'range', 'Seconds', { min: 0, max: 3600, unit: 's' }))
  b.update((p) => defineType(p, 'range', 'Minutes', { min: 0, max: 600, unit: 'min' }))
  b.update((p) => defineType(p, 'range', 'Per day', { min: 0, max: 1000, unit: '' }))
  b.update((p) => defineType(p, 'enum', 'Device state', { states: ['worn and working', 'not worn', 'battery empty', 'faulty'] }))
  b.update((p) => defineType(p, 'enum', 'Quality', { states: ['good', 'poor'] }))
  b.update((p) => defineType(p, 'enum', 'Activity', { states: ['rest', 'exercise'] }))
  b.update((p) => defineType(p, 'enum', 'Detail level', { states: ['summary', 'measurements', 'raw data'], ordered: true }))
  b.update((p) => defineType(p, 'enum', 'Phone state', { states: ['unlocked, patient present', 'locked', 'used by someone else'] }))
  const bpm = { type: 'range' as const, unit: 'bpm', min: 0, max: 250, rangeType: 'Heart rate' }
  const secs = { type: 'range' as const, unit: 's', min: 0, max: 3600, rangeType: 'Seconds' }
  const mins = { type: 'range' as const, unit: 'min', min: 0, max: 600, rangeType: 'Minutes' }
  const perDay = { type: 'range' as const, unit: '', min: 0, max: 1000, rangeType: 'Per day' }
  const stamp = { type: 'symbolic' as const, symbolicType: 'Timestamp' }
  const detail = { states: ['summary', 'measurements', 'raw data'], enumType: 'Detail level', ordered: true }
  const rP = (r: Id<'relationship'>) => predicateOf(b.project, r)!.id as Id<'variable'>
  const vWorn = rP(b.relationship('is worn by', device, party, '*', '1', { reading: '{1} is worn by {2}', description: 'Ground truth: who actually wears the device now (not whom it is paired to).' }))
  const vPaired = rP(b.relationship('is paired to', device, patient, '*', '1', { reading: '{1} is paired to {2}', description: 'What the app was told at pairing: the patient it attributes the device\'s measurements to.' }))
  const vTakenBy = rP(b.relationship('was taken by', measurement, device, '*', '1', { reading: '{1} was taken by {2}' }))
  const vTakenFrom = rP(b.relationship('was taken from', measurement, party, '*', '1', { reading: '{1} was taken from {2}', description: 'Ground truth: whose body was measured.' }))
  const vRecFor = rP(b.relationship('is recorded for', measurement, patient, '*', '1', { reading: '{1} is recorded for {2}', description: 'What the solution conveys: the patient the measurement is shown under.' }))
  const vApplies = rP(b.relationship('applies to', threshold, patient, '*', '1', { reading: '{1} applies to {2}' }))
  const vResp = rP(b.relationship('is responsible for', clinician, patient, '*', '*', { reading: '{1} is responsible for {2}' }))
  const vAccessed = rP(b.relationship('has accessed data of', party, patient, '*', '*', { reading: '{1} has accessed the data of {2}', description: 'The party was shown (or took) monitoring information of the patient.' }))
  // party
  const xAuth = b.boolean(party, 'Authorised', { definition: 'The party has an account that is valid and may be used to get at monitoring information.' })
  const xPermitted = b.variable(party, 'Permitted detail', { ...detail, definition: 'The most detailed level the party is allowed to see.' })
  const xDetail = b.variable(party, 'Detail shown', { ...detail, definition: 'The most detailed level the party has been shown.' })
  // patient
  const pHr = b.variable(patient, 'Heart rate', { ...bpm, definition: 'The actual heart rate of the patient (the vital sign that is monitored; any other vital sign works the same).' })
  const pAuth = b.boolean(patient, 'Monitoring authorised', { definition: 'The patient has agreed to monitoring and the period of the care plan has not ended.' })
  const pAlert = b.boolean(patient, 'Alert shown', { definition: 'The clinician is told that this patient is outside the bounds of a threshold. A flag for review, not an emergency alarm (assumption 2.1).' })
  const pMarked = b.boolean(patient, 'Marked as reliable', { definition: 'The dashboard shows the patient\'s data without any warning (as complete, current, sufficiently sampled and valid).' })
  const pRequired = b.variable(patient, 'Required sampling interval', { ...secs, definition: 'The longest time between two measurements that the clinical use accepts (from the care plan).' })
  const pSetup = b.variable(patient, 'Set-up time', { ...mins, definition: 'The time it took the patient to pair and enrol.' })
  const pSetupOk = b.variable(patient, 'Acceptable set-up time', { ...mins })
  const pWeekly = b.variable(patient, 'Weekly effort', { ...mins, definition: 'The time per week the patient spends on wearing and charging the watch.' })
  const pWeeklyOk = b.variable(patient, 'Acceptable weekly effort', { ...mins })
  const pShown = b.boolean(patient, 'Readings displayed', { definition: 'The app displays the patient\'s readings on the phone (screen or notification).' })
  const pPhone = b.variable(patient, 'Phone state', { states: ['unlocked, patient present', 'locked', 'used by someone else'], enumType: 'Phone state' })
  // clinician
  const cResp = b.variable(clinician, 'Response time', { ...secs, definition: 'How long the dashboard takes to show what the clinician asked for.' })
  const cRespOk = b.variable(clinician, 'Acceptable response time', { ...secs })
  const cInterp = b.variable(clinician, 'Time to interpret', { ...secs, definition: 'How long the clinician needs to interpret what the dashboard shows.' })
  const cInterpOk = b.variable(clinician, 'Acceptable time to interpret', { ...secs })
  const cDisturb = b.variable(clinician, 'Disturbances per day', { ...perDay, definition: 'How many times per day the solution calls for the clinician\'s attention.' })
  const cDisturbOk = b.variable(clinician, 'Acceptable disturbances per day', { ...perDay })
  // device
  const dState = b.variable(device, 'Device state', { states: ['worn and working', 'not worn', 'battery empty', 'faulty'], enumType: 'Device state' })
  const dSampling = b.variable(device, 'Sampling interval', { ...secs, definition: 'The time between two measurements that the device actually achieves.' })
  // measurement: what was measured, the app's copy, what the platform records and shows
  const mValue = b.variable(measurement, 'Value', { ...bpm, definition: 'What the device measured.' })
  const mTaken = b.variable(measurement, 'Taken at', { ...stamp, definition: 'When the measurement was taken.' })
  const mDuring = b.variable(measurement, 'Taken during', { states: ['rest', 'exercise'], enumType: 'Activity' })
  const mQuality = b.variable(measurement, 'Quality', { states: ['good', 'poor'], enumType: 'Quality', definition: 'The actual quality (signal, wear) of the measurement.' })
  const mKnown = b.boolean(measurement, 'Quality known to app', { definition: 'The watch reports the quality with the measurement, so the app can pass it on.' })
  const mOnPhone = b.boolean(measurement, 'On phone', { definition: 'The app has fetched the measurement from the watch.' })
  const mPhoneValue = b.variable(measurement, 'Value on phone', { ...bpm })
  const mPhoneTime = b.variable(measurement, 'Time on phone', { ...stamp })
  const mRecValue = b.variable(measurement, 'Recorded value', { ...bpm, definition: 'The value the platform stores and shows.' })
  const mRecTime = b.variable(measurement, 'Recorded time', { ...stamp, definition: 'The time the platform stores and shows.' })
  const mShownQ = b.variable(measurement, 'Quality shown', { states: ['good', 'poor'], enumType: 'Quality', definition: 'The quality the platform shows with the measurement.' })
  const mReached = b.boolean(measurement, 'Reached platform', { definition: 'The platform has stored the measurement.' })
  const mOverdue = b.boolean(measurement, 'Overdue', { definition: 'The time within which the clinical use needs the measurement on the dashboard has passed.' })
  const mLost = b.boolean(measurement, 'Lost', { definition: 'The measurement no longer exists on the watch, and is not on the phone.' })
  const mAccess = b.boolean(measurement, 'Accessible', { definition: 'The clinician can retrieve the stored measurement.' })
  // threshold
  const tSet = b.variable(threshold, 'Upper bound set', { ...bpm, definition: 'The upper bound the doctor set.' })
  const tSetLo = b.variable(threshold, 'Lower bound set', { ...bpm, definition: 'The lower bound the doctor set.' })
  const tApplied = b.variable(threshold, 'Upper bound applied', { ...bpm, definition: 'The upper bound the solution actually uses to flag measurements.' })
  const tAppliedLo = b.variable(threshold, 'Lower bound applied', { ...bpm, definition: 'The lower bound the solution actually uses to flag measurements.' })
  const tValid = b.variable(threshold, 'Valid for', { states: ['rest', 'exercise'], enumType: 'Activity', definition: 'The activity the doctor meant the bounds for.' })
  const pending = (t: string): Expr => or(ne(variable(tApplied, t), variable(tSet, t)), ne(variable(tAppliedLo, t), variable(tSetLo, t)))
  for (const v of [mTaken, mRecTime, mPhoneTime]) b.update((p) => updateItem(p, v, { symbolicType: 'Timestamp' }))

  // named conditions, defined once (Domain model → Definitions)
  const D = (title: string, description: string, params: [string, Id<'entity'>][], body: Expr) => {
    const id = b.definition(title, { description, params: params.map(([name, entity]) => ({ name, entity })), body })
    return (...args: string[]): Expr => ({ k: 'call', def: id, args })
  }
  const from = (m: string, p: string) => is(vTakenFrom, 'true', m, p)
  const exceeds = D('is outside its bounds', 'The actual heart rate of patient p is outside the bounds (below the lower or above the upper) of a threshold that the doctor set for p.', [['p', patient]], some('t', threshold, and(is(vApplies, 'true', 't', 'p'), or(gt(variable(pHr, 'p'), variable(tSet, 't')), lt(variable(pHr, 'p'), variable(tSetLo, 't'))))))
  const hasGap = D('has missing measurements', 'Some measurement taken from patient p is lost for good.', [['p', patient]], some('m', measurement, and(from('m', 'p'), is(mLost, 'true', 'm'))))
  const behind = D('is behind', 'Some measurement taken from patient p is overdue and has not arrived, but may still be fetched.', [['p', patient]], some('m', measurement, and(from('m', 'p'), is(mOverdue, 'true', 'm'), is(mReached, 'false', 'm'), is(mLost, 'false', 'm'))))

  const sparse = D('is sampled too sparsely', 'The watch worn by patient p measures less often than the care plan requires.', [['p', patient]], some('d', device, and(is(vWorn, 'true', 'd', 'p'), gt(variable(dSampling, 'd'), variable(pRequired, 'p')))))
  const poorShown = D('has poor data shown as good', 'A measurement of patient p reached the platform, was of poor quality, and is shown as good.', [['p', patient]], some('m', measurement, and(from('m', 'p'), is(mReached, 'true', 'm'), is(mQuality, 'poor', 'm'), is(mShownQ, 'good', 'm'))))
  const outOfScope = D('has data outside the scope of its threshold', 'A measurement of patient p was taken in another activity than the one a threshold of p is valid for.', [['p', patient]], some('m', measurement, some('t', threshold, and(from('m', 'p'), is(vApplies, 'true', 't', 'p'), is(mReached, 'true', 'm'), ne(variable(mDuring, 'm'), variable(tValid, 't'))))))
  const problem = D('has a data problem', 'The data of patient p has a gap, is behind, is sampled too sparsely, has poor data shown as good, or is outside the scope of its threshold.', [['p', patient]], or(hasGap('p'), behind('p'), sparse('p'), poorShown('p'), outOfScope('p')))

  /* ---- hazard conditions */
  const mark = (p: string) => is(pMarked, 'true', p)
  const anyX = (f: (x: string) => Expr) => or(some('x', party, f('x')), some('x', clinician, f('x')))
  const hc: [Id<'hazard'>, Expr][] = [
    [H11, some('m', measurement, some('p', patient, and(is(vRecFor, 'true', 'm', 'p'), is(vTakenFrom, 'false', 'm', 'p'))))],
    [H12, some('m', measurement, and(is(mReached, 'true', 'm'), ne(variable(mRecTime, 'm'), variable(mTaken, 'm'))))],
    [H13, some('m', measurement, and(is(mReached, 'true', 'm'), ne(variable(mRecValue, 'm'), variable(mValue, 'm'))))],
    [H14, some('t', threshold, pending('t'))],
    [H15, some('p', patient, not(iff(is(pAlert, 'true', 'p'), exceeds('p'))))],
    [H21, some('p', patient, and(mark('p'), hasGap('p')))],
    [H22, some('p', patient, and(mark('p'), sparse('p')))],
    [H23, some('p', patient, poorShown('p'))],
    [H24, some('p', patient, and(mark('p'), outOfScope('p')))],
    [H25, some('p', patient, and(mark('p'), behind('p')))],
    [H31, some('m', measurement, and(is(mLost, 'true', 'm'), is(mReached, 'false', 'm')))],
    [H32, some('p', patient, some('m', measurement, some('n', measurement, and(from('m', 'p'), from('n', 'p'), is(mReached, 'true', 'm'), is(mReached, 'false', 'n'), or(is(mOverdue, 'true', 'n'), is(mLost, 'true', 'n'))))))],
    [H33, some('p', patient, behind('p'))],
    [H34, some('m', measurement, and(is(mReached, 'true', 'm'), is(mAccess, 'false', 'm')))],
    [H41, anyX((x) => some('p', patient, and(is(vAccessed, 'true', x, 'p'), is(xAuth, 'false', x))))],
    [H42, some('c', clinician, some('p', patient, and(is(vAccessed, 'true', 'c', 'p'), is(vResp, 'false', 'c', 'p'))))],
    [H43, anyX((x) => gt(variable(xDetail, x), variable(xPermitted, x)))],
    [H44, anyX((x) => some('p', patient, and(is(vAccessed, 'true', x, 'p'), is(pAuth, 'false', 'p'))))],
    [H45, some('p', patient, and(is(pShown, 'true', 'p'), isNot(pPhone, 'unlocked, patient present', 'p')))],
    [H51, some('p', patient, gt(variable(pSetup, 'p'), variable(pSetupOk, 'p')))],
    [H52, some('c', clinician, gt(variable(cResp, 'c'), variable(cRespOk, 'c')))],
    [H53, some('p', patient, gt(variable(pWeekly, 'p'), variable(pWeeklyOk, 'p')))],
    [H54, some('c', clinician, gt(variable(cInterp, 'c'), variable(cInterpOk, 'c')))],
    [H55, some('c', clinician, gt(variable(cDisturb, 'c'), variable(cDisturbOk, 'c')))],
  ]
  for (const [h, when] of hc) b.set(h, { when })
  const whenOf = (h: Id<'hazard'>) => hc.find(([x]) => x === h)![1]
  for (const [h, kids] of [[H1, [H11, H12, H13, H14, H15]], [H2, [H21, H22, H23, H24, H25]], [H3, [H31, H32, H33, H34]], [H4, [H41, H42, H43, H44, H45]], [H5, [H51, H52, H53, H54, H55]]] as const) b.set(h, { when: or(...kids.map(whenOf)) })

  /* ---- control structure */
  const doctor = b.node('Clinician', 'controller', { entities: [clinician], description: 'Doctor or care team member. Sets thresholds and reviews the dashboard.' })
  const ecare = b.node('e-Care platform and dashboard', 'controller', { entities: [threshold], description: 'Operated by a third party (Comarch). Its internals are outside the analysis (assumption 2.8); what matters is how the solution uses it: what it is sent, what it is configured with and what it shows.' })
  const app = b.node('Monitoring app', 'controller', { description: 'Runs on the patient\'s phone (possibly their own, shared or outdated; assumption 2.3). Collects measurements from the watch and uploads them.' })
  const pat = b.node('Patient', 'controller', { entities: [patient], description: 'Wears the watch, pairs it and uses the app.' })
  const pw = b.node('Patient and watch', 'process', { entities: [patient, device, measurement], description: 'The monitored patient state and the wearable (Garmin; firmware and BLE are not ours, assumption 2.4).' })
  const ehr = b.node('Hospital EHR', 'external', { description: 'Hospital systems, outside the analysis (assumption 2.9).' })

  const dp = (name: string, spec: Parameters<typeof typeSpec>[0]) => ({ ...typeSpec({ ...spec, states: spec?.states ?? [] }), name })
  const caThr = b.ca('Set thresholds', doctor, ecare, { actuator: 'Dashboard', duration: 'instantaneous', notApplicable: [{ guide: 'not-provided', reason: 'A patient without a threshold has nothing to exceed: the hazards are stated relative to the thresholds that exist. That none is set must be shown to the doctor (see the requirement under H1.5).' }] })
  const caCfg = b.ca('Send monitoring configuration', ecare, app, { actuator: 'e-Care ↔ app interface', duration: 'instantaneous', description: 'Thresholds and the monitoring plan, sent to the app.' })
  const caPair = b.ca('Pair watch and enrol', pat, app, { actuator: 'App', duration: 'instantaneous', params: [dp('effort', { type: 'range', unit: 'min', min: 0, max: 600, rangeType: 'Minutes' })], description: 'The effort is the time the patient needs.' })
  const caWear = b.ca('Wear watch', pat, pw, { actuator: 'Wrist', duration: 'continuous', description: 'Keep the watch on, charged and in range of the phone. The effort is the time per week this takes.', params: [dp('effort', { type: 'range', unit: 'min', min: 0, max: 600, rangeType: 'Minutes' })] })
  const caSync = b.ca('Request measurements from watch', app, pw, { actuator: 'BLE', duration: 'instantaneous' })
  const caUpload = b.ca('Upload measurements', app, ecare, { actuator: 'Internet', duration: 'instantaneous', description: 'The measurements, with patient identity, time and quality, to the platform.' })
  const caShow = b.ca('Show patient data', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Shows a patient\'s measurements, trend and alert status to a clinician, at a level of detail.', params: [dp('detail', { type: 'enum', states: ['summary', 'measurements', 'raw data'], enumType: 'Detail level' }), dp('response', { type: 'range', unit: 's', min: 0, max: 3600, rangeType: 'Seconds' }), dp('interpretation', { type: 'range', unit: 's', min: 0, max: 3600, rangeType: 'Seconds' })] })
  const caFlag = b.ca('Flag threshold breach', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Marks a patient on the dashboard as outside the bounds of a threshold. A flag for review, not an emergency alarm.', params: [dp('disturbances', { type: 'range', unit: '', min: 0, max: 1000, rangeType: 'Per day' })] })
  const caWarn = b.ca('Show data warning', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Warns that a patient\'s data is incomplete, behind, sparsely sampled, of poor quality or outside the scope of its thresholds.' })
  const caReadings = b.ca('Show readings to patient', app, pat, { actuator: 'Phone screen and notifications', duration: 'instantaneous' })
  const fbMeas = b.feedback('Measurements', pw, app, { sensor: 'Garmin watch (BLE)' })
  const fbReceipt = b.feedback('Upload receipt', ecare, app, { sensor: 'Internet' })
  const fbStatus = b.feedback('Device and sync status', app, ecare, { sensor: 'Internet' })
  const fbThr = b.feedback('Threshold confirmation', ecare, doctor, { sensor: 'Dashboard' })
  const infoEhr = b.information('Patient identity and care plan', ehr, ecare, { description: 'The hospital-side part of the EHR ↔ e-Care interface (enrolment, identity, care plan).' })

  b.signal(fbMeas, mValue); b.signal(fbMeas, mTaken); b.signal(fbMeas, vTakenBy); b.signal(fbMeas, dState); b.signal(fbMeas, mQuality); b.signal(fbMeas, mDuring); b.signal(fbMeas, dSampling)
  b.signal(fbMeas, vTakenFrom, { description: 'The watch cannot sense whose body it measures: this signal can be wrong whenever someone else wears it.' })
  b.signal(fbReceipt, mReached)
  b.signal(fbStatus, dState); b.signal(fbStatus, mOnPhone)
  b.signal(fbThr, tApplied); b.signal(fbThr, tAppliedLo)
  b.signal(infoEhr, pAuth); b.signal(infoEhr, vResp); b.signal(infoEhr, pRequired); b.signal(infoEhr, xAuth); b.signal(infoEhr, xPermitted)

  /* ---- operations */
  const M = 'measurement', D_ = 'device', P = 'patient', C = 'clinician', T = 'threshold', X = 'party'
  const op = (title: string, params: { name: string; entity: Id<'entity'> | ''; data?: ReturnType<typeof typeSpec> }[], pre: Expr | null, post: Expr[], spontaneous = false) =>
    b.operation(title, { params: params as never, pre, post, spontaneous })
  const mP = { name: M, entity: measurement }, dP = { name: D_, entity: device }, pP = { name: P, entity: patient }, cP = { name: C, entity: clinician }, tP = { name: T, entity: threshold }, xP = { name: X, entity: party }
  const valP = (name: string, spec: Parameters<typeof typeSpec>[0]) => ({ name, entity: '' as const, data: typeSpec({ ...spec, states: spec?.states ?? [] }) })
  const secP = (name: string) => valP(name, { type: 'range', unit: 's', min: 0, max: 3600, rangeType: 'Seconds' })
  const minP = (name: string) => valP(name, { type: 'range', unit: 'min', min: 0, max: 600, rangeType: 'Minutes' })
  const hrP = (name: string) => valP(name, { type: 'range', unit: 'bpm', min: 0, max: 250, rangeType: 'Heart rate' })
  const actP = valP('activity', { type: 'enum', states: ['rest', 'exercise'], enumType: 'Activity' })
  const T_ = (v: Id<'variable'>, ...at: string[]) => eq(primed(v, ...at), val('true'))
  const F_ = (v: Id<'variable'>, ...at: string[]) => eq(primed(v, ...at), val('false'))
  const opSet = op('Set threshold', [tP, pP, hrP('upper'), hrP('lower'), actP], none('x', patient, is(vApplies, 'true', T, 'x')), [T_(vApplies, T, P), eq(primed(tSet, T), param('upper')), eq(primed(tSetLo, T), param('lower')), eq(primed(tValid, T), param('activity'))])
  const opCfg = op('Configure monitoring', [tP, pP], is(vApplies, 'true', T, P), [eq(primed(tApplied, T), variable(tSet, T)), eq(primed(tAppliedLo, T), variable(tSetLo, T))])
  const opPair = op('Pair watch and enrol', [dP, pP, minP('effort')], null, [T_(vPaired, D_, P), T_(pAuth, P), eq(primed(pSetup, P), param('effort'))])
  const opWear = op('Put on watch', [dP, pP, minP('effort')], is(dState, 'not worn', D_), [T_(vWorn, D_, P), eq(primed(dState, D_), val('worn and working')), eq(primed(pWeekly, P), param('effort'))])
  const opSync = op('Fetch measurement', [mP, dP], and(is(vTakenBy, 'true', M, D_), is(mLost, 'false', M)), [T_(mOnPhone, M), eq(primed(mPhoneValue, M), variable(mValue, M)), eq(primed(mPhoneTime, M), variable(mTaken, M))])
  const opUpload = op('Record measurement', [mP, dP, pP], and(is(mOnPhone, 'true', M), is(vTakenBy, 'true', M, D_), is(vPaired, 'true', D_, P)), [
    T_(vRecFor, M, P),
    eq(primed(mRecValue, M), variable(mPhoneValue, M)),
    eq(primed(mRecTime, M), variable(mPhoneTime, M)),
    eq(primed(mShownQ, M), ite(is(mKnown, 'true', M), variable(mQuality, M), val('good'))),
    T_(mReached, M), T_(mAccess, M),
  ])
  const opShow = op('Show patient data to clinician', [cP, pP, valP('detail', { type: 'enum', states: ['summary', 'measurements', 'raw data'], enumType: 'Detail level' }), secP('response'), secP('interpretation')], null, [
    T_(vAccessed, C, P), eq(primed(xDetail, C), param('detail')), eq(primed(cResp, C), param('response')), eq(primed(cInterp, C), param('interpretation')),
  ])
  const opFlag = op('Flag patient', [pP, cP, valP('disturbances', { type: 'range', unit: '', min: 0, max: 1000, rangeType: 'Per day' })], null, [T_(pAlert, P), eq(primed(cDisturb, C), param('disturbances'))])
  const opWarn = op('Warn about data', [pP], null, [F_(pMarked, P)])
  const opReadings = op('Display readings', [pP], null, [T_(pShown, P)])
  op('Take measurement', [mP, dP, xP, hrP('value'), valP('time', { type: 'symbolic', symbolicType: 'Timestamp' }), valP('quality', { type: 'enum', states: ['good', 'poor'], enumType: 'Quality' }), valP('flagged', { type: 'boolean' }), actP], and(is(vWorn, 'true', D_, X), is(dState, 'worn and working', D_)), [
    T_(vTakenBy, M, D_), T_(vTakenFrom, M, X), eq(primed(mValue, M), param('value')), eq(primed(mTaken, M), param('time')), eq(primed(mQuality, M), param('quality')), eq(primed(mKnown, M), param('flagged')), eq(primed(mDuring, M), param('activity')),
  ], true)
  op('Watch is taken off', [dP, xP], and(is(vWorn, 'true', D_, X), is(dState, 'worn and working', D_)), [F_(vWorn, D_, X), eq(primed(dState, D_), val('not worn'))], true)
  op('Another person puts on the watch', [dP, xP], is(dState, 'not worn', D_), [T_(vWorn, D_, X), eq(primed(dState, D_), val('worn and working'))], true)
  op('Battery runs out', [dP], is(dState, 'worn and working', D_), [eq(primed(dState, D_), val('battery empty'))], true)
  op('Patient withdraws consent', [pP], is(pAuth, 'true', P), [F_(pAuth, P)], true)
  op('Phone copy is corrupted', [mP, hrP('garbled')], is(mOnPhone, 'true', M), [eq(primed(mPhoneValue, M), param('garbled'))], true)
  op('Phone clock drifts', [mP, valP('time', { type: 'symbolic', symbolicType: 'Timestamp' })], is(mOnPhone, 'true', M), [eq(primed(mPhoneTime, M), param('time'))], true)
  op('Delivery deadline passes', [mP, dP], and(is(vTakenBy, 'true', M, D_), is(mReached, 'false', M), is(mOverdue, 'false', M)), [T_(mOverdue, M)], true)
  op('Watch overwrites an unfetched measurement', [mP, dP], and(is(vTakenBy, 'true', M, D_), is(mOnPhone, 'false', M), is(mLost, 'false', M)), [T_(mLost, M)], true)
  op('Stored measurement becomes inaccessible', [mP], is(mAccess, 'true', M), [F_(mAccess, M)], true)
  op('Party gets at patient data directly', [xP, pP], null, [T_(vAccessed, X, P)], true)
  op('Phone changes state', [pP, valP('state', { type: 'enum', states: ['unlocked, patient present', 'locked', 'used by someone else'], enumType: 'Phone state' })], null, [eq(primed(pPhone, P), param('state'))], true)
  op('Screen is cleared', [pP], is(pShown, 'true', P), [F_(pShown, P)], true)
  for (const [ca, o] of [[caThr, opSet], [caCfg, opCfg], [caPair, opPair], [caWear, opWear], [caSync, opSync], [caUpload, opUpload], [caShow, opShow], [caFlag, opFlag], [caWarn, opWarn], [caReadings, opReadings]] as const) b.set(ca, { operation: o })

  /* ---- UCAs. Every context is a condition over the domain model; what the action carries (the level of detail) is an argument condition. */
  const ex = (...body: Expr[]) => and(...body)
  const onPhone = (m: string) => is(mOnPhone, 'true', m)
  const reached = (m: string) => is(mReached, 'true', m)
  const notReached = (m: string) => is(mReached, 'false', m)
  const alive = (m: string) => is(mLost, 'false', m)
  // Upload measurements (the collection itself)
  const u11 = b.uca(caUpload, 'not-provided', { hazards: [H31, H32], when: some('m', measurement, some('d', device, some('p', patient, and(onPhone('m'), notReached('m'), is(vTakenBy, 'true', 'm', 'd'), is(vPaired, 'true', 'd', 'p'), from('m', 'p'), is(pAuth, 'true', 'p'), none('n', measurement, and(from('n', 'p'), notReached('n'), or(is(mLost, 'true', 'n'), is(mOverdue, 'true', 'n')))), none('t', threshold, and(is(vApplies, 'true', 't', 'p'), ne(variable(mDuring, 'm'), variable(tValid, 't')))), eq(variable(mPhoneValue, 'm'), variable(mValue, 'm')), eq(variable(mPhoneTime, 'm'), variable(mTaken, 'm')), not(and(is(mQuality, 'poor', 'm'), is(mKnown, 'false', 'm'))))))), constraint: 'The app must upload every correct measurement of an authorised patient, retrying until the platform has confirmed it' })
  const u12 = b.uca(caUpload, 'provided', { hazards: [H11], when: some('m', measurement, some('d', device, some('p', patient, and(onPhone('m'), is(vTakenBy, 'true', 'm', 'd'), is(vPaired, 'true', 'd', 'p'), is(vTakenFrom, 'false', 'm', 'p'))))), constraint: 'The app must upload a measurement only for the patient it was taken from, or ask when it is unsure who wears the watch' })
  const u13 = b.uca(caUpload, 'provided', { hazards: [H13], when: some('m', measurement, and(onPhone('m'), ne(variable(mPhoneValue, 'm'), variable(mValue, 'm')))), constraint: 'The app must upload values exactly as the watch reported them and must detect a changed copy' })
  const u14 = b.uca(caUpload, 'provided', { hazards: [H12], when: some('m', measurement, and(onPhone('m'), ne(variable(mPhoneTime, 'm'), variable(mTaken, 'm')))), constraint: 'The app must upload the time each measurement was taken, from a synchronised clock' })
  const u15 = b.uca(caUpload, 'provided', { hazards: [H15, H22], when: some('m', measurement, and(onPhone('m'), reached('m'))), constraint: 'The app must upload each measurement once and with a sequence number, so duplicates and gaps can be seen' })
  const u16 = b.uca(caUpload, 'provided', { hazards: [H23], when: some('m', measurement, and(onPhone('m'), is(mQuality, 'poor', 'm'), is(mKnown, 'false', 'm'))), constraint: 'The app must upload the quality of each measurement, and treat a measurement without a quality indication as unverified' })
  const u17 = b.uca(caUpload, 'provided', { hazards: [H44], when: some('m', measurement, some('p', patient, and(onPhone('m'), from('m', 'p'), is(pAuth, 'false', 'p')))), constraint: 'The app must not upload measurements of a patient who no longer authorised monitoring' })
  const u18 = b.uca(caUpload, 'too-early-late', { hazards: [H33, H25], when: some('m', measurement, and(onPhone('m'), notReached('m'), is(mOverdue, 'true', 'm'))), constraint: 'The app must upload within the maximum delay of the clinical use, and tell the clinician when it cannot' })
  const u19 = b.uca(caUpload, 'provided', { hazards: [H32], when: some('m', measurement, some('n', measurement, some('p', patient, and(onPhone('m'), notReached('m'), from('m', 'p'), from('n', 'p'), notReached('n'), or(is(mLost, 'true', 'n'), is(mOverdue, 'true', 'n')))))), constraint: 'The dashboard must show a patient\'s data as partial while measurements of that patient are lost or overdue' })
  const u20 = b.uca(caUpload, 'provided', { hazards: [H24], when: some('m', measurement, some('p', patient, some('t', threshold, and(onPhone('m'), from('m', 'p'), is(vApplies, 'true', 't', 'p'), ne(variable(mDuring, 'm'), variable(tValid, 't')))))), constraint: 'The app must upload the activity of each measurement, so that the dashboard can tell when it does not match the threshold' })
  // Send monitoring configuration
  const u21 = b.uca(caCfg, 'not-provided', { hazards: [H14], when: some('t', threshold, some('p', patient, and(is(vApplies, 'true', 't', 'p'), is(pAuth, 'true', 'p'), pending('t')))), constraint: 'e-Care must send every threshold change to the app until the app confirms it' })
  const u22 = b.uca(caCfg, 'provided', { hazards: [H44], when: some('t', threshold, some('p', patient, and(is(vApplies, 'true', 't', 'p'), is(pAuth, 'false', 'p')))), constraint: 'e-Care must not configure the app of a patient who does not authorise monitoring' })
  const u23 = b.uca(caCfg, 'too-early-late', { hazards: [H14, H33], when: some('t', threshold, some('p', patient, and(is(vApplies, 'true', 't', 'p'), is(pAuth, 'true', 'p'), pending('t')))), constraint: 'A changed threshold must reach the app of a monitored patient within the time the clinical use allows' })
  // Set thresholds (doctor)
  const u31 = b.uca(caThr, 'provided', { hazards: [H14, H42], when: some('c', clinician, some('p', patient, is(vResp, 'false', 'c', 'p'))), constraint: 'The dashboard must let a clinician set thresholds only for patients they are responsible for' })
  const u33 = b.uca(caThr, 'provided', { hazards: [H14, H15, H24], when: some('t', threshold, some('p', patient, is(vApplies, 'false', 't', 'p'))), constraint: 'A new or changed threshold must be shown as pending until the app confirmed it, with the bounds in force and the activity they are valid for' })
  // Show patient data
  const u41 = b.uca(caShow, 'provided', { hazards: [H42], when: some('c', clinician, some('p', patient, is(vResp, 'false', 'c', 'p'))), constraint: 'The dashboard must show a patient\'s data only to clinicians responsible for that patient' })
  const u42 = b.uca(caShow, 'provided', { hazards: [H44], when: some('p', patient, is(pAuth, 'false', 'p')), constraint: 'The dashboard must not show data of a patient who no longer authorised monitoring' })
  const u43 = b.uca(caShow, 'provided', { hazards: [H11], when: some('m', measurement, some('p', patient, and(is(vRecFor, 'true', 'm', 'p'), is(vTakenFrom, 'false', 'm', 'p')))), constraint: 'The dashboard must show each measurement under the patient it is recorded for, which must be the patient it was taken from' })
  const u44 = b.uca(caShow, 'provided', { hazards: [H43], when: some('c', clinician, is(xPermitted, 'summary', 'c')), argsWhen: ne(param('detail'), val('summary')), constraint: 'The dashboard must show only the level of detail the clinician\'s role permits' })
  const u44b = b.uca(caShow, 'provided', { hazards: [H43], when: some('c', clinician, is(xPermitted, 'measurements', 'c')), argsWhen: eq(param('detail'), val('raw data')), constraint: 'The dashboard must show raw data only to a clinician whose role permits it' })
  const u45 = b.uca(caShow, 'not-provided', { hazards: [H31, H34], when: some('c', clinician, some('p', patient, some('m', measurement, and(is(vResp, 'true', 'c', 'p'), is(pAuth, 'true', 'p'), is(xAuth, 'true', 'c'), from('m', 'p'), reached('m'), is(vAccessed, 'false', 'c', 'p'))))), constraint: 'A responsible clinician must always be able to see the data of their patients' })
  const u48 = b.uca(caShow, 'provided', { hazards: [H52], when: some('c', clinician, le(variable(cResp, 'c'), variable(cRespOk, 'c'))), argsWhen: gt(param('response'), num(3, 's')), constraint: 'The dashboard must show requested data within the response time the clinician accepts (3 s)' })
  const u49 = b.uca(caShow, 'provided', { hazards: [H54], when: some('c', clinician, le(variable(cInterp, 'c'), variable(cInterpOk, 'c'))), argsWhen: gt(param('interpretation'), num(60, 's')), constraint: 'The dashboard must present data so that a clinician can interpret it within the time they accept (60 s)' })
  const u47 = b.uca(caShow, 'provided', { hazards: [H41], when: some('c', clinician, is(xAuth, 'false', 'c')), constraint: 'The dashboard must show data only to a clinician with a valid account' })
  // Flag threshold breach
  const u51 = b.uca(caFlag, 'not-provided', { hazards: [H15], when: some('p', patient, and(exceeds('p'), is(pAlert, 'false', 'p'))), constraint: 'A patient outside the bounds set by the doctor must be flagged' })
  const u52 = b.uca(caFlag, 'provided', { hazards: [H15, H55], when: some('p', patient, not(exceeds('p'))), constraint: 'A patient must be flagged only when outside the bounds set by the doctor' })
  const u53 = b.uca(caFlag, 'too-early-late', { hazards: [H15, H33], when: some('p', patient, some('m', measurement, and(exceeds('p'), is(pAlert, 'false', 'p'), from('m', 'p'), reached('m')))), constraint: 'A flag must be raised as soon as the measurement outside the bounds has been stored' })
  const u54 = b.uca(caFlag, 'provided', { hazards: [H55], when: some('c', clinician, le(variable(cDisturb, 'c'), variable(cDisturbOk, 'c'))), argsWhen: gt(param('disturbances'), num(5)), constraint: 'The solution must not call for a clinician\'s attention more than five times a day' })
  // Show data warning (the dashboard says when the data is not what it seems)
  const u61 = b.uca(caWarn, 'not-provided', { hazards: [H21], when: some('p', patient, and(mark('p'), hasGap('p'))), constraint: 'The dashboard must warn when measurements of a patient are permanently missing' })
  const u62 = b.uca(caWarn, 'not-provided', { hazards: [H22], when: some('p', patient, and(mark('p'), sparse('p'))), constraint: 'The dashboard must warn when the watch samples less often than the care plan requires' })
  const u63 = b.uca(caWarn, 'not-provided', { hazards: [H23], when: some('p', patient, and(mark('p'), poorShown('p'))), constraint: 'The dashboard must show the quality of every measurement, and warn about measurements of poor or unknown quality' })
  const u64 = b.uca(caWarn, 'not-provided', { hazards: [H24], when: some('p', patient, and(mark('p'), outOfScope('p'))), constraint: 'The dashboard must warn when a measurement was taken in another activity than its threshold is valid for' })
  const u65 = b.uca(caWarn, 'not-provided', { hazards: [H25], when: some('p', patient, and(mark('p'), behind('p'))), constraint: 'The dashboard must warn when measurements that should have arrived are missing' })
  const u66 = b.uca(caWarn, 'provided', { hazards: [H55], when: some('p', patient, not(problem('p'))), constraint: 'The dashboard must warn only about real problems with the data, to keep warnings credible' })
  // Wear watch, pair watch (patient)
  const u71 = b.uca(caWear, 'not-provided', { hazards: [H31, H21], when: some('d', device, some('p', patient, and(is(vPaired, 'true', 'd', 'p'), isNot(dState, 'worn and working', 'd'), le(variable(dSampling, 'd'), variable(pRequired, 'p'))))), constraint: 'The solution must notice that the watch is not worn, empty or out of range and tell the patient and the clinician' })
  const u73 = b.uca(caWear, 'stopped-too-soon', { hazards: [H21, H53], when: some('d', device, some('p', patient, and(is(vWorn, 'true', 'd', 'p'), is(pAuth, 'true', 'p')))), constraint: 'Charging and wearing must be designed so that the patient can keep the gap short, and gaps must be visible' })
  const u74 = b.uca(caWear, 'provided', { hazards: [H22], when: some('d', device, some('p', patient, and(is(dState, 'not worn', 'd'), mark('p'), gt(variable(dSampling, 'd'), variable(pRequired, 'p'))))), constraint: 'A watch that samples less often than the care plan requires must not be given to the patient, or the shortfall must be shown' })
  const u75 = b.uca(caWear, 'provided', { hazards: [H53], when: some('d', device, is(dState, 'not worn', 'd')), argsWhen: gt(param('effort'), num(30, 'min')), constraint: 'Wearing and charging must not take more than 30 minutes per week' })
  const u81 = b.uca(caPair, 'provided', { hazards: [H11], when: some('d', device, some('p', patient, some('x', party, and(is(vWorn, 'true', 'd', 'x'), is(vWorn, 'false', 'd', 'p'))))), constraint: 'Pairing must tie the watch to the patient who wears it and show who it is paired to' })
  const u82 = b.uca(caPair, 'not-provided', { hazards: [H51], when: some('p', patient, some('d', device, and(is(pAuth, 'true', 'p'), is(vWorn, 'true', 'd', 'p'), is(vPaired, 'false', 'd', 'p')))), constraint: 'Pairing must be completable by the patient alone' })
  // Request measurements from watch (app), show readings
  const u83 = b.uca(caPair, 'provided', { hazards: [H51], when: some('p', patient, le(variable(pSetup, 'p'), variable(pSetupOk, 'p'))), argsWhen: gt(param('effort'), num(15, 'min')), constraint: 'Pairing and enrolment must take the patient no more than 15 minutes' })
  const u91 = b.uca(caSync, 'not-provided', { hazards: [H31, H32], when: some('m', measurement, some('d', device, and(is(vTakenBy, 'true', 'm', 'd'), not(onPhone('m')), alive('m')))), constraint: 'The app must fetch measurements from the watch regularly, also in the background' })
  const u92 = b.uca(caSync, 'too-early-late', { hazards: [H31], when: some('m', measurement, some('d', device, and(is(vTakenBy, 'true', 'm', 'd'), not(onPhone('m')), alive('m'), is(mOverdue, 'true', 'm')))), constraint: 'The app must fetch before the watch overwrites unfetched data' })
  const u93 = b.uca(caReadings, 'provided', { hazards: [H45], when: some('p', patient, isNot(pPhone, 'unlocked, patient present', 'p')), constraint: 'The app must show readings only after the phone is unlocked and must not put readings into notifications' })

  // a controller's process model covers every world variable its UCA contexts mention
  for (const u of itemsOfKind(b.project, 'uca')) {
    const node = (b.project.items[u.ca] as { from: Id<'node'> }).from
    for (const v of varsOf(u.when, b.project)) b.belief(node, v)
    for (const v of varsOf(u.argsWhen, b.project)) void v
  }

  /* ---- loss scenarios: one per UCA (why it occurs), and how an action fails on the way */
  const sc = (u: Id<'uca'>, title: string, cause: 'controller-failure' | 'control-algorithm' | 'process-model' | 'feedback' | 'other-controller', element: Id<'node'>, adversarial = false) => b.scenario(u, title, { cause, element, adversarial })
  const s11 = sc(u11, 'The phone operating system suspends the app in the background (battery saving) and the sync is not triggered; the app believes there is nothing to upload', 'controller-failure', app)
  const s12 = sc(u12, 'The phone or watch is shared or handed over (a relative wears the watch); the watch cannot sense whose body it measures, so the app attributes every measurement to the paired patient', 'process-model', app)
  const s13 = sc(u13, 'A watch firmware update changes the metric (a different sampling window or unit) while the app mapping stays the same, or the copy on the phone is corrupted; values look valid but mean something else', 'feedback', app)
  const s13b = sc(u13, 'An adversary with the patient\'s phone, or a stolen app token, uploads fabricated or altered measurements; the watch does not sign measurements end to end (assumption 2.4), so the platform cannot tell', 'other-controller', app, true)
  const s14 = sc(u14, 'The watch keeps its own clock and the app stamps a measurement with the time it fetched it, after a sync backlog or a time-zone change', 'feedback', app)
  const s15 = sc(u15, 'A sync that was interrupted is repeated from the start, and the app has no sequence number to recognise measurements the platform already has', 'control-algorithm', app)
  const s16 = sc(u16, 'The watch gives no quality indication for some measurements (not worn, loose strap); the app treats a measurement without indication as good', 'process-model', app)
  const s17 = sc(u17, 'The patient withdrew consent on the platform side, but the app has no process model of it and keeps uploading in the background', 'process-model', app)
  const s18 = sc(u18, 'The phone is offline for a day (no mobile data, airplane mode); the app has no way to tell the clinician, and uploads a backlog when it is online again', 'feedback', app)
  const s21 = sc(u21, 'The doctor changes a threshold; the platform accepts it but the push to the app is lost while the phone is offline, and nothing confirms to the platform or the doctor that the app has not applied it', 'process-model', ecare)
  const s22 = sc(u22, 'The platform keeps the configuration job of a patient who withdrew consent, because the withdrawal and the care plan live in different systems (EHR and e-Care)', 'process-model', ecare)
  const s23 = sc(u23, 'Configuration is pushed only when the app next connects, which for a rarely opened app can be days', 'control-algorithm', ecare)
  const s31 = sc(u31, 'The doctor\'s role grants access to all patients of the department, so thresholds can be set for a patient someone else is responsible for', 'control-algorithm', ecare)
  const s41 = sc(u41, 'A clinician account is shared or compromised (phished credentials); the responsibility list is not checked on each view', 'process-model', ecare, true)
  const s42 = sc(u42, 'Consent is withdrawn on the phone, but the dashboard keeps showing the stored data and does not know about the withdrawal', 'process-model', ecare)
  const s43 = sc(u43, 'Measurements of two patients sharing one phone are recorded under the patient of the logged-in account, and the dashboard trusts the recorded patient', 'process-model', ecare)
  const s44 = sc(u44, 'The dashboard has one view for all roles and a client-side filter hides the raw data; the clinician with a summary role requests it by changing the request', 'control-algorithm', ecare, true)
  const s45 = sc(u45, 'The dashboard asks for the stored data and the request times out; it shows an empty page instead of an error', 'feedback', ecare)
  const s48 = sc(u48, 'The dashboard computes the overview of all patients on every page load, so it responds slowly when many patients have much data', 'control-algorithm', ecare)
  const s49 = sc(u49, 'The dashboard shows raw measurements and several units and views at once; the clinician has to find what matters in a long list', 'control-algorithm', ecare)
  const s44b = sc(u44b, 'The dashboard has one view for all roles and the level of detail is a client-side switch; the clinician with the measurements role switches to raw data', 'control-algorithm', ecare, true)
  const s33 = sc(u33, 'The doctor changes a bound, sees "saved", and assumes it is in force; the dashboard does not show that the app has not applied it yet', 'feedback', doctor)
  const s54 = sc(u54, 'Every measurement outside the bounds sends its own flag, so one restless night produces dozens of flags a day', 'control-algorithm', ecare)
  const s74 = sc(u74, 'The watch lowers its sampling rate to save battery when the patient is inactive; nobody compares the achieved rate with the care plan', 'feedback', app)
  const s75 = sc(u75, 'The watch must be charged every day and the patient must re-pair it after each update', 'feedback', app)
  const s83 = sc(u83, 'Pairing needs an account, a hospital code and a BLE bond; the patient needs help and the pairing takes an hour', 'feedback', app)
  const s19 = sc(u19, 'A measurement arrives while earlier measurements of the same patient are still missing; the dashboard shows what it has and does not say that data is missing', 'process-model', ecare)
  const s20 = sc(u20, 'The activity of a measurement (rest or exercise) is not part of the upload, so the dashboard cannot compare it with the activity a threshold is valid for', 'control-algorithm', app)
  const s47 = sc(u47, 'A clinician left the hospital but the account is not removed from the platform, because the hospital identity provider and the platform are not synchronised (assumption 2.9)', 'process-model', ecare, true)
  const s51 = sc(u51, 'The platform evaluates bounds on batches or on averages, so a short excursion inside a batch is smoothed away; or default bounds are used', 'control-algorithm', ecare)
  const s52 = sc(u52, 'A measurement of poor quality (loose strap, movement) falls outside the bounds and is flagged, although the patient is fine', 'process-model', ecare)
  const s53 = sc(u53, 'A late backlog is evaluated in the order it arrives, and the flag waits behind the older measurements in the queue', 'control-algorithm', ecare)
  const s61 = sc(u61, 'The dashboard shows only the data it has and has no notion of a measurement that is missing; gaps look like a patient with calm readings', 'process-model', ecare)
  const s62 = sc(u62, 'The watch lowers its sampling to save battery; the platform knows neither the actual nor the required sampling interval', 'feedback', ecare)
  const s63 = sc(u63, 'The platform stores value and time only; the quality indication does not survive the upload, so poor measurements look like good ones', 'control-algorithm', ecare)
  const s64 = sc(u64, 'The doctor set the bounds for rest, the patient exercises, and the dashboard does not know the activity of the measurement', 'process-model', ecare)
  const s65 = sc(u65, 'The dashboard shows the time of the last measurement in small print only; a backlog is not recognised as such', 'process-model', ecare)
  const s66 = sc(u66, 'Warnings are raised for every short gap (a night without watch), so clinicians learn to ignore them', 'control-algorithm', ecare)
  const s71 = sc(u71, 'The patient forgets to charge or put on the watch again, and the app cannot tell the difference between "not worn" and "no change in the readings"', 'feedback', app)
  const s72 = b.caScenario(caWear, [H11], 'A relative wears the watch for a day (to try it, or because the patient is in hospital) and the wearer is not detected', { cause: 'environment', element: caWear })
  const s73 = sc(u73, 'The watch must be charged daily and the patient takes it off for hours; nobody tells the patient that the gap matters', 'feedback', app)
  const s81 = sc(u81, 'Pairing is done by a relative or nurse with the patient\'s phone, who pairs the watch under the wrong account', 'process-model', app)
  const s82 = sc(u82, 'Pairing needs an account, a code from the hospital and a BLE pairing; the patient gives up half-way and nobody notices', 'feedback', app)
  const s91 = sc(u91, 'The BLE connection fails silently when the phone is out of range, and the app does not retry', 'controller-failure', app)
  const s92 = sc(u92, 'The watch holds a limited buffer; the app syncs once a day and the buffer is overwritten when the patient is active', 'process-model', app)
  const s93 = sc(u93, 'The app shows readings in notifications for convenience; on a shared or lost phone anyone can read them', 'control-algorithm', app)
  const sCa = b.caScenario(caUpload, [H13, H11, H41], 'The upload is intercepted or modified in transit (untrusted Wi-Fi, a weak TLS configuration, a rogue proxy), or sent to a spoofed endpoint', { cause: 'delivery', element: caUpload, adversarial: true })
  const sCb = b.caScenario(caFlag, [H15], 'The flag is shown on a dashboard page that the clinician does not open, or in a color that is not visible on the hospital screens', { cause: 'receiver', element: caFlag })
  const cs = (ca: Id<'ca'>, hazards: Id<'hazard'>[], title: string, cause: 'actuator' | 'controlled-process' | 'delivery' | 'receiver' | 'environment', adversarial = false) => b.caScenario(ca, hazards, title, { cause, element: ca, adversarial })
  const cThr = cs(caThr, [H14, H11], 'The doctor\'s entry is lost or corrupted between the browser and the platform (session timeout, a unit or decimal separator misread), and the dashboard still shows the old value', 'delivery')
  const cCfg = cs(caCfg, [H14], 'The push to the app is lost or delayed (phone offline, notification service down), or the app receives it and does not apply it', 'receiver')
  const cPair = cs(caPair, [H11, H51], 'The pairing code is typed wrong, expires, or the BLE bond fails; the patient ends up with a watch that is paired to nothing, or to an old account', 'receiver')
  const cSync = cs(caSync, [H31, H32], 'The request does not reach the watch (out of range, battery saving on the watch, BLE stack in a bad state), or the watch returns only part of its buffer', 'receiver')
  const cShow = cs(caShow, [H11, H44], 'The dashboard page is served from a cache or from an earlier session, so it shows data that is not the current patient\'s or that is no longer authorised', 'delivery')
  const cWarn = cs(caWarn, [H21, H25], 'The warning is rendered but hidden in a collapsed panel, or in a colour that is not visible on hospital screens', 'receiver')
  const cRead = cs(caReadings, [H45], 'The operating system shows notification content on the lock screen or on a paired smartwatch or car display', 'environment')
  b.requirement('Validate the entry (unit, range, lower below upper) and read the stored bounds back to the doctor after every save', cThr)
  b.requirement('Let the app confirm every configuration it applied, and show the doctor the bounds in force', cCfg)
  b.requirement('Pairing must verify the bond and the account with a test measurement, and tell the patient when it works', cPair)
  b.requirement('Make fetching resumable: ask for the buffer in parts and check that all of it arrived', cSync)
  b.requirement('Never cache patient data in the browser or on the platform edge; bind each page to the clinician\'s current session and consent', cShow)
  b.requirement('Show warnings at the top of the patient view, with more than colour', cWarn)
  b.requirement('Suppress notification content on the lock screen and on connected devices', cRead)
  b.set(s44b, { stride: ['Elevation of privilege', 'Information disclosure'] }); b.set(s13b, { stride: ['Spoofing', 'Tampering'] }); b.set(s41, { stride: ['Spoofing', 'Elevation of privilege'] }); b.set(s44, { stride: ['Elevation of privilege', 'Information disclosure'] })
  b.set(s47, { stride: ['Spoofing'] }); b.set(sCa, { stride: ['Tampering', 'Information disclosure'] })

  /* ---- requirements / mitigations (starter set, from the scenarios) */
  const rq = (text: string, ...src: Id<'scenario'>[]) => b.requirement(text, src.length === 1 ? src[0] : src)
  rq('Use background sync that survives battery saving; detect a sync that did not run and tell the patient to open the app', s11, s91)
  rq('Bind the watch to one patient at pairing; ask the patient on every sync period whether they are still the wearer, and mark measurements for which that is unknown; the dashboard shows the patient the watch was paired to at the time of the measurement', s12, s43, s72, s81)
  rq('Record the metric, unit and firmware version with each measurement and refuse data from a firmware version the mapping does not know; keep a checksum of every measurement from the watch to the platform', s13)
  rq('Authenticate the app and the patient on the platform; sign uploads in the app and check them on the platform', s13b)
  rq('Upload the time a measurement was taken (from the watch, with an offset to the phone clock at sync) and the time it was fetched, both visible on the dashboard', s14)
  rq('Give each measurement a sequence number per device; the platform stores it once and shows gaps', s15, s61)
  rq('Record the quality of each measurement and pass it on; treat a missing indication as "unknown quality" and show it', s16, s63)
  rq('Let the app know the consent state of the patient, and stop uploading when consent is withdrawn; the platform deletes or locks the data', s17, s22, s42)
  rq('Show the time of the latest measurement and a "no data since" banner on the dashboard', s18, s65)
  rq('Let the app confirm every configuration it applied; the platform shows a threshold as pending until confirmed', s21, s23)
  rq('Check the clinician\'s responsibility for the patient on every view and every threshold change, with a role-based level of detail enforced on the server', s31, s41, s44)
  b.requirement('Show a "no threshold set" state for a monitored patient without a threshold', H15)
  rq('Show a visible error and never an empty page when stored data cannot be loaded', s45)
  rq('Show the "saved, pending until the app confirms" state for a threshold, and a visible difference between set and applied bounds', s33)
  rq('Aggregate flags per patient and per period, and limit the number of flags per day to the number agreed with the clinician', s54)
  rq('Compare the achieved sampling interval with the care plan, and warn on a shortfall', s74)
  rq('Keep wearing and charging within the weekly effort agreed with the patient; offer a longer battery life or a charging routine', s75)
  rq('Make pairing a guided flow of a few steps, with help at the hospital for patients who need it', s83)
  rq('Show missing and overdue measurements of a patient on the dashboard, next to the data that is there', s19)
  rq('Upload the activity of each measurement and compare it with the activity of the threshold', s20)
  rq('Enforce the level of detail on the server for every request, per role', s44b)
  rq('Show raw data only on request, behind a summary that answers the clinician\'s usual question', s49)
  rq('Load the dashboard overview from a precomputed summary; keep the response times within the agreed bound', s48)
  rq('Synchronise clinician accounts with the hospital identity provider and remove an account that is no longer valid', s47)
  rq('Evaluate every single measurement against the patient-specific bounds, in order of measurement time, ahead of any backlog', s51, s53)
  rq('Do not flag a measurement of poor or unknown quality; ask for a confirming measurement first', s52)
  rq('Record the sampling interval the watch actually achieves and the one the care plan requires, and warn on a shortfall', s62)
  rq('Record the activity of each measurement (from the watch) and the activity a threshold is valid for, and warn on a mismatch', s64)
  rq('Warn only for gaps longer than a threshold agreed with the clinician', s66)
  rq('Tell the patient and the clinician when no measurement has arrived for longer than the monitoring plan allows', s71, s73)
  rq('Make pairing completable by the patient alone in a few steps, and tell the hospital when it is not completed', s82)
  rq('Fetch from the watch often enough that the watch buffer is never overwritten', s92)
  rq('Never put readings in notifications; hide them behind the phone unlock and an app PIN', s93)
  rq('Use TLS with certificate pinning for uploads and the configuration channel', sCa)
  rq('Show a flag where the clinician works, with more than colour, and require an acknowledgement', sCb)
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
  // nothing has happened yet: no relationship holds, nothing is flagged or lost, what is recorded equals what was measured, nothing is beyond what is accepted
  const kinds = (e: Id<'entity'>): Id<'entity'>[] => [e, ...itemsOfKind(b.project, 'entity').filter((x) => x.parent === e).flatMap((x) => kinds(x.id))]
  const combos = (es: Id<'entity'>[]): Id<'entity'>[][] => es.reduce<Id<'entity'>[][]>((acc, e) => acc.flatMap((a) => kinds(e).map((k) => [...a, k])), [[]])
  // an instance of a specialisation (a clinician) is a party of its own in the solver's universe: every combination is excluded
  const noRelations = () => itemsOfKind(b.project, 'relationship').flatMap((r) => {
    const pv = predicateOf(b.project, r.id)!.id as Id<'variable'>
    const names = r.ends.map((_, i) => `r${i + 1}`)
    return combos(r.ends.map((e) => e.entity as Id<'entity'>)).map((es) => es.reduceRight((body: Expr, e, i) => every(names[i], e, body), is(pv, 'false', ...names)))
  })
  const allFalse = (e: Id<'entity'>, name: string, vs: Id<'variable'>[]) => every(name, e, and(...vs.map((v) => is(v, 'false', name))))
  b.assumption('Start of operation: nobody is paired, monitored, flagged or accessing data, nothing is lost, and what is recorded equals what was measured', { role: 'initial', about: [patient, device, threshold, measurement, party, clinician], when: and(
    ...noRelations(),
    allFalse(patient, 'p', [pAuth, pAlert, pShown]), every('p', patient, and(mark('p'), is(pPhone, 'unlocked, patient present', 'p'), le(variable(pSetup, 'p'), variable(pSetupOk, 'p')), le(variable(pWeekly, 'p'), variable(pWeeklyOk, 'p')), eq(variable(pSetupOk, 'p'), num(15, 'min')), eq(variable(pWeeklyOk, 'p'), num(30, 'min')))),
    every('d', device, is(dState, 'not worn', 'd')), every('d', device, every('p', patient, le(variable(dSampling, 'd'), variable(pRequired, 'p')))),
    every('t', threshold, and(eq(variable(tApplied, 't'), variable(tSet, 't')), eq(variable(tAppliedLo, 't'), variable(tSetLo, 't')))),
    allFalse(measurement, 'm', [mOnPhone, mReached, mOverdue, mLost, mAccess]),
    every('m', measurement, and(eq(variable(mRecValue, 'm'), variable(mValue, 'm')), eq(variable(mPhoneValue, 'm'), variable(mValue, 'm')), eq(variable(mRecTime, 'm'), variable(mTaken, 'm')), eq(variable(mPhoneTime, 'm'), variable(mTaken, 'm')), is(mShownQ, 'good', 'm'))),
    every('x', party, is(xDetail, 'summary', 'x')), every('x', clinician, is(xDetail, 'summary', 'x')), every('x', patient, is(xDetail, 'summary', 'x')),
    every('c', clinician, and(le(variable(cResp, 'c'), variable(cRespOk, 'c')), le(variable(cInterp, 'c'), variable(cInterpOk, 'c')), le(variable(cDisturb, 'c'), variable(cDisturbOk, 'c')), eq(variable(cRespOk, 'c'), num(3, 's')), eq(variable(cInterpOk, 'c'), num(60, 's')), eq(variable(cDisturbOk, 'c'), num(5)))),
  ) })
  // a first rating (1..5) and a drafted trace for every scenario. Severity follows the worst top-level hazard (harm and disclosure 4, missing data 3, impracticality 2);
  // likelihood is 3 for flaws of the design, 2 for attacks and for failures in transit or the environment. A starting point for the team to review.
  const severityOf: [Id<'hazard'>, number][] = [[H1, 4], [H2, 4], [H3, 3], [H4, 4], [H5, 2]]
  b.update((p) => {
    const items = { ...p.items }
    const q = { ...p, items } as Project
    const root = (id: Id): Id => { let h = items[id] as { parent: Id | null }; let cur = id; while (h?.parent) { cur = h.parent; h = items[cur] as { parent: Id | null } } return cur }
    for (const sc of Object.values(items)) {
      if (sc.kind !== 'scenario') continue
      const severity = Math.max(...scenarioHazards(q, sc).map((h) => severityOf.find(([r]) => r === root(h))?.[1] ?? 0), 1)
      const likelihood = sc.adversarial || ['delivery', 'environment', 'controlled-process'].includes(sc.cause) ? 2 : 3
      items[sc.id] = { ...sc, severity, likelihood, trace: syncInstances(q, draftTrace(q, sc)) }
    }
    return { ...p, items } as Project
  })
  void [L4, ex, caSync]
  return b.project
}
