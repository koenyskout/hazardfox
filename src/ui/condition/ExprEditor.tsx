import { elideAt } from '../../model/lang/instances'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { commit, useProject } from '../common/projectHooks'
import { updateItem } from '../../model/project/edit'
import { newDerivedName } from '../../model/operation/operations'
import { variableName } from '../../model/domain/names'
import { itemsOfKind } from '../../model/project/tree'
import type { Expr } from '../../model/expr/ast'
import type { Id, ItemOf } from '../../model/base/ids'
import type { Variable } from '../../model/domain/variable'
import { complete, type Completion, highlight } from '../../model/lang/text/highlight'
import { at, children, replaceAt, simplify } from '../../model/expr/walk'
import { HOLE } from '../../model/expr/build'
import { FeasibilityCheck } from './Feasibility'
import { formatExpr } from '../../model/lang/text/print'
import { bracketReader } from '../../model/lang/text/sentence'
import { namesOf, parseExpr } from '../../model/lang/text/parse'
import { checkError, type TypeCtx } from '../../model/lang/typing'
import { Env } from './ExprEnv'
import { Group } from './ExprRows'



/** Adds (or finds) a derived instance of the operation for "the House of opening": the instance the relationship leads to from the named one. */
export function useNavigate(op: ItemOf<'operation'>): Env['navigate'] {
  const p = useProject()
  return (from, rel, entity) => {
    const have = op.derived.find((q) => q.from === from && q.rel === rel && q.entity === entity)
    if (have) return have.name
    const name = newDerivedName(p, op, entity)
    commit((q) => updateItem(q, op.id, { derived: [...(q.items[op.id] as ItemOf<'operation'>).derived, { name, entity, from, rel }] }))
    return name
  }
}

/** The condition (the root, or a sub-condition); `null` while empty. Edits are always well typed: slots offer only what fits. */
export function ConditionEditor({ e, onChange, vars, head, ctx: given, bar, navigate, compact }: { /** no Rows/Text tabs (the caller offers text itself) */ compact?: boolean; e: Expr | null; onChange: (e: Expr | null) => void; vars?: Variable[]; head?: ReactNode; /** replaces the feasibility bar */ bar?: ReactNode; /** what names the condition may mention besides variables (an operation's parameters) */ ctx?: TypeCtx; navigate?: Env['navigate'] }) {
  const p = useProject()
  const [mode, setMode] = useState<'rows' | 'text'>('rows')
  const [bad, setBad] = useState(false)
  const root = e ?? HOLE
  const all = vars ?? itemsOfKind(p, 'variable')
  const ctx: TypeCtx = given ?? { p }
  const set = (x: Expr) => onChange(x.k === 'hole' ? null : x)
  // tidy up (single-member and/or, ...) once editing is over, i.e. when the dialog or panel closes
  const last = useRef({ e, onChange })
  const first = useRef(e)
  last.current = { e, onChange }
  useEffect(() => () => { const { e, onChange } = last.current; if (e && e !== first.current) { const s = simplify(e); if (JSON.stringify(s) !== JSON.stringify(e)) onChange(s) } }, [])
  const env: Env = {
    p, root, ctx, vars: all, navigate,
    newOk: ctx.primes ? () => true : undefined,
    edit: (path, to) => set(replaceAt(root, path, to)),
    // a quantifier around the condition (atom) the path is in
    wrap: (path, q) => {
      let k = 0
      let x: Expr | undefined = root
      while (x && k < path.length && (x.k === 'and' || x.k === 'or' || x.k === 'not' || x.k === 'quant' || x.k === 'ite' || x.k === 'imp' || x.k === 'iff')) { x = children(x)[path[k]]; k++ }
      const atom = path.slice(0, k)
      const inner = at(root, atom) ?? HOLE
      set(replaceAt(root, atom, { ...q, body: inner }))
    },
    remove: (path) => {
      if (!path.length) return set(HOLE)
      const parent = at(root, path.slice(0, -1))
      const i = path[path.length - 1]
      if (parent && (parent.k === 'and' || parent.k === 'or')) { const rest = parent.of.filter((_, j) => j !== i); set(replaceAt(root, path.slice(0, -1), rest.length === 1 ? rest[0] : { ...parent, of: rest })); return }
      set(replaceAt(root, path, HOLE))
    },
  }
  return (
    <div className="rule">
      {!compact && <div className="tx-tabs">
        <button type="button" className={mode === 'rows' ? 'on' : ''} onClick={() => setMode('rows')}>Rows</button>
        <button type="button" className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')} title="Edit the condition as text">Text</button>
      </div>}
      {mode === 'text'
        ? <><span className="rule-head">{head}</span><TextEdit e={root} ctx={ctx} onChange={set} onInvalid={setBad} /></>
        : <Group env={env} x={root} path={[]} head={head} top />}
      {bad && mode === 'text' && <div className="tx-msg">The text has errors; the check below is for the last valid condition.</div>}
      <div className={bad && mode === 'text' ? 'stale-check' : undefined}>{bar ?? (e && <FeasibilityCheck e={e} ctx={ctx} />)}</div>
    </div>
  )
}

