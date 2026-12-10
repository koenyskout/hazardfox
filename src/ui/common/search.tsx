import { useMemo } from 'react'
import type { Id, Item } from '../../model/base/ids'
import { kindName } from '../../model/base/ids'
import { renderText } from '../../model/project/labels'
import { generateUcaText } from '../../model/uca/ucaText'
import { useIds, useLabels, useProject } from './projectHooks'
import { Icon } from '../../render/Icon'

/** Text a search looks in: label, kind, every text field (mentions as labels), a UCA's sentence. */
function haystack(p: ReturnType<typeof useProject>, ids: Record<Id, string>, labels: Record<Id, string>, it: Item): string {
  const parts: string[] = [ids[it.id] ?? '', labels[it.id] ?? '', kindName(it.kind)]
  for (const v of Object.values(it as unknown as Record<string, unknown>)) {
    if (typeof v === 'string' && v) parts.push(renderText(labels, v))
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string' && x) parts.push(p.items[x] ? (labels[x] ?? '') : renderText(labels, x))
  }
  if (it.kind === 'uca') parts.push(generateUcaText(p, labels, it))
  return parts.join(' \n ').toLowerCase()
}

/** Matcher for a query: every word must occur; null when the query is empty. */
export function useItemMatcher(query: string): ((it: Item) => boolean) | null {
  const p = useProject()
  const ids = useIds()
  const labels = useLabels()
  return useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return null
    const cache = new Map<Id, string>()
    return (it: Item) => {
      let h = cache.get(it.id)
      if (h === undefined) cache.set(it.id, (h = haystack(p, ids, labels, it)))
      return words.every((w) => h!.includes(w))
    }
  }, [query, p, ids, labels])
}

export function SearchBox({ value, onChange, count }: { value: string; onChange: (v: string) => void; count?: string }) {
  return (
    <span className="searchbox">
      <input type="search" value={value} placeholder="Search…" aria-label="Search" onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onChange('')} />
      {value && <button className="icon-btn" title="Clear search" aria-label="Clear search" onClick={() => onChange('')}><Icon name="x" size={12} /></button>}
      {value && count && <span className="muted">{count}</span>}
    </span>
  )
}
