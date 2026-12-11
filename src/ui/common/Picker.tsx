import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChipLabel } from './ChipLabel'
import { generateUcaText } from '../../model/uca/ucaText'
import { useStore } from '../../state/store'
import { type Id, type Item, kindName } from '../../model/base/ids'
import { VIEW_OF } from './viewOfKind'
import { useIds, useLabels, useProject } from './projectHooks'
import { ItemCard, summary } from './ItemCard'



/** Kinds whose chip already shows the name, so the title line is left out. */
/** Kinds whose chip already shows their name, so the title is not repeated beside it. */
export const NAMED = new Set<string>(['variable', 'entity', 'relationship', 'operation'])

/** Default heading of a picker: what kind of item is being chosen. */
const chooseWhat = (options: Item[]) => {
  const kinds = [...new Set(options.map((o) => o.kind))]
  if (kinds.length !== 1) return 'Choose an item'
  const k = kindName(kinds[0]).toLowerCase()
  return `Choose ${/^[aeiou]/.test(k) ? 'an' : 'a'} ${k}`
}

/** Searchable item picker: each option shows label, title and a summary; the highlighted one is previewed as a full card. */
export function Picker({ options, onPick, children, className, create, autoOpen, onClose, prompt }: { options: Item[]; onPick: (id: Id | null) => void; children: ReactNode; className?: string; create?: { label: string; run: () => void }; /** open on mount (for a picker shown as a second step) */ autoOpen?: boolean; onClose?: () => void; /** what is being chosen, shown above the search box ("Add to which entity?") */ prompt?: string }) {
  const p = useProject()
  const labels = useLabels()
  const ids = useIds()
  const goto = useStore((s) => s.goto)
  const btn = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const text = (it: Item) => it.title || (it.kind === 'uca' ? generateUcaText(p, labels, it) : '')
  const hits = useMemo(() => {
    const t = q.toLowerCase().split(/\s+/).filter(Boolean)
    return options.filter((o) => { const s = `${labels[o.id]} ${ids[o.id]} ${text(o)} ${kindName(o.kind)} ${summary(p, labels, o)}`.toLowerCase(); return t.every((w) => s.includes(w)) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, options, labels, p])
  // variables are listed under the entity, relationship, controller or feedback they belong to (as in the condition picker)
  const byOwner = options.length > 0 && options.every((o) => o.kind === 'variable')
  const owner = (o: Item) => (o.kind === 'variable' && o.parent && p.items[o.parent] ? o.parent : '')
  const shown = useMemo(() => {
    if (!byOwner) return hits
    const order = [...new Set(hits.map(owner))]
    return order.flatMap((g) => hits.filter((o) => owner(o) === g))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hits, byOwner])
  const reset = () => { setAt(null); setQ(''); setSel(0) }
  const close = () => { reset(); onClose?.() }
  const pick = (id: Id | null) => { onPick(id); close() }
  const editors = useStore((s) => s.editing.length)
  useEffect(reset, [editors]) // eslint-disable-line react-hooks/exhaustive-deps -- an editor opened from the preview card replaces the picker
  useEffect(() => {
    if (!at) return
    const down = (e: MouseEvent) => { if (!(e.target as Element).closest('.picker-pop') && !btn.current?.contains(e.target as Node)) close() }
    window.addEventListener('mousedown', down, true)
    return () => window.removeEventListener('mousedown', down, true)
  }, [at])
  const open = () => {
    const r = btn.current!.getBoundingClientRect()
    const w = window.innerWidth >= 780 ? 740 : 380
    setAt({ x: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), y: r.bottom + 4 })
  }
  useEffect(() => { if (autoOpen) open() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const mixed = new Set(options.map((o) => o.kind)).size > 1
  const cur = shown[Math.min(sel, shown.length - 1)]
  const wide = window.innerWidth >= 780
  const heading = prompt ?? chooseWhat(options)
  return (
    <>
      <button ref={btn} type="button" className={'picker-btn ' + (className ?? '')} onClick={() => (at ? close() : open())}>{children}</button>
      {at && createPortal(
        <div className="picker-pop" style={{ left: at.x, top: at.y, maxHeight: Math.max(240, window.innerHeight - at.y - 12) }}>
          <div className="picker-list">
            <button type="button" className="pk-close" title="Close" aria-label="Close" onClick={close}>×</button>
            <div className="pk-prompt">{heading}</div>
            <input autoFocus placeholder="Search to narrow the list…" value={q}
              onChange={(e) => { setQ(e.target.value); setSel(0) }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, shown.length - 1)) }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(sel - 1, 0)) }
                else if (e.key === 'Enter' && cur) pick(cur.id)
                else if (e.key === 'Escape') close()
              }} />
            <ul>
              {create && <li className="pk-create" onClick={() => { close(); create.run() }}>{create.label}</li>}
              {shown.map((o, n) => { const g = byOwner ? owner(o) : '', head = byOwner && (n === 0 || owner(shown[n - 1]) !== g), po = p.items[g]; return (
                <Fragment key={o.id}>{head && <li className={'pk-group' + (po ? ' k-' + po.kind : '')}>{po ? <ChipLabel it={po} label={labels[g]} /> : 'Other variables'}</li>}
                <li className={(n === sel ? 'on' : '') + (byOwner ? ' pk-in' : '')} ref={(el) => { if (el && n === sel) el.scrollIntoView({ block: 'nearest' }) }} onMouseEnter={() => setSel(n)} onClick={() => pick(o.id)}>
                  <span className={'chip k-' + o.kind}><ChipLabel it={o} label={labels[o.id]} /></span>
                  <span className="pk-main">
                    {!NAMED.has(o.kind) && <span className="pk-title">{text(o) || <i className="muted">{kindName(o.kind)}</i>}</span>}
                    <span className="pk-sub">{[mixed && kindName(o.kind), summary(p, labels, o)].filter(Boolean).join(' · ')}</span>
                  </span>
                </li></Fragment>
              ) })}
              {hits.length === 0 && <li className="muted">No matches</li>}
            </ul>
          </div>
          {wide && cur && <div className="picker-card"><ItemCard it={cur} p={p} labels={labels} go={(t) => { close(); goto(VIEW_OF[p.items[t].kind], t) }} /></div>}
        </div>,
        document.body,
      )}
    </>
  )
}

