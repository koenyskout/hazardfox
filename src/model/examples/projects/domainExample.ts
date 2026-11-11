import { projectBuilder } from '../build'
import type { Project } from '../../core/types'

/** Hospital medication management: an example with a large domain model (entity hierarchy, many attributes and relationships) and a small STPA analysis on top. */
export function medicationExampleProject(): Project {
  const b = projectBuilder({
    name: 'Hospital medication management (example)',
    description: 'Ordering, verifying, preparing and infusing medication on a hospital ward. Illustrative example with a large domain model (entities, attributes, relationships); the STPA part is kept short.',
  })
  const { add } = b

  const l1 = b.loss('Patient injury or death')
  const l2 = b.loss('Loss of trust in the hospital')
  const h1 = b.hazard('Patient receives a drug that is not appropriate for them', [l1, l2])
  const h2 = b.hazard('Patient receives a wrong dose', [l1])
  b.constraint('A drug must not be administered when the patient is allergic to it', h1)
  b.constraint('The delivered dose must match the verified order', h2)

  // --- domain model -------------------------------------------------------------------------
  const person = add('entity', { title: 'Person' })
  const patient = add('entity', { title: 'Patient', parent: person, relation: 'specialisation' })
  const staff = add('entity', { title: 'Clinical staff', parent: person, relation: 'specialisation' })
  const nurse = add('entity', { title: 'Nurse', parent: staff, relation: 'specialisation', operations: ['Scan wristband', 'Program pump', 'Administer drug'] })
  const physician = add('entity', { title: 'Physician', parent: staff, relation: 'specialisation', operations: ['Prescribe', 'Cancel order'] })
  const pharmacist = add('entity', { title: 'Pharmacist', parent: staff, relation: 'specialisation', operations: ['Verify order', 'Prepare container'] })

  const order = add('entity', { title: 'Medication order' })
  const drug = add('entity', { title: 'Drug' })
  const container = add('entity', { title: 'Drug container', operations: ['Label', 'Scan barcode'] })
  const record = add('entity', { title: 'Electronic health record', operations: ['Record administration', 'Raise allergy alert'] })
  const library = add('entity', { title: 'Drug library' })

  const equip = add('entity', { title: 'Ward equipment' })
  const pump = add('entity', { title: 'Infusion pump', parent: equip, relation: 'specialisation', operations: ['Start infusion', 'Stop infusion', 'Set rate', 'Raise alarm'] })
  const monitor = add('entity', { title: 'Vital signs monitor', parent: equip, relation: 'specialisation', operations: ['Measure', 'Raise alarm'] })
  const line = add('entity', { title: 'Infusion line', parent: equip, relation: 'part' })
  const place = add('entity', { title: 'Ward' })
  const bed = add('entity', { title: 'Bed', parent: place, relation: 'part' })

  // attributes (world variables)
  add('variable', { title: 'Condition', parent: patient, states: ['stable', 'deteriorating', 'critical'] })
  add('variable', { title: 'Allergic to ordered drug', parent: patient, type: 'boolean' })
  add('variable', { title: 'Heart rate', parent: patient, type: 'range', min: 0, max: 250, unit: 'bpm' })
  add('variable', { title: 'Weight', parent: patient, type: 'range', min: 0, max: 300, unit: 'kg' })
  add('variable', { title: 'On duty', parent: staff, type: 'boolean' })
  add('variable', { title: 'Fatigue', parent: nurse, states: ['rested', 'tired', 'exhausted'] })
  add('variable', { title: 'Workload', parent: nurse, states: ['low', 'normal', 'high'] })
  add('variable', { title: 'Status', parent: order, states: ['draft', 'verified', 'active', 'completed', 'cancelled'] })
  add('variable', { title: 'Prescribed rate', parent: order, type: 'range', min: 0, max: 1000, unit: 'ml/h' })
  add('variable', { title: 'Prescribed dose', parent: order, type: 'range', min: 0, max: 5000, unit: 'mg' })
  add('variable', { title: 'Class', parent: drug, states: ['opioid', 'antibiotic', 'anticoagulant', 'electrolyte', 'other'] })
  add('variable', { title: 'High alert', parent: drug, type: 'boolean' })
  add('variable', { title: 'Concentration', parent: drug, type: 'range', min: 0, max: 100, unit: 'mg/ml' })
  add('variable', { title: 'Content', parent: container, states: ['as labelled', 'mislabelled', 'contaminated'] })
  add('variable', { title: 'Volume', parent: container, type: 'range', min: 0, max: 1000, unit: 'ml' })
  add('variable', { title: 'Expired', parent: container, type: 'boolean' })
  add('variable', { title: 'Allergy list complete', parent: record, type: 'boolean' })
  add('variable', { title: 'Order synchronised', parent: record, type: 'boolean' })
  add('variable', { title: 'Version', parent: library, states: ['current', 'outdated'] })
  add('variable', { title: 'Infusion state', parent: pump, states: ['running', 'stopped', 'paused'] })
  add('variable', { title: 'Programmed rate', parent: pump, type: 'range', min: 0, max: 1000, unit: 'ml/h' })
  add('variable', { title: 'Alarm', parent: pump, states: ['none', 'active', 'silenced'] })
  add('variable', { title: 'Battery', parent: pump, type: 'range', min: 0, max: 100, unit: '%' })
  add('variable', { title: 'Alarm', parent: monitor, states: ['none', 'active', 'silenced'] })
  add('variable', { title: 'Sensor attached', parent: monitor, type: 'boolean' })
  add('variable', { title: 'Occlusion', parent: line, states: ['clear', 'occluded'] })
  add('variable', { title: 'Air in line', parent: line, type: 'boolean' })
  add('variable', { title: 'Occupied', parent: bed, type: 'boolean' })
  add('variable', { title: 'Staffing level', parent: place, states: ['adequate', 'short'] })

  // relationships
  b.relationship('prescribes', physician, order, '1', '*')
  b.relationship('is for', order, patient, '*', '1')
  b.relationship('specifies', order, drug, '*', '1')
  b.relationship('verifies', pharmacist, order, '1', '*')
  b.relationship('prepares', pharmacist, container, '1', '*')
  b.relationship('contains', container, drug, '*', '1')
  const assigned = b.relationship('is assigned to', nurse, patient, '1..*', '*')
  add('variable', { title: 'Shift', parent: assigned, states: ['day', 'late', 'night'] })
  add('variable', { title: 'Handover done', parent: assigned, type: 'boolean' })
  b.relationship('programs', nurse, pump, '1', '*')
  b.relationship('hangs', pump, container, '1', '0..1')
  const delivers = b.relationship('delivers through', pump, line, '1', '1')
  add('variable', { title: 'Coupling', parent: delivers, states: ['secure', 'loose'] })
  b.relationship('is connected to', line, patient, '0..1', '1')
  b.relationship('monitors', monitor, patient, '0..1', '1')
  b.relationship('is lying in', patient, bed, '0..1', '0..1')
  b.relationship('is part of', bed, place, '1..*', '1')
  b.relationship('works on', staff, place, '1..*', '*')
  b.relationship('is stored in', order, record, '*', '1')
  b.relationship('constrains', library, pump, '1', '*')
  b.relationship('lists allergies of', record, patient, '1', '1')
  b.relationship('supervises', physician, nurse, '1', '*')

  // --- small control structure ----------------------------------------------------------------
  const cNurse = b.node('Nurse', 'controller', { entities: [nurse] })
  const cPump = b.node('Infusion pump controller', 'controller', { entities: [pump] })
  const proc = b.node('Infusion', 'process', { entities: [line, patient] })
  b.ca('Program rate', cNurse, cPump)
  b.ca('Start infusion', cPump, proc, { actuator: 'Pump motor' })
  add('feedback', { title: 'Pump status', from: cPump, to: cNurse })
  add('feedback', { title: 'Patient status', from: proc, to: cNurse, sensor: 'Vital signs monitor' })
  return b.project
}
