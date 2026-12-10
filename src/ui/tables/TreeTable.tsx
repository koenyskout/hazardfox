import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { deleteItems, updateItem } from '../../model/project/edit'
import { Guides } from '../common/Guides'
import { group, indent, merge, moveItem, outdent, shift, split } from '../../model/project/restructure'
import { useStore } from '../../state/store'
import { cascadeSet, incoming, linkedTo } from '../../model/project/refs'
import { children, descendants, flatten, isLeaf } from '../../model/project/tree'
import { count, type Id, type Item, type ItemOf, type Kind, kindName, type Patch } from '../../model/base/ids'
import { addItem, commit, select, toggled, useIds, useLabels, useProject } from '../common/projectHooks'
import { Modal } from '../common/Modal'
import { askText, showNotice } from '../common/dialogs'
import { ReviewDot } from '../review/Review'
import { Icon, StatusIcon } from '../../render/Icon'
import { ChipLabel } from '../common/ChipLabel'
import { ItemHover } from '../common/Ref'
import { SearchBox, useItemMatcher } from '../common/search'



type Dialog = null | { type: 'split'; id: Id } | { type: 'delete'; ids: Id[] }

interface TreeTableProps<K extends Kind> {
  kind: K
  /** Extra cell content per row (e.g. linked losses). */
  extra?: (it: ItemOf<K>) => ReactNode
  extraHeader?: string
  extra2?: (it: ItemOf<K>) => ReactNode
  extra2Header?: string
  empty?: string
  /** Defaults applied to newly created items. */
  defaults?: Patch<K>
}

function dropPos(e: React.DragEvent<HTMLElement>): 'before' | 'after' | 'into' {
  const r = e.currentTarget.getBoundingClientRect()
  const y = (e.clientY - r.top) / r.height
  return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
}

