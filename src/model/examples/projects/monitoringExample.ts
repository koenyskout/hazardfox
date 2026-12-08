import { projectBuilder } from '../builder/build'
import { predicateOf } from '../../domain/relations'
import { defineType } from '../../domain/namedTypes'
import { updateItem } from '../../project/edit'
import { itemsOfKind } from '../../project/tree'
import { typeSpec } from '../../types/typeSpec'
import { and, eq, every, gt, iff, inWords, is, isNot, ne, none, not, param, primed, some, val, variable } from '../../expr/build'
import type { Expr } from '../../expr/ast'
import type { Id } from '../../base/ids'
import type { Project } from '../../project/item'

/**
 * Remote patient monitoring: a wearable measures a patient, a phone app collects the measurements and uploads them to a
 * (third-party) platform, where clinicians see them on a dashboard and a doctor sets thresholds that flag a measurement exceeding them.
 * The analysis is on the collecting solution (watch, phone app and the way it uses the platform and dashboard), not on the platform's internals
 * or the hospital systems (assumptions 2.8 and 2.9). Losses, hazards (with sub-hazards worded as states) and assumptions come from the project's
 * own analysis; the domain model, control structure, conditions, operations, UCAs, scenarios and requirements are a starter set, to be adapted.
 */
export function monitoringExampleProject(): Project {
  const b = projectBuilder({
    name: 'Patient monitoring platform (starter)',
    description: 'Remote patient monitoring: a wearable measures the patient, a phone app collects the measurements and uploads them to a third-party platform, a doctor sets thresholds, and a measurement above its threshold is flagged on the clinician dashboard. Losses, hazards and assumptions are from the project; domain model, control structure, formal conditions, operations, UCAs, scenarios and requirements are a starter set.',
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
  const H14 = b.hazard('Information is conveyed with another meaning than intended: unit, label, metric definition, reference range, threshold or provenance (semantic/context mismatch)', [], { parent: H1 })
  const H15 = b.hazard('A derived state (trend, summary, score, aggregate, alert status) does not correspond to the patient state it summarises', [], { parent: H1 })
  const H2 = b.hazard('The monitoring solution conveys information as complete or reliable when it is not', [L1, L2])
  const H21 = b.hazard('Data is presented as covering signals or periods that it does not cover (coverage inadequacy)', [], { parent: H2 })
  const H22 = b.hazard('Data is presented as sampled often enough for its clinical use when it is not (sampling inadequacy)', [], { parent: H2 })
  const H23 = b.hazard('Data of insufficient quality (signal loss, motion artefacts, watch not worn) is presented without that being visible (quality inadequacy)', [], { parent: H2 })
  const H24 = b.hazard('Data collected for one purpose or condition is presented as valid for another (scope inadequacy)', [], { parent: H2 })
  const H25 = b.hazard('Old data is presented as current (freshness inadequacy)', [], { parent: H2 })
  const H3 = b.hazard('Monitoring information required for the intended clinical use is unavailable when needed', [L1, L2])
  const H31 = b.hazard('Required information cannot be obtained', [], { parent: H3 })
  const H32 = b.hazard('Required information is only partially available', [], { parent: H3 })
  const H33 = b.hazard('Required information becomes available only after it is needed', [], { parent: H3 })
  const H34 = b.hazard('Previously available information is no longer accessible', [], { parent: H3 })
  const H4 = b.hazard('Patient monitoring information is available to an unauthorised party or outside the authorised scope', [L3], { security: true })
  const H41 = b.hazard('A party without any authorisation has access', [], { parent: H4, security: true })
  const H42 = b.hazard('An authorised party has access to patients outside its scope', [], { parent: H4, security: true })
  const H43 = b.hazard('A party has access to more categories or more detail than permitted', [], { parent: H4, security: true })
  const H44 = b.hazard('Information is accessible outside the authorised period', [], { parent: H4, security: true })
  const H45 = b.hazard('Information is exposed in a context accessible to unintended recipients', [], { parent: H4, security: true })
  const H5 = b.hazard('The monitoring solution makes its intended clinical use impractical or discourages continued use', [L2, L4])
  const H51 = b.hazard('Set-up or use takes unreasonable effort', [], { parent: H5 })
  const H52 = b.hazard('Response time is slow', [], { parent: H5 })
  const H53 = b.hazard('Configuration or maintenance takes disproportionate effort', [], { parent: H5 })
  const H54 = b.hazard('Interpretation of the information is unreasonably difficult', [], { parent: H5 })
  const H55 = b.hazard('The solution keeps behaving in a disruptive way (e.g. repeated false flags, notifications, forced re-pairing)', [], { parent: H5 })

  b.constraint('Every measurement must be conveyed for the patient it was measured on', H11)
  b.constraint('Every measurement must keep the time it was measured, and the clocks involved must be synchronised', H12)
  b.constraint('A measurement must not be changed between the watch and the clinician; its value is conveyed as measured', H13)
  b.constraint('Units, metric definitions, reference ranges and thresholds must be conveyed as the clinician set them, and their provenance must be visible', H14)
  b.constraint('A derived state (alert status, trend, summary) must be computed from the thresholds the clinician set and from the data it claims to summarise', H15)
  b.constraint('The covered signals and periods must be shown, and gaps must be visible', H21)
  b.constraint('The sampling achieved must be shown and compared with what the clinical use requires', H22)
  b.constraint('Data quality (not worn, signal loss, artefacts) must be recorded and shown with the data', H23)
  b.constraint('Data must be shown only for the purpose and conditions it was collected and validated for', H24)
  b.constraint('The age of the latest data must be shown, and data older than the clinical use allows must be marked as old', H25)
  b.constraint('Measurements must reach the clinician through at least one working path, and a failure of the collection must be noticed', H31)
  b.constraint('A partial set of data must be shown as partial', H32)
  b.constraint('Measurements must reach the clinician within the time the clinical use requires', H33)
  b.constraint('Collected measurements must remain accessible for the whole retention period', H34)
  b.constraint('Only authenticated and authorised parties may access monitoring information', H41)
  b.constraint('A clinician may access only the patients they are responsible for', H42)
  b.constraint('A party may access only the categories and detail it is permitted', H43)
  b.constraint('Monitoring information must be accessible only while the patient has authorised monitoring', H44)
  b.constraint('Monitoring information must not be shown on the phone or the dashboard where unintended people can see it', H45)
  b.constraint('Set-up (pairing, enrolment) must be possible by the patient alone in a few steps', H51)
  b.constraint('Reading, confirming and acting on the information must be quick enough for the clinical use (target response times are to be agreed)', H52)
  b.constraint('Information must be presented so that a clinician can interpret it without extra effort: units, trends and quality in one view', H54)
  b.constraint('Maintenance and configuration changes must be small and, where possible, automatic', H53)
  b.constraint('The solution must not raise repeated false flags or disruptive notifications', H55)

  /* ---- domain model: the patient, the watch, a measurement it takes, the thresholds the doctor sets, and what the clinician is told. The platform,
     app and dashboard are in the control structure; the model only says what is true about the world and what the solution conveys about it. */
  const patient = b.entity('Patient', { many: true })
  const clinician = b.entity('Clinician', { many: true, description: 'A doctor or other member of the care team with a dashboard account.' })
  const device = b.entity('Device', { many: true, description: 'The wearable (watch) that measures the patient.' })
  const measurement = b.entity('Measurement', { many: true, description: 'One reading of one vital sign: what the device measured, and what the solution recorded and conveyed about it.' })
  const threshold = b.entity('Threshold', { many: true, description: 'A limit the doctor sets for a patient: a measurement above it is to be flagged.' })
  b.update((p) => defineType(p, 'range', 'Heart rate', { min: 0, max: 250, unit: 'bpm' }))
  b.update((p) => defineType(p, 'enum', 'Device state', { states: ['worn and working', 'not worn', 'battery empty', 'faulty'] }))
  const bpm = { type: 'range' as const, unit: 'bpm', min: 0, max: 250, rangeType: 'Heart rate' }
  const stamp = { type: 'symbolic' as const, symbolicType: 'Timestamp' }
  const rP = (r: Id<'relationship'>) => predicateOf(b.project, r)!.id as Id<'variable'>
  const vWorn = rP(b.relationship('is worn by', device, patient, '*', '1', { reading: '{1} is worn by {2}', description: 'Ground truth: who actually wears the device now (not whom it is paired to).' }))
  const vTakenBy = rP(b.relationship('was taken by', measurement, device, '*', '1', { reading: '{1} was taken by {2}' }))
  const vTakenFrom = rP(b.relationship('was taken from', measurement, patient, '*', '1', { reading: '{1} was taken from {2}', description: 'Ground truth: whose body was measured.' }))
  const vRecFor = rP(b.relationship('is recorded for', measurement, patient, '*', '1', { reading: '{1} is recorded for {2}', description: 'What the solution conveys: the patient the measurement is shown under.' }))
  const vApplies = rP(b.relationship('applies to', threshold, patient, '*', '1', { reading: '{1} applies to {2}' }))
  const vResp = rP(b.relationship('is responsible for', clinician, patient, '*', '*', { reading: '{1} is responsible for {2}' }))
  const vAccessed = rP(b.relationship('has accessed data of', clinician, patient, '*', '*', { reading: '{1} has accessed the data of {2}', description: 'The clinician was shown monitoring information of the patient.' }))
  const pHr = b.variable(patient, 'Heart rate', { ...bpm, definition: 'The actual heart rate of the patient (the vital sign that is monitored; any other vital sign works the same).' })
  const pAuth = b.boolean(patient, 'Monitoring authorised', { definition: 'The patient has agreed to monitoring and the period of the care plan has not ended.' })
  const pAlert = b.boolean(patient, 'Alert shown', { definition: 'The clinician is told that this patient exceeds a threshold. A flag for review, not an emergency alarm (assumption 2.1).' })
  const dState = b.variable(device, 'Device state', { states: ['worn and working', 'not worn', 'battery empty', 'faulty'], enumType: 'Device state' })
  const mValue = b.variable(measurement, 'Value', { ...bpm, definition: 'What the device measured.' })
  const mTaken = b.variable(measurement, 'Taken at', { ...stamp, definition: 'When the measurement was taken.' })
  const mRecValue = b.variable(measurement, 'Recorded value', { ...bpm, definition: 'The value the solution stores and conveys.' })
  const mRecTime = b.variable(measurement, 'Recorded time', { ...stamp, definition: 'The time the solution stores and conveys.' })
  const mReached = b.boolean(measurement, 'Reached platform', { definition: 'The platform has stored the measurement.' })
  const tSet = b.variable(threshold, 'Limit set', { ...bpm, definition: 'The limit the doctor set.' })
  const tApplied = b.variable(threshold, 'Limit applied', { ...bpm, definition: 'The limit the solution actually uses to flag measurements.' })
  for (const v of [mTaken, mRecTime]) b.update((p) => updateItem(p, v, { symbolicType: 'Timestamp' }))

  // named condition: the patient is above a threshold the doctor set (the physical situation; whether it is flagged is up to the solution)
  const exceeds = (() => {
    const id = b.definition('exceeds a threshold', { description: 'The actual heart rate of patient p is above a threshold that the doctor set for p.', params: [{ name: 'p', entity: patient }], body: some('t', threshold, and(is(vApplies, 'true', 't', 'p'), gt(variable(pHr, 'p'), variable(tSet, 't')))) })
    return (p: string): Expr => ({ k: 'call', def: id, args: [p] })
  })()

  /* ---- hazard conditions (formalised where the domain model can say it) */
  b.set(H11, { when: some('m', measurement, some('p', patient, and(is(vRecFor, 'true', 'm', 'p'), is(vTakenFrom, 'false', 'm', 'p')))) })
  b.set(H12, { when: some('m', measurement, ne(variable(mRecTime, 'm'), variable(mTaken, 'm'))) })
  b.set(H13, { when: some('m', measurement, ne(variable(mRecValue, 'm'), variable(mValue, 'm'))) })
  b.set(H14, { when: some('t', threshold, ne(variable(tApplied, 't'), variable(tSet, 't'))) })
  b.set(H15, { when: some('p', patient, not(iff(is(pAlert, 'true', 'p'), exceeds('p')))) })
  b.set(H42, { when: some('c', clinician, some('p', patient, and(is(vAccessed, 'true', 'c', 'p'), is(vResp, 'false', 'c', 'p')))) })
  b.set(H44, { when: some('c', clinician, some('p', patient, and(is(vAccessed, 'true', 'c', 'p'), is(pAuth, 'false', 'p')))) })

  /* ---- control structure */
  const doctor = b.node('Clinician', 'controller', { entities: [clinician], description: 'Doctor or care team member. Sets thresholds and reviews the dashboard.' })
  const ecare = b.node('e-Care platform and dashboard', 'controller', { description: 'Operated by a third party (Comarch). Its internals are outside the analysis (assumption 2.8); what matters is how the solution uses it: what it is sent, what it is configured with and what it shows.' })
  const app = b.node('Monitoring app', 'controller', { description: 'Runs on the patient\'s phone (possibly their own, shared or outdated; assumption 2.3). Collects measurements from the watch and uploads them.' })
  const pat = b.node('Patient', 'controller', { entities: [patient], description: 'Wears the watch, pairs it and uses the app.' })
  const pw = b.node('Patient and watch', 'process', { entities: [patient, device, measurement, threshold], description: 'The monitored patient state and the wearable (Garmin; firmware and BLE are not ours, assumption 2.4).' })
  const ehr = b.node('Hospital EHR', 'external', { description: 'Hospital systems, outside the analysis (assumption 2.9).' })

  const caThr = b.ca('Set thresholds', doctor, ecare, { actuator: 'Dashboard', duration: 'instantaneous' })
  const caCfg = b.ca('Send monitoring configuration', ecare, app, { actuator: 'e-Care ↔ app interface', duration: 'instantaneous', description: 'Thresholds and the monitoring plan, sent to the app.' })
  const caPair = b.ca('Pair watch and enrol', pat, app, { actuator: 'App', duration: 'instantaneous' })
  const caWear = b.ca('Wear watch', pat, pw, { actuator: 'Wrist', duration: 'continuous', description: 'Keep the watch on, charged and in range of the phone.' })
  const caSync = b.ca('Request measurements from watch', app, pw, { actuator: 'BLE', duration: 'instantaneous' })
  const caUpload = b.ca('Upload measurements', app, ecare, { actuator: 'Internet', duration: 'instantaneous', description: 'The measurements, with patient identity, time and quality, to the platform.' })
  const caShow = b.ca('Show patient data', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Shows a patient\'s measurements, trend and alert status to a clinician.' })
  const caFlag = b.ca('Flag threshold breach', ecare, doctor, { actuator: 'Dashboard', duration: 'instantaneous', description: 'Marks a patient on the dashboard as exceeding a threshold. A flag for review, not an emergency alarm.' })
  const caReadings = b.ca('Show readings to patient', app, pat, { actuator: 'Phone screen and notifications', duration: 'instantaneous' })
  const fbMeas = b.feedback('Measurements', pw, app, { sensor: 'Garmin watch (BLE)' })
  const fbReceipt = b.feedback('Upload receipt', ecare, app, { sensor: 'Internet' })
  const fbStatus = b.feedback('Device and sync status', app, ecare, { sensor: 'Internet' })
  const fbThr = b.feedback('Threshold confirmation', ecare, doctor, { sensor: 'Dashboard' })
  b.information('Patient identity and care plan', ehr, ecare, { description: 'The hospital-side part of the EHR ↔ e-Care interface (enrolment, identity, care plan).' })

  b.signal(fbMeas, mValue); b.signal(fbMeas, mTaken); b.signal(fbMeas, vTakenBy); b.signal(fbMeas, dState)
  b.signal(fbMeas, vTakenFrom, { description: 'The watch cannot sense whose body it measures: this signal can be wrong whenever someone else wears it.' })
  b.signal(fbReceipt, mReached)
  b.signal(fbStatus, dState)
  b.signal(fbThr, tApplied)
  b.belief(ecare, pAuth); b.belief(ecare, vResp); b.belief(ecare, pAlert); b.belief(ecare, tSet); b.belief(ecare, pHr); b.belief(ecare, tApplied); b.belief(ecare, vApplies); b.belief(pat, dState)
  b.belief(app, pAuth)

  /* ---- operations */
  const M = 'measurement', D = 'device', P = 'patient', C = 'clinician', T = 'threshold'
  const op = (title: string, params: { name: string; entity: Id<'entity'> | ''; data?: ReturnType<typeof typeSpec> }[], pre: Expr | null, post: Expr[], spontaneous = false) =>
    b.operation(title, { params: params as never, pre, post, spontaneous })
  const mP = { name: M, entity: measurement }, dP = { name: D, entity: device }, pP = { name: P, entity: patient }, cP = { name: C, entity: clinician }, tP = { name: T, entity: threshold }
  const valP = (name: string, spec: Parameters<typeof typeSpec>[0]) => ({ name, entity: '' as const, data: typeSpec({ ...spec, states: spec?.states ?? [] }) })
  const opSet = op('Set threshold', [tP, valP('limit', { type: 'range', unit: 'bpm', min: 0, max: 250, rangeType: 'Heart rate' })], null, [eq(primed(tSet, T), param('limit'))])
  const opCfg = op('Configure monitoring', [tP], null, [eq(primed(tApplied, T), variable(tSet, T))])
  const opPair = op('Enrol patient', [pP], null, [eq(primed(pAuth, P), val('true'))])
  const opWear = op('Put on watch', [dP, pP], is(dState, 'not worn', D), [eq(primed(vWorn, D, P), val('true')), eq(primed(dState, D), val('worn and working'))])
  const opShow = op('Show patient data to clinician', [cP, pP], null, [eq(primed(vAccessed, C, P), val('true'))])
  const opFlag = op('Flag patient', [pP], null, [eq(primed(pAlert, P), val('true'))])
  const opUpload = op('Record measurement', [mP, pP], none('x', patient, is(vRecFor, 'true', M, 'x')), [
    eq(primed(vRecFor, M, P), val('true')),
    eq(primed(mRecValue, M), variable(mValue, M)),
    eq(primed(mRecTime, M), variable(mTaken, M)),
    eq(primed(mReached, M), val('true')),
  ])
  op('Take measurement', [mP, dP, pP, valP('time', { type: 'symbolic', symbolicType: 'Timestamp' })], and(is(vWorn, 'true', D, P), is(dState, 'worn and working', D)), [
    eq(primed(vTakenBy, M, D), val('true')),
    eq(primed(vTakenFrom, M, P), val('true')),
    eq(primed(mValue, M), variable(pHr, P)),
    eq(primed(mTaken, M), param('time')),
  ], true)
  op('Watch is taken off', [dP, pP], and(is(vWorn, 'true', D, P), is(dState, 'worn and working', D)), [eq(primed(vWorn, D, P), val('false')), eq(primed(dState, D), val('not worn'))], true)
  op('Battery runs out', [dP], is(dState, 'worn and working', D), [eq(primed(dState, D), val('battery empty'))], true)
  op('Patient withdraws consent', [pP], is(pAuth, 'true', P), [eq(primed(pAuth, P), val('false'))], true)
  for (const [ca, o] of [[caThr, opSet], [caCfg, opCfg], [caPair, opPair], [caWear, opWear], [caUpload, opUpload], [caShow, opShow], [caFlag, opFlag]] as const) b.set(ca, { operation: o })

  /* ---- UCAs. Contexts say when the action is unsafe; what is wrong with its content (patient, value, time) stays in words. */
  const words = inWords
  // Upload measurements (the collection itself)
  const u11 = b.uca(caUpload, 'not-provided', { hazards: [H31, H32], when: words('measurements were taken and are waiting on the phone'), constraint: 'The app must upload every measurement, retrying until the platform has confirmed it' })
  const u12 = b.uca(caUpload, 'provided', { hazards: [H11], when: words('the measurement is uploaded for another patient than the one it was taken from (e.g. the watch is worn by someone else, or the phone is shared)'), constraint: 'The app must upload a measurement only for the patient it was taken from' })
  const u13 = b.uca(caUpload, 'provided', { hazards: [H13, H14], when: words('the uploaded value, unit or metric differs from what the watch reported'), constraint: 'The app must upload values, units and metric definitions exactly as the watch reported them' })
  const u14 = b.uca(caUpload, 'provided', { hazards: [H12], when: words('the measurement carries the time of arrival or of a wrong clock instead of the time it was taken'), constraint: 'The app must upload the time each measurement was taken, from a synchronised clock' })
  const u15 = b.uca(caUpload, 'provided', { hazards: [H15, H22], when: words('the same measurement is uploaded twice, or measurements arrive out of order'), constraint: 'The app must upload each measurement once and with a sequence number, so duplicates and gaps can be seen' })
  const u16 = b.uca(caUpload, 'provided', { hazards: [H23], when: words('the measurement was taken with the watch not worn or with poor signal, and is uploaded without a quality indication'), constraint: 'The app must upload the quality of each measurement with it' })
  const u17 = b.uca(caUpload, 'provided', { hazards: [H44], when: some('p', patient, is(pAuth, 'false', 'p')), constraint: 'The app must not upload measurements of a patient who no longer authorised monitoring', override: 'The app keeps uploading after the patient withdrew consent' })
  const u18 = b.uca(caUpload, 'too-early-late', { hazards: [H33, H25], when: words('the upload is delayed (phone offline, app suspended, batch sent once a day) beyond what the clinical use accepts'), constraint: 'The app must upload within the maximum delay of the clinical use, and tell the clinician when it cannot' })
  // Send monitoring configuration (thresholds to the app)
  const u21 = b.uca(caCfg, 'not-provided', { hazards: [H14], when: some('t', threshold, ne(variable(tApplied, 't'), variable(tSet, 't'))), constraint: 'e-Care must send every threshold change to the app until the app confirms it', override: 'A changed threshold is never sent' })
  const u22 = b.uca(caCfg, 'provided', { hazards: [H14, H11], when: words('the configuration contains the threshold of another patient, or another unit'), constraint: 'The configuration sent must contain only the patient\'s own thresholds, in the unit they were set in' })
  const u23 = b.uca(caCfg, 'too-early-late', { hazards: [H14], when: some('t', threshold, ne(variable(tApplied, 't'), variable(tSet, 't'))), constraint: 'A changed threshold must reach the app within the time the clinical use allows' })
  // Set thresholds (doctor)
  const u31 = b.uca(caThr, 'provided', { hazards: [H11, H14], when: words('the threshold is set for another patient than intended, or in another unit than the one displayed'), constraint: 'The dashboard must show the patient, the metric and the unit when a threshold is set, and ask for confirmation' })
  const u32 = b.uca(caThr, 'not-provided', { hazards: [H15, H55], when: words('no patient-specific threshold exists, and a default or none is used'), constraint: 'Every monitored patient must have a threshold set, or the clinician must be told that none is' })
  // Show patient data (dashboard to clinician)
  const u41 = b.uca(caShow, 'provided', { hazards: [H42], when: some('c', clinician, some('p', patient, and(is(vResp, 'false', 'c', 'p')))), constraint: 'The dashboard must show a patient\'s data only to clinicians responsible for that patient', override: 'A clinician sees the data of a patient they are not responsible for' })
  const u42 = b.uca(caShow, 'provided', { hazards: [H44], when: some('p', patient, is(pAuth, 'false', 'p')), constraint: 'The dashboard must not show data of a patient who no longer authorised monitoring', override: 'The dashboard shows data after consent was withdrawn' })
  const u43 = b.uca(caShow, 'provided', { hazards: [H11], when: words('measurements of one patient are shown under another patient'), constraint: 'The dashboard must show each measurement under the patient it is recorded for, which must be the patient it was taken from' })
  const u44 = b.uca(caShow, 'provided', { hazards: [H25, H21], when: words('the latest data is old or has gaps, and the display does not show its age or the gap'), constraint: 'The dashboard must show the age of the latest measurement and mark gaps' })
  const u45 = b.uca(caShow, 'provided', { hazards: [H43], when: words('the view shows more categories or detail than the clinician\'s role permits'), constraint: 'The dashboard must show only the categories and detail the clinician\'s role permits' })
  const u46 = b.uca(caShow, 'not-provided', { hazards: [H31, H34], when: words('a responsible clinician needs the data of a patient'), constraint: 'A responsible clinician must always be able to see the data of their patients' })
  // Flag threshold breach
  const u51 = b.uca(caFlag, 'not-provided', { hazards: [H15], when: some('p', patient, and(exceeds('p'), is(pAlert, 'false', 'p'))), constraint: 'A patient above a threshold set by the doctor must be flagged', override: 'A patient above a threshold is not flagged' })
  const u52 = b.uca(caFlag, 'provided', { hazards: [H15, H55], when: some('p', patient, not(exceeds('p'))), constraint: 'A patient must be flagged only when above a threshold set by the doctor', override: 'A patient not above any threshold is flagged' })
  const u53 = b.uca(caFlag, 'too-early-late', { hazards: [H33], when: words('the flag is raised long after the measurement above the threshold arrived'), constraint: 'A flag must be raised as soon as the measurement above the threshold has been stored' })
  // Patient: wear, pair
  const u61 = b.uca(caWear, 'not-provided', { hazards: [H31, H21], when: some('d', device, isNot(dState, 'worn and working', 'd')), constraint: 'The solution must notice that the watch is not worn, empty or out of range and tell the patient and the clinician' })
  const u62 = b.uca(caWear, 'provided', { hazards: [H11], when: words('the watch is worn by another person than the enrolled patient'), constraint: 'The solution must be able to tell that the wearer is not the enrolled patient, or the clinician must be told that it cannot' })
  const u63 = b.uca(caWear, 'stopped-too-soon', { hazards: [H21], when: words('the patient takes the watch off during the period it should be worn (e.g. to charge it)'), constraint: 'Charging and wearing must be designed so that the patient can keep the gap short, and gaps must be visible' })
  const u71 = b.uca(caPair, 'provided', { hazards: [H11], when: words('the watch is paired to the app account of another patient'), constraint: 'Pairing must tie the watch to the enrolled patient identity and show who it is paired to' })
  const u72 = b.uca(caPair, 'not-provided', { hazards: [H51], when: words('the patient wants to start monitoring and cannot complete pairing'), constraint: 'Pairing and enrolment must be completable by the patient alone' })
  // App: sync, readings
  const u81 = b.uca(caSync, 'not-provided', { hazards: [H31, H32], when: words('the watch holds measurements that the app has not fetched'), constraint: 'The app must fetch measurements from the watch regularly, also in the background' })
  const u82 = b.uca(caSync, 'too-early-late', { hazards: [H33], when: words('the app fetches after the watch has overwritten old measurements'), constraint: 'The app must fetch before the watch overwrites unfetched data' })
  const u91 = b.uca(caReadings, 'provided', { hazards: [H45], when: words('readings are shown on a lock screen, a notification or a phone that other people can see or use'), constraint: 'The app must show readings only after the phone is unlocked and must not put readings into notifications' })

  /* ---- loss scenarios */
  const s12a = b.scenario(u12, 'The phone or watch is shared or handed over (a relative wears the watch, the phone is used by two people); the watch cannot sense whose body it measures, so the app attributes every measurement to the enrolled patient', { cause: 'process-model', element: app })
  const s14a = b.scenario(u14, 'The watch keeps its own clock and records a time when a measurement was stored; the app records the time it fetched it, after a sync backlog, and takes that as the time it was taken', { cause: 'feedback', element: app })
  const s11a = b.scenario(u11, 'The phone operating system suspends the app in the background (battery saving) and the sync is not triggered; the app believes there is nothing to upload', { cause: 'controller-failure', element: app })
  const s18a = b.scenario(u18, 'The phone is offline for a day (no mobile data, airplane mode); the app has no way to tell the clinician, and the dashboard shows the last data as if it were current', { cause: 'feedback', element: ecare })
  const s21a = b.scenario(u21, 'The doctor changes a threshold; the platform accepts it but the push to the app is lost while the phone is offline, and nothing confirms to the platform or the doctor that the app has not applied it', { cause: 'process-model', element: ecare })
  const s51a = b.scenario(u51, 'The platform evaluates thresholds on batches or on averages, so a short peak inside a batch is smoothed away; or the patient-specific threshold is missing and a default is used', { cause: 'control-algorithm', element: ecare })
  const s13a = b.scenario(u13, 'A watch firmware update changes the metric (a different sampling window or unit) while the platform mapping stays the same, so values look valid but mean something else', { cause: 'feedback', element: app })
  const s13b = b.scenario(u13, 'An adversary with the patient\'s phone, or a stolen app token, uploads fabricated or altered measurements; the watch does not sign measurements end to end (assumption 2.4), so the platform cannot tell', { cause: 'other-controller', element: app, adversarial: true })
  const s41a = b.scenario(u41, 'A clinician account is shared or compromised (phished credentials); the account has responsibility for many patients, or the responsibility list is not checked on each view', { cause: 'process-model', element: ecare, adversarial: true })
  const s91a = b.scenario(u91, 'The app shows readings in notifications for convenience; on a shared or lost phone anyone can read them', { cause: 'control-algorithm', element: app })
  const s12c = b.caScenario(caUpload, [H13, H11, H41], 'The upload is intercepted or modified in transit (untrusted Wi-Fi, a weak TLS configuration, a rogue proxy), or sent to a spoofed endpoint', { cause: 'delivery', element: caUpload, adversarial: true })
  const s61a = b.scenario(u61, 'The patient forgets to charge or put on the watch again, and the app cannot tell the difference between "not worn" and "no change in the readings"', { cause: 'feedback', element: app })
  b.set(s13b, { stride: ['Spoofing', 'Tampering'] }); b.set(s41a, { stride: ['Spoofing', 'Elevation of privilege'] }); b.set(s12c, { stride: ['Tampering', 'Information disclosure'] })

  /* ---- requirements / mitigations (starter set, from the scenarios) */
  b.requirement('Bind the watch to one patient at pairing; ask the patient on every sync period whether they are still the wearer, and flag measurements for which that is unknown', s12a)
  b.requirement('Upload the time a measurement was taken (from the watch, with an offset to the phone clock at sync) and the time it was fetched, both visible on the dashboard', s14a)
  b.requirement('Use background sync that survives battery saving (the platform\'s background services); detect a sync that did not run and tell the patient to open the app', s11a)
  b.requirement('Show the time of the latest measurement and a "no data since" banner on the dashboard', s18a)
  b.requirement('Let the app confirm every configuration it applied; the platform shows a threshold as pending until confirmed', s21a)
  b.requirement('Evaluate every single measurement against the patient-specific threshold, and show a "no threshold set" state for a patient without one', s51a)
  b.requirement('Record the metric, unit and firmware version with each measurement and refuse data from a firmware version the mapping does not know', s13a)
  b.requirement('Authenticate the app and the patient on the platform; sign uploads in the app and check them on the platform', s13b)
  b.requirement('Check the clinician\'s responsibility for the patient on every view, require strong authentication, and log accesses', s41a)
  b.mitigation('Never put readings in notifications; hide them behind the phone unlock and an app PIN', s91a)
  b.requirement('Use TLS with certificate pinning for uploads and the configuration channel', s12c)
  b.mitigation('Tell the patient and the clinician when no measurement has arrived for longer than the monitoring plan allows', s61a)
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
  // nothing has happened yet: no relationship holds, no alert, thresholds as set, devices not worn
  const noRelations = () => itemsOfKind(b.project, 'relationship').map((r) => {
    const pv = predicateOf(b.project, r.id)!.id as Id<'variable'>
    const names = r.ends.map((_, i) => `r${i + 1}`)
    return r.ends.reduceRight((body: Expr, e, i) => every(names[i], e.entity, body), is(pv, 'false', ...names))
  })
  b.assumption('Start of operation: no one is monitored or flagged, the devices are not worn, the thresholds applied are the ones set and what is recorded equals what was measured', { role: 'initial', about: [patient, device, threshold, measurement], when: and(...noRelations(), every('p', patient, and(is(pAuth, 'false', 'p'), is(pAlert, 'false', 'p'))), every('d', device, is(dState, 'not worn', 'd')), every('t', threshold, eq(variable(tApplied, 't'), variable(tSet, 't'))), every('m', measurement, and(eq(variable(mRecValue, 'm'), variable(mValue, 'm')), eq(variable(mRecTime, 'm'), variable(mTaken, 'm'))))) })
  void [L4, H21, H24, H32, H34, H41, H43, H45, H51, H52, H53, H54, H55, u11, u12, u13, u14, u15, u16, u17, u18, u21, u22, u23, u31, u32, u41, u42, u43, u44, u45, u46, u51, u52, u53, u61, u62, u63, u71, u72, u81, u82, u91, caSync, caReadings, caPair]
  return b.project
}
