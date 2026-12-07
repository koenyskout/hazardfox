import { emptyProject, makeItem } from './create'
import { groupKey } from './tree'
import { type Item, KINDS, loadHooks, specOf, type Patch } from '../base/ids'
import type { Project } from './item'


const sortKeys = (_: string, v: unknown) =>
  v instanceof Map
    ? [...v].sort(([a], [b]) => (a.key < b.key ? -1 : 1)).map(([lane, value]) => ({ lane, value }))
    : v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
    : v

/** Project fields that are not named data of some concept (those are stored as they are, when not empty). */
const CORE = new Set(['schema', 'meta', 'items'])

/** Stable, diff-friendly JSON: items as an ordered array, keys sorted. */
export function serialize(p: Project): string {
  const items = Object.values(p.items).sort(
    (a, b) =>
      KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
      (groupKey(a) < groupKey(b) ? -1 : groupKey(a) > groupKey(b) ? 1 : 0) ||
      a.rank - b.rank,
  )
  return JSON.stringify({ app: 'hazardfox', schema: p.schema, meta: p.meta, items, ...Object.fromEntries(Object.entries(p).filter(([k, v]) => !CORE.has(k) && v && Object.keys(v as object).length)) }, sortKeys, 2) + '\n'
}

export function deserialize(text: string): Project {
  const raw = JSON.parse(text)
  if (raw?.app !== 'hazardfox') throw new Error('Not a HazardFox project file')
  if (raw.schema !== 2) throw new Error(`Unsupported schema version ${raw.schema}`)
  const p = emptyProject()
  p.meta = { ...p.meta, ...raw.meta }
  for (const it of raw.items as Item[]) p.items[it.id] = makeItem(it.kind, it as Patch<typeof it.kind>) as Item
  for (const it of Object.values(p.items)) (specOf(it.kind)?.revive as ((i: Item) => void) | undefined)?.(it)
  for (const [k, v] of Object.entries(raw)) if (!CORE.has(k) && k !== 'app' && k !== 'reviews') (p as unknown as Record<string, unknown>)[k] = v
  for (const [id, r] of Object.entries((raw.reviews ?? {}) as NonNullable<Project['reviews']>)) if (p.items[id]) (p.reviews ??= {})[id] = r
  return loadHooks().reduce((q, f) => f(q) as Project, p)
}