export function TreeTable<K extends Kind>({ kind, extra, extraHeader, extra2, extra2Header, empty, defaults }: TreeTableProps<K>) {
  const p = useProject()
  const labels = useLabels()
  const idLabels = useIds()
  const selected = useStore((s) => s.selected)
  const [multi, setMulti] = useState<Set<Id>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<Id>>(new Set())
  const [dialog, setDialog] = useState<Dialog>(null)
  const [query, setQuery] = useState('')
  const matches = useItemMatcher(query)
  const [drop, setDrop] = useState<{ id: Id; pos: 'before' | 'after' | 'into' } | null>(null)
  const dragId = useRef<Id | null>(null)
  const refs = useRef<Record<Id, HTMLInputElement | null>>({})

  const wide = kind === 'entity' || kind === 'node' // their label is the title, so it needs room
  const rows = useMemo(() => {
    const all = flatten(p, kind)
    if (matches) { // matches and the ancestors that lead to them; collapsing is ignored
      const keep = new Set<Id>()
      for (const { item } of all) if (matches(item)) for (let x: Item | undefined = item; x && !keep.has(x.id); x = x.parent ? p.items[x.parent] : undefined) keep.add(x.id)
      return all.filter(({ item }) => keep.has(item.id))
    }
    const hidden = new Set<Id>()
    return all.filter(({ item }) => {
      if (item.parent && (hidden.has(item.parent) || collapsed.has(item.parent))) {
        hidden.add(item.id)
        return false
      }
      return true
    })
  }, [p, kind, collapsed, matches])

  const focusRow = (id: Id) => setTimeout(() => refs.current[id]?.focus(), 0)
  const add = (parent: Id | null, index?: number) => {
    const newId = addItem(kind, { ...defaults, parent } as Patch<K>, index)
    setMulti(new Set([newId]))
    focusRow(newId)
  }
  const siblingIndex = (it: Item) => children(p, it.parent, kind).findIndex((x) => x.id === it.id)

  const click = (e: React.MouseEvent, id: Id) => {
    select(id)
    setMulti((m) => {
      if (e.metaKey || e.ctrlKey) {
        const n = new Set(m)
        n.has(id) ? n.delete(id) : n.add(id)
        return n
      }
      if (e.shiftKey && selected) {
        const ids = rows.map((r) => r.item.id)
        const a = ids.indexOf(selected)
        const b = ids.indexOf(id)
        return new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1))
      }
      return new Set([id])
    })
  }

  const onKey = (e: KeyboardEvent, it: Item, i: number) => {
    const mod = e.metaKey || e.ctrlKey
    if (e.key === 'Enter') {
      e.preventDefault()
      if (!e.shiftKey && !String((it as { title?: string }).title ?? '').trim()) return // no new item below an empty one
      e.shiftKey ? add(it.id) : add(it.parent, siblingIndex(it) + 1)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      commit((q) => (e.shiftKey ? outdent(q, it.id) : indent(q, it.id)))
      focusRow(it.id)
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      commit((q) => shift(q, it.id, e.key === 'ArrowUp' ? -1 : 1))
      focusRow(it.id)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const t = rows[i + (e.key === 'ArrowUp' ? -1 : 1)]
      if (t) {
        select(t.item.id)
        setMulti(new Set([t.item.id]))
        focusRow(t.item.id)
      }
    } else if (mod && e.key === 'Backspace') {
      e.preventDefault()
      setDialog({ type: 'delete', ids: multi.size ? [...multi] : [it.id] })
    } else if (mod && e.key.toLowerCase() === 'g') {
      e.preventDefault()
      if (multi.size) askGroup()
    }
  }

  const dropOn = (target: Item, pos: 'before' | 'after' | 'into') => {
    const id = dragId.current
    dragId.current = null
    setDrop(null)
    if (!id || id === target.id) return
    commit((q) => {
      if (pos === 'into') return moveItem(q, id, target.id, children(q, target.id, kind).length)
      const idx = children(q, target.parent, kind).filter((x) => x.id !== id).findIndex((x) => x.id === target.id)
      return moveItem(q, id, target.parent, pos === 'before' ? idx : idx + 1)
    })
  }

  const ids = [...multi].filter((id) => p.items[id])
  const one = ids.length === 1 ? p.items[ids[0]] : null

  const attempt = (run: () => void) => { try { run() } catch (e) { showNotice((e as Error).message, 'Cannot do that') } }
  const askGroup = async () => {
    const title = await askText({ title: `Group ${count(ids.length, kindName(kind).toLowerCase())} under a new parent`, label: 'Parent title', confirm: 'Group' })
    if (title !== null) attempt(() => commit((q) => group(q, ids, title).project))
  }
  const askMerge = async () => {
    const title = await askText({ title: `Merge ${ids.length} items into ${labels[ids[0]] ?? ''}`, label: 'Title of merged item', initial: p.items[ids[0]]?.title, confirm: 'Merge' })
    if (title !== null) attempt(() => commit((q) => merge(q, ids, title)))
  }

  return (
    <div className="tree">
      <div className="toolbar">
        <button onClick={() => add(null)}><Icon name="plus" /> Add {kindName(kind).toLowerCase()}</button>
        <button disabled={!one} onClick={() => one && add(one.id)}><Icon name="plus" /> Child</button>
        <span className="sep" />
        <button disabled={ids.length < 1} onClick={() => askGroup()} title="Put the selected items under a new parent (Ctrl+G)"><Icon name="group" /> Group…</button>
        <button disabled={!one} title="Replace the selected item by several, dividing its links" onClick={() => one && setDialog({ type: 'split', id: one.id })}><Icon name="split" /> Split…</button>
        <button disabled={ids.length < 2} title="Combine the selected items into one with all their links" onClick={() => askMerge()}><Icon name="merge" /> Merge…</button>
        <span className="sep" />
        <button disabled={ids.length < 1} className="icon-btn danger" aria-label="Delete" onClick={() => setDialog({ type: 'delete', ids })} title="Delete (Ctrl+Backspace)"><Icon name="trash" size={16} /></button>
        <SearchBox value={query} onChange={setQuery} count={`${rows.filter((r) => matches?.(r.item)).length} found`} />
        <span className="hint">Enter: new item · Tab / ⇧Tab: indent / outdent · Alt+↑↓: move up / down · or drag to reorder</span>
      </div>
      <div className="rows">
        <div className="row head">
          <span className={'lbl' + (wide ? ' wide' : '')}>ID</span>
          <span className="ttl">Title</span>
          {extraHeader && <span className="ext">{extraHeader}</span>}
          {extra2Header && <span className="ext ext2">{extra2Header}</span>}
        </div>
        {rows.length === 0 && query && <div className="empty">No match.</div>}
        {rows.length === 0 && !query && <div className="empty">{empty ? empty + ' ' : ''}Start with “Add {kindName(kind).toLowerCase()}” above.</div>}
        {rows.map(({ item, depth }, i) => {
          const hasKids = !isLeaf(p, item.id)
          const sel = multi.has(item.id)
          return (
            <div
              key={item.id}
              className={'row' + (sel ? ' sel' : '') + (selected === item.id ? ' cur' : '') + (drop?.id === item.id ? ' drop-' + drop.pos : '')}
              draggable
              onDragStart={() => (dragId.current = item.id)}
              onDragOver={(e) => {
                e.preventDefault()
                setDrop({ id: item.id, pos: dropPos(e) })
              }}
              onDragLeave={() => setDrop(null)}
              onDrop={(e) => {
                e.preventDefault()
                dropOn(item, dropPos(e))
              }}
              onClick={(e) => click(e, item.id)}
            >
              <span className={'lbl' + (wide ? ' wide' : '')}><span className={'chip k-' + item.kind}><ChipLabel it={item} label={idLabels[item.id]} /></span></span>
              <span className="ttl">
                <Guides depth={depth} step={20} next={rows[i + 1]?.depth ?? 0} />
                <button
                  className={'twisty' + (hasKids ? '' : ' none')}
                  onClick={(e) => {
                    e.stopPropagation()
                    setCollapsed((c) => {
                      const n = new Set(c)
                      n.has(item.id) ? n.delete(item.id) : n.add(item.id)
                      return n
                    })
                  }}
                >
                  {collapsed.has(item.id) ? '▸' : '▾'}
                </button>
                <input
                  ref={(el) => void (refs.current[item.id] = el)}
                  value={item.title}
                  title={item.title || undefined}
                  placeholder={`${kindName(kind)} title`}
                  onFocus={() => select(item.id)}
                  onChange={(e) => commit((q) => updateItem(q, item.id, { title: e.target.value }), 'title:' + item.id)}
                  onKeyDown={(e) => onKey(e, item, i)}
                />
                <StatusIcon status={item.status} onCycle={(status) => commit((q) => updateItem(q, item.id, { status }))} />
                <ReviewDot id={item.id} />
              </span>
              {extra && <span className="ext">{extra(item)}</span>}
              {extra2 && <span className="ext ext2">{extra2(item)}</span>}
            </div>
          )
        })}
      </div>

      {dialog?.type === 'split' && (
        <SplitDialog id={dialog.id} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === 'delete' && (
        <DeleteDialog ids={dialog.ids} onClose={() => setDialog(null)} />
      )}
    </div>
  )
}