export function TextEdit({ e, ctx, onChange, brief, onInvalid }: { e: Expr; ctx: TypeCtx; onChange: (e: Expr) => void; brief?: boolean; onInvalid?: (bad: boolean) => void }) {
  const { p } = ctx
  const name = (id: Id) => { const it = p.items[id]; return it?.kind === 'variable' ? variableName(p, it) : it?.title ?? '' }
  const canonical = e.k === 'hole' ? '' : formatExpr(elideAt(p, e, ctx.bindings), name, bracketReader(p))
  const [draft, setDraft] = useState(canonical)
  const [focus, setFocus] = useState(false)
  const [caret, setCaret] = useState(0)
  const [hi, setHi] = useState(0)
  const [shut, setShut] = useState(false)
  const [kept, setKept] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const nextCaret = useRef<number | null>(null)
  useEffect(() => { if (!focus && !kept) setDraft(canonical) }, [canonical, focus, kept])
  useLayoutEffect(() => { if (nextCaret.current !== null && area.current) { area.current.setSelectionRange(nextCaret.current, nextCaret.current); setCaret(nextCaret.current); nextCaret.current = null } })
  let parsed: Expr | null = null
  let error: string | null = null
  if (draft.trim()) { try { parsed = parseExpr(p, draft, namesOf(p), ctx.bindings); error = checkError(ctx, parsed) } catch (x) { error = (x as Error).message } }
  const commit = () => { setFocus(false); setKept(!!error); if (!draft.trim()) onChange(HOLE); else if (parsed && !error) onChange(parsed) }
  useEffect(() => { onInvalid?.(!!error) }, [error]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onInvalid?.(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => namesOf(p), [p])
  const segs = useMemo(() => highlight(p, draft, names), [p, draft, names])
  const items = focus && !shut ? complete(p, draft, caret, names) : []
  const accept = (c: Completion) => {
    nextCaret.current = c.from + c.insert.length - c.back
    setDraft(draft.slice(0, c.from) + c.insert + draft.slice(caret))
    setHi(0)
    area.current?.focus()
  }
  const sync = (el: HTMLTextAreaElement) => { setCaret(el.selectionStart) }
  const splice = (from: number, to: number, insert: string) => { nextCaret.current = from + insert.length; setDraft(draft.slice(0, from) + insert + draft.slice(to)); setShut(false); setHi(0) }
  /** Enter continues the bullet list; Enter or Backspace on an empty bullet goes up to the enclosing list's bullet. */
  const smart = (ev: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const el = ev.currentTarget
    if (el.selectionStart !== el.selectionEnd || ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return false
    const at = el.selectionStart, ls = draft.lastIndexOf('\n', at - 1) + 1
    const m = /^(\s*)(∧|∨|\/\\|\\\/)(\s*)(.*)$/.exec(draft.slice(ls, at))
    if (!m) return false
    const [, ind, bullet, gap, rest] = m
    if (ev.key === 'Backspace') {
      if (rest || gap.length > 1) return false
      const up = draft.slice(0, ls).split('\n').reverse().map((l) => /^(\s*)(∧|∨|\/\\|\\\/)\s/.exec(l)).find((x) => x && x[1].length < ind.length)
      splice(ls, at, up ? up[1] + up[2] + ' ' : '')
      return true
    }
    if (ev.key !== 'Enter') return false
    if (!rest) { const up = draft.slice(0, ls).split('\n').reverse().map((l) => /^(\s*)(∧|∨|\/\\|\\\/)\s/.exec(l)).find((x) => x && x[1].length < ind.length); splice(ls, at, up ? up[1] + up[2] + ' ' : ''); return true }
    splice(at, at, rest.trimEnd().endsWith(':') ? '\n' + ind + '  ' + ' '.repeat(bullet.length + 1) + bullet + ' ' : '\n' + ind + bullet + ' ')
    return true
  }
  const key = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (ev.key === ' ' && ev.ctrlKey) { ev.preventDefault(); setShut(false); return }
    if (items.length) {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); setHi((h) => (h + 1) % items.length); return }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); setHi((h) => (h + items.length - 1) % items.length); return }
      if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); accept(items[Math.min(hi, items.length - 1)]); return }
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); setShut(true); return }
    }
    if ((ev.key === 'Enter' || ev.key === 'Backspace') && smart(ev)) ev.preventDefault()
  }
  return (
    <div>
      <div className="tx">
        <pre aria-hidden>{segs.map((s, i) => s.role ? <span key={i} className={'tx-' + s.role}>{s.text}</span> : s.text)}{'\u200b'}</pre>
        <textarea ref={area} spellCheck={false} value={draft} onFocus={(x) => { setFocus(true); sync(x.currentTarget) }}
          onChange={(x) => { setDraft(x.target.value); sync(x.target); setShut(false); setHi(0) }}
          onSelect={(x) => sync(x.currentTarget)} onKeyDown={key} onBlur={commit} />
        {items.length > 0 && (
          <ul className="tx-comp" onMouseDown={(ev) => ev.preventDefault()}>
            {items.map((c, i) => <li key={c.kind + c.text} className={i === hi ? 'hi' : ''} onMouseEnter={() => setHi(i)} onClick={() => accept(c)}><span className={'tx-k tx-k-' + c.kind}>{c.kind === 'event' ? 'action' : c.kind === 'definition' ? 'condition' : c.kind}</span>{c.text}</li>)}
          </ul>
        )}
      </div>
      {error ? <div className="tx-msg">{!focus && 'Not applied, the condition keeps its previous meaning: '}{error}</div> : brief ? null : <div className="tx-hint">Write variables by name, combined with <code>and</code> / <code>or</code> (aligned lists), <code>not</code>, <code>some|all|no name in Entity: …</code>, <code>x between a and b</code>, <code>x in {'{a, b}'}</code>, <code>heldFor(c) ≥ 5 s</code>, <code>text("…")</code>. Tab or Enter completes; Ctrl+Space suggests.</div>}
    </div>
  )
}


