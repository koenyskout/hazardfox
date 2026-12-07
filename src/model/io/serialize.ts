import { syncParts } from '../ops/parts'
import { emptyProject, makeItem } from '../project/create'
import { groupKey } from '../project/tree'
import { Lane, type LaneJSON } from '../trace/lane'
import { type Item, KINDS, type Patch } from '../base/ids'
import type { Project } from '../project/item'


const sortKeys = (_: string, v: unknown) =>
  v instanceof Map
    ? [...v].sort(([a], [b]) => (a.key < b.key ? -1 : 1)).map(([lane, value]) => ({ lane, value }))
    : v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
    : v

/** Stable, diff-friendly JSON: items as an ordered array, keys sorted. */
export function serialize(p: Project): string {
  const items = Object.values(p.items).sort(
    (a, b) =>
      KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
      (groupKey(a) < groupKey(b) ? -1 : groupKey(a) > groupKey(b) ? 1 : 0) ||
      a.rank - b.rank,
  )
  return JSON.stringify({ app: 'hazardfox', schema: p.schema, meta: p.meta, items, ...(Object.keys(p.rangeTypes ?? {}).length ? { rangeTypes: p.rangeTypes } : {}), ...(Object.keys(p.enumTypes ?? {}).length ? { enumTypes: p.enumTypes } : {}), ...(Object.keys(p.symbolicTypes ?? {}).length ? { symbolicTypes: p.symbolicTypes } : {}), ...(Object.keys(p.structTypes ?? {}).length ? { structTypes: p.structTypes } : {}), ...(Object.keys(p.reviews ?? {}).length ? { reviews: p.reviews } : {}) }, sortKeys, 2) + '\n'
}

export function deserialize(text: string): Project {
  const raw = JSON.parse(text)
  if (raw?.app !== 'hazardfox') throw new Error('Not a HazardFox project file')
  if (raw.schema !== 2) throw new Error(`Unsupported schema version ${raw.schema}`)
  const p = emptyProject()
  p.meta = { ...p.meta, ...raw.meta }
  for (const it of raw.items as Item[]) p.items[it.id] = it.kind === 'scenario' || it.kind === 'hazard' || it.kind === 'node' || it.kind === 'ca' || it.kind === 'feedback' || it.kind === 'information' || it.kind === 'uca' || it.kind === 'variable' || it.kind === 'operation' || it.kind === 'definition' ? (makeItem(it.kind, it as Patch<typeof it.kind>) as Item) : it
  for (const it of Object.values(p.items)) if (it.kind === 'scenario') {
    it.trace.lanes = (it.trace.lanes as unknown as LaneJSON[]).map(Lane.fromJSON)
    for (const st of it.trace.steps) st.values = new Map((st.values as unknown as { lane: LaneJSON; value: string }[]).map((x) => [Lane.fromJSON(x.lane), x.value]))
  }
  if (raw.rangeTypes) p.rangeTypes = raw.rangeTypes
  if (raw.enumTypes) p.enumTypes = raw.enumTypes
  if (raw.symbolicTypes) p.symbolicTypes = raw.symbolicTypes
  if (raw.structTypes) p.structTypes = raw.structTypes
  for (const [id, r] of Object.entries((raw.reviews ?? {}) as NonNullable<Project['reviews']>)) if (p.items[id]) (p.reviews ??= {})[id] = r
  return syncParts(p)
}


