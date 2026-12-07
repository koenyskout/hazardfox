import type { NodeRole } from '../stpa/controlStructure'


export const ROLE_FILL: Record<NodeRole, string> = {
  controller: '#dbe7f5',
  process: '#f1ebe2',
  external: '#f3f4f6',
}

export const ROLE_STROKE: Record<NodeRole, string> = {
  controller: '#5b7a9f',
  process: '#a08a6a',
  external: '#9ca3af',
}

/** Sensors and actuators are drawn as small markers on their arrow, not as boxes. */
export const DEVICE_STYLE = { actuator: { fill: '#fef3c7', stroke: '#d97706' }, sensor: { fill: '#dcfce7', stroke: '#16a34a' } }

