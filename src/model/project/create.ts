import { specOf, type Base, type Id, type ItemOf, type Kind, type Patch } from '../base/ids'
import type { Project } from './item'


const newId = (): Id =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`)

export const emptyProject = (): Project => ({
  schema: 2,
  meta: { name: 'Untitled analysis', description: '', author: '', strideEnabled: true },
  items: {},
  /** Every project knows Timestamp (periods run between two of them); editable and deletable like any other type. */
  symbolicTypes: { Timestamp: { ordered: true, unique: false, monotonic: false, sequential: false, time: true } },
})

/** Generic range types every new analysis starts with; editable and deletable like any other. */
const DEFAULT_RANGE_TYPES: NonNullable<Project['rangeTypes']> = {
  Percentage: { min: 0, max: 100, unit: '%' },
  Temperature: { min: -50, max: 150, unit: '°C' },
  Length: { min: 0, max: 100, unit: 'm' },
  Speed: { min: 0, max: 100, unit: 'm/s' },
  Time: { min: 0, max: 3600, unit: 's' },
}

/** A fresh analysis: empty, with the default range types. */
export const newProject = (): Project => ({ ...emptyProject(), rangeTypes: structuredClone(DEFAULT_RANGE_TYPES) })

const defaultsOf = (kind: Kind): object => {
  const f = specOf(kind)?.defaults
  if (!f) throw new Error(`item kind '${kind}' is not registered (import model/schema/register)`)
  return f()
}

/** Build a fully defaulted item of the given kind. */
export function makeItem<K extends Kind>(kind: K, init: Patch<K> = {} as Patch<K>): ItemOf<K> {
  const base: Base<K> = {
    id: newId(),
    parent: null,
    rank: Number.MAX_SAFE_INTEGER,
    title: '',
    description: '',
    notes: '',
    status: 'draft',
    tags: [],
  }
  const it = { ...base, ...defaultsOf(kind), ...init, kind } as unknown as Record<string, unknown>
  specOf(kind)?.finish?.(it)
  return it as unknown as ItemOf<K>
}