function SplitDialog({ id, onClose }: { id: Id; onClose: () => void }) {
  const p = useProject()
  const labels = useLabels()
  const it = p.items[id]
  const [titles, setTitles] = useState(['', ''])
  const refs = linkedTo(p, id)
  const [assign, setAssign] = useState<Record<Id, number[]>>({})
  if (!it) return null
  const toggle = (ref: Id, i: number) =>
    setAssign((a) => ({ ...a, [ref]: toggled(a[ref] ?? [], i) }))
  const named = titles.map((t, i) => [t, i] as const).filter(([t]) => t.trim())
  return (
    <Modal title={`Split ${labels[id]} ${it.title}`} onClose={onClose} wide>
      <p>The original stays as the parent; the new items become its sub-items.</p>
      {titles.map((t, i) => (
        <label className="field" key={i}>
          Sub-item {i + 1}
          <input autoFocus={i === 0} value={t} onChange={(e) => setTitles(titles.map((x, j) => (j === i ? e.target.value : x)))} />
        </label>
      ))}
      <button onClick={() => setTitles([...titles, ''])}><Icon name="plus" size={12} /> Another</button>
      {refs.length > 0 && (
        <>
          <h4>Reassign links</h4>
          <p className="hint">Links you don’t assign stay on the parent.</p>
          <table className="plain">
            <tbody>
              {refs.map((r) => (
                <tr key={r.id}>
                  <td>{labels[r.id]} {r.title}</td>
                  {titles.map((t, i) => (
                    <td key={i}>
                      <label>
                        <input type="checkbox" checked={(assign[r.id] ?? []).includes(i)} onChange={() => toggle(r.id, i)} /> {t || `#${i + 1}`}
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <div className="actions">
        <button onClick={onClose}>Cancel</button>
        <button
          className="primary"
          disabled={named.length < 1}
          onClick={() => {
            const idx = new Map(named.map(([, i], n) => [i, n]))
            const mapped: Record<Id, number[]> = {}
            for (const [r, list] of Object.entries(assign)) mapped[r] = list.filter((i) => idx.has(i)).map((i) => idx.get(i)!)
            commit((q) => split(q, id, named.map(([t]) => t), mapped).project)
            onClose()
          }}
        >
          Split
        </button>
      </div>
    </Modal>
  )
}

export function DeleteDialog({ ids, onClose }: { ids: Id[]; onClose: () => void }) {
  const p = useProject()
  const labels = useLabels()
  const below = new Set(ids.flatMap((i) => descendants(p, i).map((d) => d.id)))
  for (const i of ids) below.delete(i)
  const dependents = [...cascadeSet(p, [...ids, ...below])].filter((i) => !ids.includes(i) && !below.has(i))
  const names = ids.map((i) => labels[i]).join(', ')
  const gone = new Set([...ids, ...below, ...dependents])
  const losing = [...new Set(ids.flatMap((i) => incoming(p, i).map((x) => x.id)))].filter((i) => !gone.has(i))
  const empty = ids.every((i) => { const it = p.items[i]; return it && it.kind !== 'uca' && !it.title.trim() }) && below.size === 0 && dependents.length === 0 && losing.length === 0
  useEffect(() => { if (empty) { commit((q) => deleteItems(q, ids)); onClose() } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const run = (promote: boolean) => {
    commit((q) => deleteItems(q, ids, promote ? { promote: true } : undefined))
    onClose()
  }
  return (
    <Modal title={`Delete ${names}?`} onClose={onClose}>
      {losing.length > 0 && <p className="muted">{losing.length > 1 ? 'These items lose' : 'This item loses'} the link to {ids.length > 1 ? 'them' : 'it'}: {losing.slice(0, 8).map((i, n) => <Fragment key={i}>{n > 0 && ', '}<ItemHover id={i}><b>{labels[i]}</b></ItemHover></Fragment>)}{losing.length > 8 && ` and ${losing.length - 8} more`}.</p>}
      {below.size > 0 ? (
        <div className="choices">
          <button className="choice" onClick={() => run(true)}>
            <Icon name="trash-keep" size={22} />
            <span><b>Delete only {ids.length > 1 ? 'these items' : 'this item'}</b><small>The {below.size} sub-item{below.size > 1 ? 's' : ''} move up one level and are kept.</small></span>
          </button>
          <button className="choice danger" onClick={() => run(false)}>
            <Icon name="trash-all" size={22} />
            <span><b>Delete with all sub-items</b><small>Removes {below.size} sub-item{below.size > 1 ? 's' : ''} as well.</small></span>
          </button>
        </div>
      ) : (
        losing.length === 0 && dependents.length === 0 && <p className="muted">Nothing else refers to {ids.length > 1 ? 'these items' : 'this item'}.</p>
      )}
      {dependents.length > 0 && (
        <p className="note-warn"><Icon name="warn" /> Also deleted because they depend on {ids.length > 1 ? 'these' : 'it'}: {dependents.map((i, n) => <Fragment key={i}>{n > 0 && ', '}<ItemHover id={i}><b>{labels[i]}</b></ItemHover></Fragment>)}</p>
      )}
      <div className="actions">
        <button onClick={onClose}>Cancel</button>
        {below.size === 0 && <button className="primary danger" autoFocus onClick={() => run(false)}>Delete</button>}
      </div>
    </Modal>
  )
}


