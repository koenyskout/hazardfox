import { and, eq, every, is, none, primed, some, val } from '../../core/expr'
import { projectBuilder } from '../build'
import { predicateOf } from '../../core/relations'
import type { Project } from '../../core/types'

/** Level crossing with several trains: shows many-instance entities and some / every / no conditions. */
export function crossingExampleProject(): Project {
  const b = projectBuilder({
    name: 'Level crossing (several trains)',
    description: 'A gate controller closes a level crossing for road traffic when trains approach. Several trains share the line, so the conditions say "some", "every" or "no" train (entity Train is marked as having several instances; relationship "approaches" is many-to-one).',
  })
  const { add } = b

  const L1 = b.loss('Collision between a train and a road vehicle or pedestrian')
  const L2 = b.loss('Road traffic is blocked unnecessarily')
  const H1 = b.hazard('Gate is open while some train is approaching or on the crossing', [L1])
  const H2 = b.hazard('Gate is closed while no train is near the crossing', [L2])
  b.constraint('Gate must be closed whenever some train is approaching or on the crossing', H1)
  b.constraint('Gate must open when no train is near the crossing', H2)

  const train = add('entity', { title: 'Train', many: true })
  const crossing = add('entity', { title: 'Crossing' })
  const gate = add('entity', { title: 'Gate', parent: crossing, relation: 'part' })
  const vPos = add('variable', { title: 'Position', parent: train, states: ['far', 'approaching', 'on crossing'], definition: 'Where the train is relative to the crossing.' })
  const rel = b.relationship('approaches', train, crossing, '*', '1')
  const vNear = predicateOf(b.project, rel)!.id
  const track = add('entity', { title: 'Track', many: true })
  const vOcc = add('variable', { title: 'Occupied', parent: track, type: 'boolean', definition: 'A train is on the crossing part of this track.' })
  const runsOn = b.relationship('runs on', train, track, '*', '1')
  const vGate = add('variable', { title: 'Gate position', parent: gate, states: ['open', 'closed'] })

  // Operations: a row without a prime is a precondition (checked against the old state; only what makes the operation possible, never what makes it safe: the analysis finds that), rows `x' = e` the postcondition.
  const tp = [{ name: 'train', entity: train }]
  const opLower = add('operation', { title: 'Lower', params: [{ name: 'gate', entity: gate }], pre: is(vGate, 'open'), post: [eq(primed(vGate), val('closed'))] })
  const opRaise = add('operation', { title: 'Raise', params: [{ name: 'gate', entity: gate }], pre: is(vGate, 'closed'), post: [eq(primed(vGate), val('open'))] })
  add('operation', { title: 'Train approaches', spontaneous: true, params: tp, pre: is(vPos, 'far', 'train'), post: [eq(primed(vPos, 'train'), val('approaching')), eq(primed(vNear, 'train'), val('true'))] })
  // The track is not named in an event: it is the one the train runs on (a derived instance found through the relationship).
  const tt = [{ name: 'track', entity: track, from: 'train', rel: runsOn }]
  add('operation', { title: 'Train enters crossing', spontaneous: true, params: tp, derived: tt, pre: is(vPos, 'approaching', 'train'), post: [eq(primed(vPos, 'train'), val('on crossing')), eq(primed(vOcc, 'track'), val('true'))] })
  add('operation', { title: 'Train leaves crossing', spontaneous: true, params: tp, derived: tt, pre: is(vPos, 'on crossing', 'train'), post: [eq(primed(vPos, 'train'), val('far')), eq(primed(vNear, 'train'), val('false')), eq(primed(vOcc, 'track'), val('false'))] })

  const ctrl = b.node('Gate controller', 'controller')
  const gateNode = b.node('Crossing gate', 'process', { entities: [gate, crossing] })
  const trains = b.node('Trains', 'external', { entities: [train] })
  const lower = b.ca('Lower gate', ctrl, gateNode, { actuator: 'Gate motor', affects: [vGate], operation: opLower, duration: 'instantaneous' })
  const raise = b.ca('Raise gate', ctrl, gateNode, { actuator: 'Gate motor', affects: [vGate], operation: opRaise, duration: 'instantaneous' })
  const fbTrain = add('feedback', { title: 'Train detection', from: trains, to: ctrl, sensor: 'Track sensors' })
  add('feedback', { title: 'Gate position', from: gateNode, to: ctrl, sensor: 'Gate end switches' })
  const sPos = add('variable', { layer: 'signal', parent: fbTrain, about: vPos, title: 'Train detected', states: ['far', 'approaching', 'on crossing'] })
  void sPos
  add('variable', { layer: 'belief', parent: ctrl, about: vPos, title: 'Train position', states: ['far', 'approaching', 'on crossing', 'unknown'] })
  add('variable', { layer: 'belief', parent: ctrl, about: vNear, title: 'Train approaching', type: 'boolean' })
  add('variable', { layer: 'belief', parent: ctrl, about: vGate, title: 'Gate position', states: ['open', 'closed', 'unknown'] })

  const t = (q: typeof some, ...body: Parameters<typeof and>) => q(q === some ? 'tr1' : 't1', train, and(...body))
  b.set(H1, { when: t(some, is(vGate, 'open'), is(vNear, 'true', 'tr1')) })
  b.set(H2, { when: t(none, is(vGate, 'closed'), is(vNear, 'true', 't1')) })
  const u1 = b.uca(raise, 'provided', { hazards: [H1], when: t(some, is(vPos, 'approaching', 'tr1')), constraint: 'Controller must not raise the gate while some train is approaching' })
  const u2 = b.uca(raise, 'provided', { hazards: [H1], when: t(some, is(vPos, 'on crossing', 'tr1')), constraint: 'Controller must not raise the gate while some train is on the crossing' })
  b.uca(lower, 'not-provided', { hazards: [H1], when: t(some, is(vNear, 'true', 'tr1')), constraint: 'Controller must lower the gate when some train approaches the crossing' })
  b.uca(lower, 'provided', { hazards: [H2], when: t(every, is(vPos, 'far', 't1')), constraint: 'Controller must not lower the gate while every train is far away' })
  b.uca(raise, 'not-provided', { hazards: [H2], when: t(none, is(vNear, 'true', 't1'), is(vGate, 'closed')), constraint: 'Controller must raise the gate when no train approaches the crossing' })

  b.scenario(u1, 'A second train approaches while the first one is leaving: the controller keeps one "approaching" flag and clears it when the first train has passed', { cause: 'process-model', element: ctrl })
  b.scenario(u2, 'The track sensor only reports the first train of a convoy, so the controller does not know that another train is still on the crossing', { cause: 'feedback', element: trains })
  b.requirement('The controller shall count approaching trains and keep the gate closed until the count is zero', u1)
  return b.project
}