/** Searchable picker for a fixed set of values (same popup as `Picker`, without the preview card). */
export function ChoicePicker<T extends string>({ options, value, onPick, icon, label = (v) => v }: { options: readonly T[]; value: T; onPick: (v: T) => void; icon?: (v: T) => ReactNode; label?: (v: T) => string }) {
  const btn = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number; w: number } | null>(null)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const hits = options.filter((o) => label(o).toLowerCase().includes(q.toLowerCase()))
  const close = () => { setAt(null); setQ(''); setSel(0) }
  const pick = (v: T) => { onPick(v); close() }
  useEffect(() => {
    if (!at) return
    const down = (e: MouseEvent) => { if (!(e.target as Element).closest('.picker-pop') && !btn.current?.contains(e.target as Node)) close() }
    window.addEventListener('mousedown', down, true)
    return () => window.removeEventListener('mousedown', down, true)
  }, [at])
  const open = () => {
    const r = btn.current!.getBoundingClientRect()
    setAt({ x: r.left, y: r.bottom + 4, w: Math.max(r.width, 160) })
    setSel(Math.max(0, options.indexOf(value)))
  }
  const cur = hits[Math.min(sel, hits.length - 1)]
  return (
    <>
      <button ref={btn} type="button" className="picker-btn choice-btn" onClick={() => (at ? close() : open())}>{icon?.(value)}<span>{label(value)}</span><span className="caret">▾</span></button>
      {at && createPortal(
        <div className="picker-pop choice-pop" style={{ left: at.x, top: at.y, width: at.w }}>
          <div className="picker-list">
            <button type="button" className="pk-close" title="Close" aria-label="Close" onClick={close}>×</button>
            <input autoFocus placeholder="Search options…" value={q}
              onChange={(e) => { setQ(e.target.value); setSel(0) }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, hits.length - 1)) }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(sel - 1, 0)) }
                else if (e.key === 'Enter' && cur) pick(cur)
                else if (e.key === 'Escape') close()
              }} />
            <ul>
              {hits.map((o, n) => (
                <li key={o} className={n === sel ? 'on' : ''} onMouseEnter={() => setSel(n)} onClick={() => pick(o)}>
                  {icon?.(o)}<span className="pk-title">{label(o)}</span>
                </li>
              ))}
              {hits.length === 0 && <li className="muted">No matches</li>}
            </ul>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}


