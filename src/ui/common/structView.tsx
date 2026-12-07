import { useSyncExternalStore } from 'react'
import { getSetting, setSetting } from '../../state/settings'

export type StructView = 'nested' | 'dotted'
const subs = new Set<() => void>()
let mode: StructView = getSetting('structview') === 'dotted' ? 'dotted' : 'nested'
const set = (m: StructView) => { mode = m; setSetting('structview', m); subs.forEach((f) => f()) }

export const useStructView = (): StructView => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => mode)

/** How struct fields are listed: grouped under their struct names, or flat with dotted names. */
export function StructViewToggle() {
  const m = useStructView()
  return (
    <span className="struct-toggle muted" title="How struct fields are listed">
      Struct fields:{' '}
      <button className={m === 'nested' ? 'on' : ''} onClick={() => set('nested')}>nested</button>
      <button className={m === 'dotted' ? 'on' : ''} onClick={() => set('dotted')}>dotted</button>
    </span>
  )
}
