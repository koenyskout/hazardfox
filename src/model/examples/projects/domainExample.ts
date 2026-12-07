import { projectBuilder } from '../builder/build'
import type { Project } from '../../project/item'

/** Hospital medication management: an example with a large domain model (entity hierarchy, many attributes and relationships) and a small STPA analysis on top. */
export function medicationExampleProject(): Project {
  const b = projectBuilder({
    name: 'Hospital medication management (example)',
    description: 'Ordering, verifying, preparing and infusing medication on a hospital ward. Illustrative example with a large domain model (entities, attributes, relationships); the STPA part is kept short.',
  })

  const l1 = b.loss('Patient injury or death')
  const l2 = b.loss('Loss of trust in the hospital')
  const h1 = b.hazard('Patient receives a drug that is not appropriate for them', [l1, l2])
  const h2 = b.hazard('Patient receives a wrong dose', [l1])
  b.constraint('A drug must not be administered when the patient is allergic to it', h1)
  b.constraint('The delivered dose must match the verified order', h2)

  // --- domain model -------------------------------------------------------------------------
  const person = b.entity('Person')
  const patient = b.entity('Patient', { parent: person, relation: 'specialisation' })
  const staff = b.entity('Clinical staff', { parent: person, relation: 'specialisation' })
  const nurse = b.entity('Nurse', { parent: staff, relation: 'specialisation', operations: ['Scan wristband', 'Program pump', 'Administer drug'] })
  const physician = b.entity('Physician', { parent: staff, relation: 'specialisation', operations: ['Prescribe', 'Cancel order'] })
  const pharmacist = b.entity('Pharmacist', { parent: staff, relation: 'specialisation', operations: ['Verify order', 'Prepare container'] })

  const order = b.entity('Medication order')
  const drug = b.entity('Drug')
  const container = b.entity('Drug container', { operations: ['Label', 'Scan barcode'] })
  const record = b.entity('Electronic health record', { operations: ['Record administration', 'Raise allergy alert'] })
  const library = b.entity('Drug library')

  const equip = b.entity('Ward equipment')
  const pump = b.entity('Infusion pump', { parent: equip, relation: 'specialisation', operations: ['Start infusion', 'Stop infusion', 'Set rate', 'Raise alarm'] })
  const monitor = b.entity('Vital signs monitor', { parent: equip, relation: 'specialisation', operations: ['Measure', 'Raise alarm'] })
  const line = b.entity('Infusion line', { parent: equip, relation: 'part' })
  const place = b.entity('Ward')
  const bed = b.entity('Bed', { parent: place, relation: 'part' })

  // attributes (world variables)
  b.variable(patient, 'Condition', { states: ['stable', 'deteriorating', 'critical'] })
  b.variable(patient, 'Allergic to ordered drug', { type: 'boolean' })
  b.variable(patient, 'Heart rate', { type: 'range', min: 0, max: 250, unit: 'bpm' })
  b.variable(patient, 'Weight', { type: 'range', min: 0, max: 300, unit: 'kg' })
  b.variable(staff, 'On duty', { type: 'boolean' })
  b.variable(nurse, 'Fatigue', { states: ['rested', 'tired', 'exhausted'] })
  b.variable(nurse, 'Workload', { states: ['low', 'normal', 'high'] })
  b.variable(order, 'Status', { states: ['draft', 'verified', 'active', 'completed', 'cancelled'] })
  b.variable(order, 'Prescribed rate', { type: 'range', min: 0, max: 1000, unit: 'ml/h' })
  b.variable(order, 'Prescribed dose', { type: 'range', min: 0, max: 5000, unit: 'mg' })
  b.variable(drug, 'Class', { states: ['opioid', 'antibiotic', 'anticoagulant', 'electrolyte', 'other'] })
  b.variable(drug, 'High alert', { type: 'boolean' })
  b.variable(drug, 'Concentration', { type: 'range', min: 0, max: 100, unit: 'mg/ml' })
  b.variable(container, 'Content', { states: ['as labelled', 'mislabelled', 'contaminated'] })
  b.variable(container, 'Volume', { type: 'range', min: 0, max: 1000, unit: 'ml' })
  b.variable(container, 'Expired', { type: 'boolean' })
  b.variable(record, 'Allergy list complete', { type: 'boolean' })
  b.variable(record, 'Order synchronised', { type: 'boolean' })
  b.variable(library, 'Version', { states: ['current', 'outdated'] })
  b.variable(pump, 'Infusion state', { states: ['running', 'stopped', 'paused'] })
  b.variable(pump, 'Programmed rate', { type: 'range', min: 0, max: 1000, unit: 'ml/h' })
  b.variable(pump, 'Alarm', { states: ['none', 'active', 'silenced'] })
  b.variable(pump, 'Battery', { type: 'range', min: 0, max: 100, unit: '%' })
  b.variable(monitor, 'Alarm', { states: ['none', 'active', 'silenced'] })
  b.variable(monitor, 'Sensor attached', { type: 'boolean' })
  b.variable(line, 'Occlusion', { states: ['clear', 'occluded'] })
  b.variable(line, 'Air in line', { type: 'boolean' })
  b.variable(bed, 'Occupied', { type: 'boolean' })
  b.variable(place, 'Staffing level', { states: ['adequate', 'short'] })

  // relationships
  b.relationship('prescribes', physician, order, '1', '*')
  b.relationship('is for', order, patient, '*', '1')
  b.relationship('specifies', order, drug, '*', '1')
  b.relationship('verifies', pharmacist, order, '1', '*')
  b.relationship('prepares', pharmacist, container, '1', '*')
  b.relationship('contains', container, drug, '*', '1')
  const assigned = b.relationship('is assigned to', nurse, patient, '1..*', '*')
  b.variable(assigned, 'Shift', { states: ['day', 'late', 'night'] })
  b.variable(assigned, 'Handover done', { type: 'boolean' })
  b.relationship('programs', nurse, pump, '1', '*')
  b.relationship('hangs', pump, container, '1', '0..1')
  const delivers = b.relationship('delivers through', pump, line, '1', '1')
  b.variable(delivers, 'Coupling', { states: ['secure', 'loose'] })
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
  b.feedback('Pump status', cPump, cNurse)
  b.feedback('Patient status', proc, cNurse, { sensor: 'Vital signs monitor' })
  return b.project
}
