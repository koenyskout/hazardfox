import { DomainSvg } from '../diagram/DomainSvg'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Select } from '../common/Select'
import { Modal } from '../common/Modal'
import { Cascade, type CGroup, type COpt } from '../common/Cascade'
import { ChipLabel, Icon } from '../common/Icon'
import { ItemHover, Ref } from '../common/Ref'
import { RichText, TextInput } from '../common/Fields'
import { useLabels, useProject } from '../common/hooks'
import { readRel, relName, renderText, shortName, variableName } from '../../model/core/labels'
import { isA, isPredicate } from '../../model/core/relations'
import { itemsOfKind } from '../../model/core/tree'
import { manyEndsOf, manyEntity } from '../../model/core/variables'
import { assignment, opCtx, postDiags } from '../../model/formal/operations'
import { QUANTIFIERS, QUANT_LABELS, TIME_UNITS, type Id, type Item, type ItemOf, type Project, type Quantifier, type Relationship, type TimeUnit, type Variable } from '../../model/core/types'
import { highlight, complete, type Completion } from '../../model/lang/textsyntax'
import { checkCondition, checkOperation, type Feasibility, type OpFeasibility } from '../../model/solver/smtIssues'
import { interruptSolver } from '../../model/solver/smtSolve'
import { simplify, HOLE, val, at, children, eq, ite, num, primed, variable, quant, replaceAt, walk } from '../../model/core/expr'
import { elideAt, isUnchanged, namesOf, formatExpr, parseExpr, printExpr } from '../../model/lang/text'
import { isTime, ANY, BOOL, check, checkError, fills, opsFor, scopeAt, slotType, typeOf, type Candidate, type Ctx, type Ty } from '../../model/lang/typing'
import { type CmpOp, type Expr, type Fn } from '../../model/core/types'

type Q = Extract<Expr, { k: 'quant' }>
type Edit = (path: number[], to: Expr) => void
interface Env { /** whether a variable at this path may be switched between its value before and after (postconditions) */ newOk?: (path: number[]) => boolean; p: Project; root: Expr; ctx: Ctx; vars: Variable[]; edit: Edit; wrap: (path: number[], q: Q) => void; remove: (path: number[]) => void }

const ARITY_WORD: Record<Fn, string> = { '+': '+', '−': '−', '×': '×', '÷': '÷', min: 'min', max: 'max', abs: 'abs', prev: 'previous', succ: 'next', pred: 'before', since: 'since', heldFor: 'held for' }

/** A variable as a pill (layer icon, short name); the owner follows when the name does not say it (or other listed variables share the name). */
function VarPill({ v, vars, owned }: { v: Variable; vars: Variable[]; /** the owner is shown elsewhere (a heading) */ owned?: boolean }) {
  const p = useProject()
  const labels = useLabels()
  const short = shortName(p, v)
  const par = v.parent ? p.items[v.parent] : null
  const owner = !par ? '' : par.kind === 'relationship' ? relName(p, par) : par.title.trim() || labels[par.id]
  const show = !owned && !!owner && owner !== short && (!short.toLowerCase().includes(owner.toLowerCase()) || vars.some((o) => o.id !== v.id && shortName(p, o) === short))
  return <span className="chip k-variable"><ChipLabel it={v} label={labels[v.id]} />{show && <span className="pill-owner"> · {owner}</span>}</span>
}
const EntityPill = ({ e }: { e: Item }) => <span className="chip k-entity"><ChipLabel it={e} label={e.title} /></span>
/** Variables for the picker, listed under their owner. */
function varOpts(p: Project, labels: ReturnType<typeof useLabels>, vars: Variable[], all: Variable[], value: (v: Variable) => string): COpt[] {
  const owner = (v: Variable) => (v.parent && p.items[v.parent] ? p.items[v.parent] : null)
  const key = (v: Variable) => owner(v)?.id ?? ''
  const order = [...new Set(vars.map(key))]
  return order.flatMap((k) => vars.filter((v) => key(v) === k).map((v): COpt => {
    const o = owner(v)
    return { value: value(v), text: `${labels[v.id]} ${o ? labels[o.id] ?? o.title : ''}`, node: <VarPill v={v} vars={all} owned />, section: o ? { key: o.id, node: <span className={'chip k-' + o.kind}><ChipLabel it={o} label={labels[o.id]} /></span> } : { key: '', node: <>Other variables</> } }
  }))
}

/** Names used by quantifiers anywhere in the condition. */
const usedNames = (e: Expr): Set<string> => { const s = new Set<string>(); walk(e, (x) => { if (x.k === 'quant') s.add(x.name) }); return s }
const freshName = (p: Project, root: Expr, entity: Id): string => {
  const base = ((p.items[entity]?.title ?? '').trim()[0] ?? 'x').toLowerCase()
  const used = usedNames(root)
  let n = 1
  while (used.has(base + n)) n++
  return base + n
}

/** The condition (the root, or a sub-condition); `null` while empty. Edits are always well typed: slots offer only what fits. */
export function ConditionEditor({ e, onChange, vars, head, ctx: given, bar }: { e: Expr | null; onChange: (e: Expr | null) => void; vars?: Variable[]; head?: ReactNode; /** replaces the feasibility bar */ bar?: ReactNode; /** what names the condition may mention besides variables (an operation's parameters) */ ctx?: Ctx }) {
  const p = useProject()
  const [mode, setMode] = useState<'rows' | 'text'>('rows')
  const root = e ?? HOLE
  const all = vars ?? itemsOfKind(p, 'variable')
  const ctx: Ctx = given ?? { p }
  const set = (x: Expr) => onChange(x.k === 'hole' ? null : x)
  // tidy up (single-member and/or, ...) once editing is over, i.e. when the dialog or panel closes
  const last = useRef({ e, onChange })
  const first = useRef(e)
  last.current = { e, onChange }
  useEffect(() => () => { const { e, onChange } = last.current; if (e && e !== first.current) { const s = simplify(e); if (JSON.stringify(s) !== JSON.stringify(e)) onChange(s) } }, [])
  const env: Env = {
    p, root, ctx, vars: all,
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
      <div className="tx-tabs">
        <button type="button" className={mode === 'rows' ? 'on' : ''} onClick={() => setMode('rows')}>Rows</button>
        <button type="button" className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')} title="Edit the condition as text">Text</button>
      </div>
      {mode === 'text'
        ? <><span className="rule-head">{head}</span><TextEdit e={root} ctx={ctx} onChange={set} /></>
        : <Group env={env} x={root} path={[]} head={head} top />}
      {bar ?? (e && <FeasibilityCheck e={e} ctx={ctx} />)}
    </div>
  )
}

function TextEdit({ e, ctx, onChange, brief }: { e: Expr; ctx: Ctx; onChange: (e: Expr) => void; brief?: boolean }) {
  const { p } = ctx
  const name = (id: Id) => { const it = p.items[id]; return it?.kind === 'variable' ? variableName(p, it) : it?.title ?? '' }
  const canonical = e.k === 'hole' ? '' : formatExpr(elideAt(p, e, ctx.scope), name)
  const [draft, setDraft] = useState(canonical)
  const [focus, setFocus] = useState(false)
  const [caret, setCaret] = useState(0)
  const [hi, setHi] = useState(0)
  const [shut, setShut] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const nextCaret = useRef<number | null>(null)
  useEffect(() => { if (!focus) setDraft(canonical) }, [canonical, focus])
  useLayoutEffect(() => { if (nextCaret.current !== null && area.current) { area.current.setSelectionRange(nextCaret.current, nextCaret.current); setCaret(nextCaret.current); nextCaret.current = null } })
  let parsed: Expr | null = null
  let error: string | null = null
  if (draft.trim()) { try { parsed = parseExpr(p, draft, namesOf(p), ctx.scope); error = checkError(ctx, parsed) } catch (x) { error = (x as Error).message } }
  const commit = () => { setFocus(false); if (!draft.trim()) onChange(HOLE); else if (parsed && !error) onChange(parsed) }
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
        <pre aria-hidden>{segs.map((s, i) => s.cls ? <span key={i} className={s.cls}>{s.text}</span> : s.text)}{'\u200b'}</pre>
        <textarea ref={area} spellCheck={false} value={draft} onFocus={(x) => { setFocus(true); sync(x.currentTarget) }}
          onChange={(x) => { setDraft(x.target.value); sync(x.target); setShut(false); setHi(0) }}
          onSelect={(x) => sync(x.currentTarget)} onKeyDown={key} onBlur={commit} />
        {items.length > 0 && (
          <ul className="tx-comp" onMouseDown={(ev) => ev.preventDefault()}>
            {items.map((c, i) => <li key={c.kind + c.text} className={i === hi ? 'hi' : ''} onMouseEnter={() => setHi(i)} onClick={() => accept(c)}><span className={'tx-k tx-k-' + c.kind}>{c.kind === 'event' ? 'action' : c.kind}</span>{c.text}</li>)}
          </ul>
        )}
      </div>
      {error ? <div className="tx-msg">{error}</div> : brief ? null : <div className="tx-hint">Variables by name; <code>and</code> / <code>or</code> (shown as ∧ ∨; <code>/\</code> <code>\/</code> also work), as aligned lists like TLA+, <code>not</code>, <code>some|all|no name in Entity: …</code>, <code>x between a and b</code>, <code>x in {'{a, b}'}</code>, <code>heldFor(c) ≥ 5 s</code>, <code>text("…")</code>. Tab or Enter completes, Ctrl+Space suggests; Enter continues a list, Backspace on an empty bullet goes up a level.</div>}
    </div>
  )
}

/** and / or: members as rows, with buttons for what may be added. */
function Group({ env, x, path, head, top, onRemove }: { env: Env; x: Expr; path: number[]; head?: ReactNode; top?: boolean; onRemove?: () => void }) {
  const members = x.k === 'and' || x.k === 'or' ? x.of : x.k === 'hole' ? [] : [x]
  const kind = x.k === 'or' ? 'any' : 'all'
  const { edit } = env
  const setMembers = (of: Expr[]) => edit(path, !of.length && top ? HOLE : of.length === 1 && top ? of[0] : { k: x.k === 'or' ? 'or' : 'and', of })
  const base = x.k === 'and' || x.k === 'or' ? path : null
  const pathOf = (i: number) => (base ? [...path, i] : path)
  const add = (m: Expr) => setMembers([...members, m])
  const put = (m: Expr) => (x.k === 'hole' ? edit(path, m) : add(m))
  // a lone quantifier owns the add bar (inside it): one bar, not one inside and one outside
  const sole = members.length === 1 && members[0].k === 'quant'
  // one plain condition needs no group chrome: only a way to add another
  const lone = !!top && members.length === 1 && x.k !== 'hole' && !sole
  // an unfinished member row already offers every choice: no second bar below it
  const pending = members.some((m) => { let h = false; walk(m, (n) => { if (n.k === 'hole') h = true }); return h })
  return (
    <>
      <div className="rule-head">
        {head}
        {top && members.length < 2 ? null : <Select className={'tagsel ' + kind} value={kind} onChange={(ev) => edit(path, { k: ev.target.value === 'any' ? 'or' : 'and', of: members })}><option value="all">All of</option><option value="any">Any of</option></Select>}
        {onRemove && <button className="x" title="Remove group" onClick={onRemove}><Icon name="x" size={12} /></button>}
      </div>
      <div className={'conds g-' + kind + (top ? '' : ' group') + (sole && top ? ' sole' : '') + (lone ? ' lone' : '')}>
                {members.map((m, i) => <Row key={i} env={env} x={m} path={pathOf(i)} onRemove={() => setMembers(members.filter((_, j) => j !== i))} />)}
        {!sole && !pending && <div className="rule-add">
          {x.k === 'hole' ? <>
              <button onClick={() => edit(path, { k: 'and', of: [HOLE] })}><Icon name="plus" size={12} /> condition</button>
              <button title="All of these conditions must hold" onClick={() => edit(path, { k: 'and', of: [HOLE, HOLE] })}><Icon name="plus" size={12} /> all of</button>
              <button title="At least one of these conditions must hold" onClick={() => edit(path, { k: 'or', of: [HOLE, HOLE] })}><Icon name="plus" size={12} /> any of</button>
            </>
            : lone
              ? <>
                  <button title="Add a second condition that must also hold" onClick={() => add(HOLE)}><Icon name="plus" size={12} /> and</button>
                  <button title="Add an alternative: at least one must hold" onClick={() => edit(path, { k: 'or', of: [...members, HOLE] })}><Icon name="plus" size={12} /> or</button>
                </>
              : <button onClick={() => add(HOLE)}><Icon name="plus" size={12} /> condition</button>}
          <button title="Time since a control action or feedback occurred. Only checked in traces whose steps have times such as 5 s." onClick={() => put({ k: 'cmp', op: '≥', l: { k: 'app', fn: 'since', args: [{ k: 'event', id: '' as never }] }, r: num('', 's') })}><Icon name="plus" size={12} /> time since an event</button>
          <button title="A condition written in words, for something that is not a variable. Traces treat it as true or false." onClick={() => put({ k: 'text', text: '' })}><Icon name="plus" size={12} /> free text</button>
          {x.k !== 'hole' && !lone && <button title="A nested group" onClick={() => add({ k: x.k === 'or' ? 'and' : 'or', of: [HOLE, HOLE] })}><Icon name="plus" size={12} /> {x.k === 'or' ? 'all of' : 'any of'}</button>}
          <button title="If one condition holds, another must hold too" onClick={() => put({ k: 'imp', a: HOLE, b: HOLE })}><Icon name="plus" size={12} /> if…then</button>
          <button title="Two conditions hold together or fail together" onClick={() => put({ k: 'iff', a: HOLE, b: HOLE })}><Icon name="plus" size={12} /> iff</button>
          <button title="If a condition holds, one thing must hold, otherwise another" onClick={() => put({ k: 'ite', c: HOLE, a: HOLE, b: HOLE })}><Icon name="plus" size={12} /> if</button>
          <button title="Holds when the condition does not" onClick={() => put({ k: 'not', e: HOLE })}><Icon name="plus" size={12} /> not</button>
          <button title="About instances of an entity with several instances: some / every / no instance" onClick={() => put(quant('some', '', firstMany(env.p) ?? ('' as Id<'entity'>), HOLE))}><Icon name="plus" size={12} /> instance</button>
        </div>}
      </div>
    </>
  )
}
const firstMany = (p: Project) => itemsOfKind(p, 'entity').find((x) => manyEntity(p, x.id))?.id

/** One member of a group: a nested group, negation, quantifier, or a single condition. */
function Row({ env, x, path, onRemove }: { env: Env; x: Expr; path: number[]; onRemove: () => void }) {
  const { edit } = env
  const remove = <button className="x" title="Remove" onClick={onRemove}><Icon name="x" size={12} /></button>
  switch (x.k) {
    case 'and': case 'or': return <Group env={env} x={x} path={path} onRemove={onRemove} />
    case 'not': return (
      <div className="cond xr">
        <span className="wv-tag wv-not">not</span>
        <div className="cond-in"><Row env={env} x={x.e} path={[...path, 0]} onRemove={() => edit(path, x.e)} /></div>
        {remove}
      </div>
    )
    case 'quant': return <QuantRow env={env} x={x} path={path} remove={remove} />
    case 'imp': return (
      <div className="ite-box">
        <div className="ite-line"><span className="cond-word">if</span><div className="ite-cond"><Row env={env} x={x.a} path={[...path, 0]} onRemove={() => edit([...path, 0], HOLE)} /></div>{remove}</div>
        <div className="ite-line"><span className="cond-word">then</span><div className="ite-cond"><Row env={env} x={x.b} path={[...path, 1]} onRemove={() => edit([...path, 1], HOLE)} /></div></div>
      </div>
    )
    case 'iff': return (
      <div className="ite-box">
        <div className="ite-line"><div className="ite-cond"><Row env={env} x={x.a} path={[...path, 0]} onRemove={() => edit([...path, 0], HOLE)} /></div>{remove}</div>
        <div className="ite-line"><span className="cond-word">iff</span><div className="ite-cond"><Row env={env} x={x.b} path={[...path, 1]} onRemove={() => edit([...path, 1], HOLE)} /></div></div>
      </div>
    )
    case 'ite': return (
      <div className="ite-box">
        <div className="ite-line"><span className="cond-word">if</span><div className="ite-cond"><Row env={env} x={x.c} path={[...path, 0]} onRemove={() => edit([...path, 0], HOLE)} /></div>{remove}</div>
        <div className="ite-line"><span className="cond-word">then</span><div className="ite-cond"><Row env={env} x={x.a} path={[...path, 1]} onRemove={() => edit([...path, 1], HOLE)} /></div></div>
        <div className="ite-line"><span className="cond-word">else</span><div className="ite-cond"><Row env={env} x={x.b} path={[...path, 2]} onRemove={() => edit([...path, 2], HOLE)} /></div></div>
      </div>
    )
    case 'text': return (
      <div className="cond xr">
        <span className="cond-text"><RichText compact value={x.text} onChange={(text) => edit(path, { k: 'text', text })} only={(it) => it.kind === 'variable' || it.kind === 'entity' || it.kind === 'relationship'} placeholder="condition in words… (type @ to refer to a variable)" /></span>
        <span className="cond-word">holds</span>
        {remove}
      </div>
    )
    case 'hole': return <div className="cond xr"><Starter env={env} path={path} />{remove}</div>
    default: return <Leaf env={env} x={x} path={path} remove={remove} />
  }
}

function QuantRow({ env, x, path, remove }: { env: Env; x: Q; path: number[]; remove: ReactNode }) {
  const { p, edit } = env
  const entities = itemsOfKind(p, 'entity').filter((e) => manyEntity(p, e.id))
  const body = x.body
  const multi = body.k === 'and' || body.k === 'or'
  return (
    <div className="cond xr cond-q">
      <div className="decl">
        <span className="cond-word">for</span>
        <Select value={x.q} onChange={(ev) => edit(path, { ...x, q: ev.target.value as Quantifier })}>{QUANTIFIERS.map((q) => <option key={q} value={q}>{QUANT_LABELS[q]}</option>)}</Select>
        <Select value={x.entity} onChange={(ev) => edit(path, { ...x, entity: ev.target.value as Id<'entity'>, name: x.name || freshName(p, env.root, ev.target.value as Id) })}>
          <option value="" disabled hidden>entity…</option>
          {entities.map((e) => <option key={e.id} value={e.id} label={e.title.trim() || 'instance'}><EntityPill e={e} /></option>)}
        </Select>
        <input className="decl-name" value={x.name} placeholder="name" onChange={(ev) => edit(path, { ...x, name: ev.target.value.replace(/\s/g, '') })} />
        {!multi && <button type="button" className="decl-add" title="Add another condition inside" onClick={() => edit([...path, 0], { k: 'and', of: [body, HOLE] })}><Icon name="plus" size={12} /> and</button>}
        {remove}
      </div>
      <div className="cond-in">{multi ? <Group env={env} x={body} path={[...path, 0]} /> : <Row env={env} x={body} path={[...path, 0]} onRemove={() => edit([...path, 0], HOLE)} />}</div>
    </div>
  )
}

/** An empty condition: choose what it is about. Only variables the editor may use, plus the non-variable forms. */
function Starter({ env, path }: { env: Env; path: number[] }) {
  const { p, edit, vars } = env
  const labels = useLabels()
  const pick = (v: string) => {
    if (v === '\0words') return edit(path, { k: 'text', text: '' })
    if (v === '\0true' || v === '\0false') return edit(path, { k: 'const', v: v.slice(1) })
    if (v === '\0all') return edit(path, { k: 'and', of: [HOLE, HOLE] })
    if (v === '\0any') return edit(path, { k: 'or', of: [HOLE, HOLE] })
    if (v === '\0not') return edit(path, { k: 'not', e: HOLE })
    if (v === '\0some') return edit(path, quant('some', '', firstMany(p) ?? ('' as Id<'entity'>), HOLE))
    if (v === '\0imp') return edit(path, { k: 'imp', a: HOLE, b: HOLE })
    if (v === '\0iff') return edit(path, { k: 'iff', a: HOLE, b: HOLE })
    if (v === '\0if') return edit(path, { k: 'ite', c: HOLE, a: HOLE, b: HOLE })
    if (v === '\0event') return edit(path, { k: 'cmp', op: '≥', l: { k: 'app', fn: 'since', args: [{ k: 'event', id: '' as never }] }, r: num('', 's') })
    const x = p.items[v]
    if (x?.kind === 'definition') { const sc = scopeAt(env.ctx, env.root, path).scope ?? {}; return edit(path, { k: 'call', def: x.id, args: x.params.map((q) => Object.keys(sc).find((n) => sc[n] === q.entity) ?? '') }) }
    if (x?.kind !== 'variable') return
    ensureNames(env, path, mkVar(x.id), (e) => edit(path, x.type === 'boolean' ? e : eq(e, HOLE)))
  }
  const groups: CGroup[] = [
    { key: 'var', label: 'Variable', options: varOpts(p, labels, vars, vars, (v) => v.id) },
    { key: 'val', label: 'Value', options: [{ value: '\0true', text: 'true always', node: <>true (always holds)</> }, { value: '\0false', text: 'false never', node: <>false (never holds)</> }] },
    { key: 'cond', label: 'Other condition', options: [{ value: '\0all', text: 'all of', node: <>all of…</> }, { value: '\0any', text: 'any of', node: <>any of…</> }, { value: '\0not', text: 'not', node: <>not…</> }, { value: '\0some', text: 'instance some every', node: <>for instances of an entity…</> }, { value: '\0words', text: 'in words', node: <>in words…</> }, { value: '\0event', text: 'time since an event', node: <>time since an event…</> }, { value: '\0imp', text: 'if then implies', node: <>if … then…</> }, { value: '\0iff', text: 'iff equivalent exactly when', node: <>… iff …</> }, { value: '\0if', text: 'if then else', node: <>if … then … else…</> }] },
  ]
  const defs = itemsOfKind(p, 'definition').filter((d) => d.id !== env.ctx.self)
  if (defs.length) groups.splice(1, 0, { key: 'def', label: 'Named condition', options: defs.map((d) => ({ value: d.id, text: `${labels[d.id]} ${d.title}`, node: <>{labels[d.id]} {d.title || 'untitled'}</> })) })
  return <Cascade className="cond-var" groups={groups} onPick={pick} display={<span className="muted">variable or condition…</span>} />
}

/** Names for the many-ends of a variable put in a slot: an instance name in scope, else a new quantifier around the condition. */
type V = Extract<Expr, { k: 'var' }>
const mkVar = (id: Id<'variable'>): V => ({ k: 'var', id })
function ensureNames(env: Env, path: number[], v: V, done: (e: Expr) => void): void {
  const cand = fills(scopeAt(env.ctx, env.root, path), ANY).find((c): c is Extract<Candidate, { k: 'var' }> => c.k === 'var' && c.id === v.id)
  const ends = cand?.ends ?? []
  const at: string[] = []
  let wrapped: Q | null = null
  for (const e of ends) {
    if (!e.many) { at.push(''); continue }
    if (e.names.length) { at.push(e.names[0]); continue }
    const name = freshName(env.p, env.root, e.entity)
    at.push(name); wrapped = { k: 'quant', q: 'some', name, entity: e.entity, body: HOLE }
  }
  done(at.some(Boolean) ? { ...v, at } : v)
  if (wrapped) setTimeout(() => env.wrap(path, wrapped!), 0)
}

/** A comparison, range or set test, or a duration over a condition. */
function Leaf({ env, x, path, remove }: { env: Env; x: Expr; path: number[]; remove: ReactNode }) {
  const { edit } = env
  const labels = useLabels()
  if (x.k === 'cmp' && x.l.k === 'app' && x.l.fn === 'heldFor') return (
    <div className="cond xr">
      <div className="cond-in"><Row env={env} x={x.l.args[0]} path={[...path, 0, 0]} onRemove={() => edit(path, HOLE)} /></div>
      <span className="cond-word">held for</span>
      <TimeEdit x={x} onChange={(n) => edit(path, n)} />
      {remove}
    </div>
  )
  if (x.k === 'cmp' && x.l.k === 'app' && x.l.fn === 'since') return <SinceRow env={env} x={x} path={path} remove={remove} />
  if (x.k === 'const' && (x.v === 'true' || x.v === 'false')) return (
    <div className="cond xr">
      <Select className="cond-op" value={x.v} onChange={(ev) => edit(path, { k: 'const', v: ev.target.value })}><option value="true">true (always holds)</option><option value="false">false (never holds)</option></Select>
      {remove}
    </div>
  )
  if (x.k === 'call') {
    const d = env.p.items[x.def]
    const sc = scopeAt(env.ctx, env.root, path).scope ?? {}
    return (
      <div className="cond xr">
        <ItemHover id={x.def}><span className="chip k-definition">{d?.kind === 'definition' ? d.title || labels[x.def] : '?'}</span></ItemHover>
        {d?.kind === 'definition' && d.params.map((q, i) => (
          <Select key={i} value={x.args[i] ?? ''} onChange={(ev) => edit(path, { ...x, args: d.params.map((_, j) => (j === i ? ev.target.value : x.args[j] ?? '')) })}>
            <option value="" disabled hidden>{q.name}…</option>
            {Object.keys(sc).filter((n) => isA(env.p, sc[n], q.entity)).map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        ))}
        <span className="cond-word">holds</span>
        {remove}
      </div>
    )
  }
  const l = x.k === 'cmp' || x.k === 'between' || x.k === 'in' ? (x.k === 'cmp' ? x.l : x.e) : x
  const lpath = [...path, 0]
  const sc = scopeAt(env.ctx, env.root, path)
  const lt = x.k === 'var' || x.k === 'name' || x.k === 'const' ? BOOL : typeOf(sc, l)
  const ops = opsFor(lt)
  // a yes/no variable: "holds" / "does not hold" instead of "= true"
  const bvar = x.k === 'var' ? x : x.k === 'cmp' && x.l.k === 'var' ? x.l : null
  const truth: boolean | null = x.k === 'var' ? true : x.k === 'cmp' && bvar && (x.op === '=' || x.op === '≠') && x.r.k === 'const' && (x.r.v === 'true' || x.r.v === 'false') && env.p.items[bvar.id]?.kind === 'variable' && (env.p.items[bvar.id] as Variable).type === 'boolean' ? (x.op === '=') === (x.r.v === 'true') : null
  const op = x.k === 'cmp' ? x.op : x.k === 'between' ? 'between' : x.k === 'in' ? 'in' : null
  const setOp = (o: string) => {
    if (o === 'between') return edit(path, { k: 'between', e: l, lo: HOLE, hi: HOLE })
    if (o === 'in') return edit(path, { k: 'in', e: l, set: [HOLE] })
    edit(path, { k: 'cmp', op: o as CmpOp, l, r: x.k === 'cmp' ? x.r : HOLE })
  }
  return (
    <div className="cond xr">
      {truth !== null ? <>
        <Operand env={env} x={bvar!} path={x.k === 'var' ? path : lpath} ty={BOOL} />
        <Select className="cond-op" value={truth ? 'y' : 'n'} onChange={(ev) => edit(path, eq(bvar!, val(ev.target.value === 'y' ? 'true' : 'false')))}><option value="y">holds</option><option value="n">does not hold</option></Select>
      </> : <>
        <Operand env={env} x={l} path={lpath} ty={ANY} />
        {op !== null && (ops.length
          ? <Select className="cond-op" value={op} onChange={(ev) => setOp(ev.target.value)}>{ops.map((o) => <option key={o} value={o}>{o === 'between' ? 'between' : o === 'in' ? '∈ one of' : o}</option>)}</Select>
          : <span className="cond-word">{op}</span>)}
        {x.k === 'cmp' && <Operand env={env} x={x.r} path={[...path, 1]} ty={slotType(env.ctx, env.root, [...path, 1])} />}
        {x.k === 'between' && <><Operand env={env} x={x.lo} path={[...path, 1]} ty={slotType(env.ctx, env.root, [...path, 1])} /><span className="cond-word">and</span><Operand env={env} x={x.hi} path={[...path, 2]} ty={slotType(env.ctx, env.root, [...path, 2])} /></>}
        {x.k === 'in' && <span className="cond-set">{x.set.map((m, i) => <Operand key={i} env={env} x={m} path={[...path, i + 1]} ty={slotType(env.ctx, env.root, [...path, i + 1])} />)}<button type="button" className="x" title="Add a value" onClick={() => edit(path, { ...x, set: [...x.set, HOLE] })}><Icon name="plus" size={12} /></button></span>}
      </>}
      {!(path.length > 1 && (parent => parent?.k === 'app' && parent.fn === 'heldFor')(at(env.root, path.slice(0, -1)))) && <button type="button" className="hold-btn" title="Require this to have held for a time (only checked in traces with step times such as 5 s)" onClick={() => edit(path, { k: 'cmp', op: '≥', l: { k: 'app', fn: 'heldFor', args: [x] }, r: num('', 's') })} aria-label="Require this to have held for a time">⏱</button>}
      {remove}
      <Problems env={env} path={path} />
    </div>
  )
}

/** Type problems of the condition at path, if any (the editor does not create them, but text and old data can). */
function Problems({ env, path }: { env: Env; path: number[] }) {
  const x = at(env.root, path)
  const sc = scopeAt(env.ctx, env.root, path)
  const d = x ? check(sc, x).filter((m) => m.level === 'error' && !m.msg.startsWith('incomplete')) : []
  return d.length ? <div className="cond-err">{d[0].msg}</div> : null
}

function TimeEdit({ x, onChange }: { x: Extract<Expr, { k: 'cmp' }>; onChange: (x: Expr) => void }) {
  const r = x.r.k === 'const' ? x.r : { v: '', unit: 's' as TimeUnit }
  const unit = (r.unit ?? 's') as TimeUnit
  return (
    <span className="cond-time">
      <Select value={x.op} onChange={(e) => onChange({ ...x, op: e.target.value as CmpOp })}><option value="≥">at least</option><option value="<">less than</option></Select>
      <input className="time-amount" type="number" min={0} step="any" value={r.v} placeholder="…" onChange={(e) => onChange({ ...x, r: num(e.target.value, unit) })} />
      <Select value={unit} onChange={(e) => onChange({ ...x, r: num(r.v, e.target.value as TimeUnit) })}>{TIME_UNITS.map((u) => <option key={u}>{u}</option>)}</Select>
    </span>
  )
}

function SinceRow({ env, x, path, remove }: { env: Env; x: Extract<Expr, { k: 'cmp' }>; path: number[]; remove: ReactNode }) {
  const { p, edit } = env
  const labels = useLabels()
  const ev = x.l.k === 'app' && x.l.args[0].k === 'event' ? x.l.args[0].id : ''
  const events = Object.values(p.items).filter((i) => i.kind === 'ca' || i.kind === 'feedback' || i.kind === 'operation')
  return (
    <div className="cond cond-ev">
      <TimeEdit x={x} onChange={(n) => edit(path, n)} />
      <span className="cond-word">after</span>
      <Select value={ev} onChange={(e) => edit(path, { ...x, l: { k: 'app', fn: 'since', args: [{ k: 'event', id: e.target.value as never }] } })}>
        <option value="" disabled hidden>control action or feedback…</option>
        {events.map((i) => <option key={i.id} value={i.id} label={`${labels[i.id]} ${renderText(labels, i.title)}`}><span className={'chip k-' + i.kind}>{labels[i.id]}</span> {renderText(labels, i.title)}</option>)}
      </Select>
      <span className="cond-word">occurred</span>
      {remove}
    </div>
  )
}

/** A slot of type `ty`: filled by one of the candidates that fit (variables, constants, instance names, functions). */
type OperandProps = { env: Env; x: Expr; path: number[]; ty: Ty }
/** A slot; in a postcondition a variable carries a before/after switch (after = the new value, primed). */
function Operand(props: OperandProps) {
  const { env, x, path } = props
  const inner = <OperandBase {...props} />
  if (x.k !== 'var' || !env.newOk?.(path)) return inner
  const { next, ...old } = x
  return (
    <span className={'ov' + (next ? ' new' : '')}>
      {inner}
      <span className="ov-seg" role="group" aria-label="Value read">
        <button type="button" className={next ? '' : 'on'} title="The value before the operation" onClick={() => next && env.edit(path, old)}>old</button>
        <button type="button" className={next ? 'on' : ''} title="The value after the rows above set it" onClick={() => !next && env.edit(path, { ...old, next: true })}>new</button>
      </span>
    </span>
  )
}
function OperandBase({ env, x, path, ty }: OperandProps) {
  const { p, edit, vars } = env
  const labels = useLabels()
  const sc = scopeAt(env.ctx, env.root, path)
  const cands = fills(sc, ty).filter((c) => c.k !== 'var' || vars.some((v) => v.id === c.id))
  const here = (e: Expr) => edit(path, e)
  const unit = ty.t === 'num' ? ty.unit : null
  const pick = (v: string) => {
    const [k, a] = v.split('\0')
    switch (k) {
      case 'var': return ensureNames(env, path, mkVar(a as Id<'variable'>), (e) => here(x.k === 'var' && x.next && e.k === 'var' ? { ...e, next: true } : e))
      case 'const': return here({ k: 'const', v: a })
      case 'number': return here({ k: 'const', v: '', ...(isTime(unit) ? { unit: unit as never } : {}) })
      case 'duration': return here({ k: 'const', v: '', unit: 's' })
      case 'symbol': return here({ k: 'const', v: '' })
      case 'name': return here({ k: 'name', name: a })
      case 'param': return here({ k: 'param', name: a })
      case 'fn': return here({ k: 'app', fn: a as Fn, args: a === 'abs' || a === 'prev' || a === 'succ' || a === 'pred' ? [HOLE] : [HOLE, HOLE] })
    }
  }
  const groups: CGroup[] = [
    { key: 'var', label: 'Variable', options: varOpts(p, labels, cands.flatMap((c) => (c.k === 'var' ? [p.items[c.id] as Variable] : [])), vars, (v) => 'var\0' + v.id) },
    { key: 'val', label: 'Value', options: [
      ...cands.flatMap((c): COpt[] => (c.k === 'const' ? [{ value: 'const\0' + c.v, text: c.v, node: <>{c.v}</> }] : [])),
      ...cands.filter((c) => c.k === 'number' || c.k === 'symbol' || c.k === 'duration').slice(0, 1).map((c): COpt => { const t = c.k === 'number' ? 'a number…' : c.k === 'duration' ? 'a duration…' : 'a value…'; return { value: c.k + '\0', text: t, node: <>{t}</> } }),
    ] },
    { key: 'inst', label: 'Instance', options: cands.flatMap((c): COpt[] => (c.k === 'name' || c.k === 'param' ? [{ value: c.k + '\0' + c.name, text: c.name, node: <>{c.name}</> }] : [])) },
    { key: 'fn', label: 'Function', options: cands.flatMap((c): COpt[] => (c.k === 'fn' ? [{ value: 'fn\0' + c.fn, text: ARITY_WORD[c.fn], node: <>{ARITY_WORD[c.fn]}(…)</> }] : [])) },
  ]
  const choose = (display: ReactNode, value?: string) => <Cascade className="cond-var" groups={groups} value={value} onPick={pick} display={display} />
  switch (x.k) {
    case 'hole': return choose(<span className="muted">…</span>)
    case 'var': {
      const cand = cands.find((c): c is Extract<Candidate, { k: 'var' }> => c.k === 'var' && c.id === x.id)
      const v = p.items[x.id]
      const rel = v?.kind === 'variable' && isPredicate(p, v) ? (p.items[v.parent!] as Relationship) : null
      const pick1 = (end: number) => {
        const e = cand?.ends.find((m) => m.end === end)
        if (!e) return null
        return e.many
          ? <Select key={'at' + end} className="cond-at" value={x.at?.[end] ?? ''} onChange={(ev) => { const at = [...(x.at ?? [])]; at[end] = ev.target.value; here({ ...x, at }) }}>
              <option value="">any {p.items[e.entity]?.title.trim() || 'instance'}</option>
              {e.names.map((n) => <option key={n}>{n}</option>)}
            </Select>
          : <EntityPill key={'en' + end} e={p.items[e.entity]} />
      }
      const sel = (display?: ReactNode) => choose(display ?? (v?.kind === 'variable' ? <VarPill v={v} vars={vars} /> : '?'), 'var\0' + x.id)
      // a relationship predicate reads as its sentence: "tr1 approaches Crossing", ends as pickers, the words open the variable list
      if (rel) {
        const parts = readRel(rel, rel.ends.map((_, i) => `\0${i}\0`)).split('\0')
        let words = false
        return <span className="cond-sentence">{parts.map((t, i) => i % 2 ? pick1(+t) : !t.trim() ? null : words ? <span key={i} className="cond-word">{t.trim()}</span> : (words = true, <span key={i}>{sel(t.trim())}</span>))}</span>
      }
      return (
        <>
          {sel()}
          {cand?.ends.filter((e) => e.many).map((e) => pick1(e.end))}
        </>
      )
    }
    case 'const': {
      if (ty.t === 'enum') return <Select value={x.v} onChange={(ev) => here({ k: 'const', v: ev.target.value })}><option value="" disabled hidden>value…</option>{ty.states.map((s) => <option key={s}>{s}</option>)}</Select>
      if (ty.t === 'bool') return <Select value={x.v} onChange={(ev) => here({ k: 'const', v: ev.target.value })}><option>true</option><option>false</option></Select>
      if (ty.t === 'num' && !isTime(x.unit ?? null)) return <span className="cond-time"><input className="time-amount" type="number" step="any" value={x.v} placeholder="number" onChange={(ev) => here({ k: 'const', v: ev.target.value })} />{ty.unit && <span className="cond-word">{ty.unit}</span>}</span>
      return <TextInput value={x.v} onChange={(v) => here({ ...x, v })} placeholder={ty.t === 'num' ? 'number' : 'value'} />
    }
    case 'name': return choose(x.name, 'name\0' + x.name)
    case 'param': return choose(x.name, 'param\0' + x.name)
    case 'app': {
      const a = x.args
      return (
        <span className="cond-fn">
          {a.length === 2 && ['+', '−', '×', '÷'].includes(x.fn)
            ? <><Operand env={env} x={a[0]} path={[...path, 0]} ty={slotType(env.ctx, env.root, [...path, 0])} />{choose(ARITY_WORD[x.fn], 'fn\0' + x.fn)}<Operand env={env} x={a[1]} path={[...path, 1]} ty={slotType(env.ctx, env.root, [...path, 1])} /></>
            : <>{choose(ARITY_WORD[x.fn], 'fn\0' + x.fn)}{a.map((m, i) => <Operand key={i} env={env} x={m} path={[...path, i]} ty={slotType(env.ctx, env.root, [...path, i])} />)}</>}
        </span>
      )
    }
    case 'ite': return (
      <div className="ite-box">
        <div className="ite-line"><span className="cond-word">if</span><div className="ite-cond">{(() => {
          const one = (x.c.k === 'and' || x.c.k === 'or') && x.c.of.length === 1
          const g = one ? (x.c as Extract<Expr, { k: 'and' }>).of[0] : x.c
          if (!one && (x.c.k === 'and' || x.c.k === 'or')) return <Group env={env} x={x.c} path={[...path, 0]} top />
          return <><Row env={env} x={g} path={one ? [...path, 0, 0] : [...path, 0]} onRemove={() => edit([...path, 0], HOLE)} />{g.k !== 'hole' && <button type="button" className="hold-btn" title="Add a second condition" onClick={() => edit([...path, 0], { k: 'and', of: [g, HOLE] })}>+ condition</button>}</>
        })()}</div></div>
        <div className="ite-line"><span className="cond-word">then</span><Operand env={env} x={x.a} path={[...path, 1]} ty={slotType(env.ctx, env.root, [...path, 1])} /></div>
        <div className="ite-line"><span className="cond-word">else</span><Operand env={env} x={x.b} path={[...path, 2]} ty={slotType(env.ctx, env.root, [...path, 2])} /><button type="button" className="hold-btn" title="Drop the condition and keep the 'then' value" onClick={() => edit(path, x.a)}>no condition</button></div>
      </div>
    )
    default: return <span className="cond-word">{printExpr(x)}</span>
  }
}

// ---- operation postcondition

/** The postcondition of an operation as rows: "set [variable] to [value]", "[variable] stays unchanged", or a text row (conditions, constraints). Rows run top to bottom. */
export function PostEditor({ op, rows = op.post, onChange }: { op: ItemOf<'operation'>; rows?: Expr[]; onChange: (post: Expr[]) => void }) {
  const p = useProject()
  const labels = useLabels()
  const ctx = useMemo(() => opCtx(p, op), [p, op])
  const vars = useMemo(() => itemsOfKind(p, 'variable').filter((v) => v.layer === 'domain'), [p])
  const diags = postDiags(p, op, rows)
  const [texts, setTexts] = useState<Set<number>>(new Set())
  const [mode, setMode] = useState<'rows' | 'text'>('rows')
  const setRow = (i: number, x: Expr) => onChange(rows.map((r, j) => (j === i ? x : r)))
  const move = (i: number, d: number) => { const r = [...rows]; const [x] = r.splice(i, 1); r.splice(i + d, 0, x); onChange(r) }
  /** Instance names of the operation's parameters for the many-ends of a variable. */
  const namesFor = (v: Variable) => manyEndsOf(p, v).map((e) => op.params.find((q) => q.entity && !q.data && q.name && isA(p, q.entity as Id<'entity'>, e.entity))?.name ?? '')
  const assign = (id: Id<'variable'>): Expr => { const n = namesFor(p.items[id] as Variable); return eq(primed(id, ...(n.some(Boolean) ? n : [])), HOLE) }
  const opts = (value: (v: Variable) => string) => varOpts(p, labels, vars, vars, value)
  const frame = op.params.filter((x) => x.entity && !x.data && x.name)
  return (
    <div className="rule post-editor">
      <div className="tx-tabs">
        <button type="button" className={mode === 'rows' ? 'on' : ''} onClick={() => setMode('rows')}>Rows</button>
        <button type="button" className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')} title="Edit the rows as text">Text</button>
      </div>
      <p className="muted">{mode === 'rows'
        ? <>Each row sets one variable. A variable on the right has its <span className="ov-old">old</span> value (before the operation); switch it to <span className="ov-new">new</span> to use the value set by a row above.</>
        : <>One row per line: <code>x′ = …</code> sets x. A plain <code>x</code> is its old value, <code>x′</code> its new one (only after a row that sets it). <code>UNCHANGED x</code> keeps it.</>}</p>
      {rows.length === 0 && <div className="muted post-empty">No rows: the operation says nothing about the state.</div>}
      {rows.map((row, i) => {
        const asg = assignment(row)
        const same = isUnchanged(row)
        const errs = diags.filter((d) => d.row === i && d.level === 'error')
        const env: Env = {
          p, root: row, ctx, vars,
          edit: (path, to) => {
            if (same && path.length === 1 && to.k === 'var') return setRow(i, eq({ ...to, next: true }, { ...to, next: undefined }))
            const x = path.length === 1 && path[0] === 0 && asg && to.k === 'var' ? { ...to, next: true } : to
            setRow(i, path.length ? replaceAt(row, path, x) : x)
          },
          wrap: () => {}, remove: () => {},
          newOk: (path) => {
            if (!asg || same || (path.length === 1 && path[0] === 0)) return false
            let x: Expr | undefined = row
            for (const i of path) { if (!x) return false; x = children(x)[i] }
            return true
          },
        }
        const asText = mode === 'text' || (!asg && row.k !== 'hole') || texts.has(i)
        const body = row.k === 'hole' && mode === 'rows' && !texts.has(i)
          ? <Cascade className="cond-var" groups={[{ key: 'var', label: 'Variable', options: opts((v) => v.id) }]} onPick={(v) => setRow(i, assign(v as Id<'variable'>))} display={<span className="muted">variable to set…</span>} />
          : same && !texts.has(i)
            ? <><Operand env={env} x={(row as Extract<Expr, { k: 'cmp' }>).r} path={[0]} ty={ANY} /><span className="cond-word">stays unchanged</span><button type="button" className="hold-btn" onClick={() => setRow(i, eq((row as Extract<Expr, { k: 'cmp' }>).l, HOLE))}>set a value…</button></>
            : asg && !asText
              ? <>
                  <span className="cond-word">set</span>
                  <Operand env={env} x={asg.l} path={[0]} ty={ANY} />
                  <span className="cond-word">to</span>
                  <Operand env={env} x={asg.r} path={[1]} ty={slotType(ctx, row, [1])} />
                  {asg.r.k !== 'ite' && <button type="button" className="hold-btn" title="Choose the value by a condition" onClick={() => setRow(i, eq(asg.l, ite(HOLE, asg.r, ((v) => { const { next: _n, ...o } = v; return o })(asg.l))))}>if…then…else</button>}
                </>
              : <TextEdit e={row} ctx={ctx} onChange={(x) => setRow(i, x)} brief />
        return (
          <div key={i} className="post-row">
            <span className="post-n">{i + 1}</span>
            <div className="post-body">{body}</div>
            <button type="button" className="x" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="x" title="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button type="button" className="x" title="Remove" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
            {errs.map((d, k) => <div key={k} className="cond-err">{d.msg}</div>)}
          </div>
        )
      })}
      <div className="rule-add">
        <Cascade className="decl-add" groups={[{ key: 'var', label: 'Set a variable', options: opts((v) => v.id) }, { key: 'o', label: 'Other', options: [{ value: '\0text', text: 'constraint in text', node: <>a constraint in text…</> }] }]} onPick={(v) => { if (v === '\0text') { setTexts((t) => new Set(t).add(rows.length)); onChange([...rows, HOLE]) } else onChange([...rows, assign(v as Id<'variable'>)]) }} display={<><Icon name="plus" size={12} /> row</>} />
      </div>
      {rows.length > 0 && frame.length > 0 && <p className="muted post-frame">All other variables of {frame.map((x, i) => <span key={i}>{i > 0 && ', '}<b>{x.name}</b></span>)} stay unchanged.</p>}
      <OperationCheck op={op} rows={rows} />
    </div>
  )
}

// ---- defined value of a variable

/** The value a world variable has in every state, as one expression over other world variables: "x = [value]", with if…then…else and a text form. */
export function ComputedEditor({ v, e, onChange }: { v: Variable; e: Expr | null; onChange: (e: Expr | null) => void }) {
  const p = useProject()
  const ctx = useMemo<Ctx>(() => ({ p }), [p])
  const vars = useMemo(() => itemsOfKind(p, 'variable').filter((w) => w.layer === 'domain' && w.id !== v.id), [p, v.id])
  const [text, setText] = useState(false)
  const row = eq(variable(v.id as Id<'variable'>), e ?? HOLE)
  const diags = e ? check(ctx, row).filter((d) => d.level === 'error') : []
  const set = (x: Expr) => onChange(x.k === 'cmp' ? x.r : null)
  const env: Env = { p, root: row, ctx, vars, edit: (path, to) => set(path.length ? replaceAt(row, path, to) : to), wrap: () => {}, remove: () => {} }
  const name = variableName(p, v)
  return (
    <div className="rule post-editor">
      <div className="tx-tabs">
        <button type="button" className={text ? '' : 'on'} onClick={() => setText(false)}>Value</button>
        <button type="button" className={text ? 'on' : ''} onClick={() => setText(true)} title="Edit as text">Text</button>
      </div>
      <div className="post-row">
        <div className="post-body">
          {text
            ? <TextEdit e={row} ctx={ctx} onChange={set} brief />
            : <>
                <span className="cond-word">{name} =</span>
                <Operand env={env} x={e ?? HOLE} path={[1]} ty={slotType(ctx, row, [1])} />
                {e && e.k !== 'ite' && <button type="button" className="hold-btn" title="Choose the value by a condition" onClick={() => onChange(ite(HOLE, e, HOLE))}>if…then…else</button>}
              </>}
        </div>
        {e && <button type="button" className="x" title="Remove" onClick={() => onChange(null)}><Icon name="x" size={12} /></button>}
      </div>
      {diags.map((d, k) => <div key={k} className="cond-err">{d.msg}</div>)}
    </div>
  )
}

interface AutoCheck<R> { auto: boolean; toggle: () => void; busy: boolean; run: () => void; interrupt: () => void; done: R | null; fresh: boolean; state: string }
/** Runs an async solver check when `key` changes (after a pause), unless switched off; can be stopped. The last result is kept (greyed out) while it is stale. */
function useAutoCheck<R extends { status: string }>(key: string, check: (stopped: () => boolean) => Promise<R>): AutoCheck<R> {
  const [res, setRes] = useState<{ key: string; r: R } | null>(null)
  const [auto, setAuto] = useState(() => { try { return localStorage.getItem('hazardfox.autocheck') !== '0' } catch { return true } })
  const [busy, setBusy] = useState(false)
  const stop = useRef(false)
  const fn = useRef(check)
  fn.current = check
  const run = async () => {
    stop.current = false
    setBusy(true)
    const r = await fn.current(() => stop.current).catch((x) => ({ status: 'unknown', reason: (x as Error).message }) as unknown as R)
    setBusy(false)
    if (!stop.current) setRes({ key, r })
  }
  const interrupt = () => { stop.current = true; interruptSolver(); setBusy(false) }
  const toggle = () => setAuto((v) => { try { localStorage.setItem('hazardfox.autocheck', v ? '0' : '1') } catch { /* ignore */ } if (v) interrupt(); return !v })
  useEffect(() => {
    if (!auto) return
    const t = setTimeout(run, 350)
    return () => { clearTimeout(t); if (busy) interrupt() }
  }, [key, auto]) // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = res?.key === key
  const done = res?.r ?? null
  return { auto, toggle, busy, run, interrupt, done, fresh, state: busy ? 'busy' : !auto && !fresh ? 'off' : !done ? 'busy' : done.status }
}

/** The status bar pinned to the bottom of an editor dialog: icon, headline, one line, and the buttons. */
function CheckBar<R extends { status: string }>({ c, what, sat, never, onOpen }: { c: AutoCheck<R>; what: string; sat: string; never: string; onOpen: () => void }) {
  const { busy, auto, done, fresh, state } = c
  const stale = !fresh && !!done
  return (
    <div className={'feasible ' + state + (stale ? ' stale' : '')}>
      <span className="feasible-icon"><Icon name={state === 'sat' ? 'check' : state === 'never' ? 'x' : 'search'} size={14} /></span>
      <div className="feasible-text">
        <b>{busy || !done ? `Checking whether ${what}…` : state === 'off' ? 'Automatic check is off' : done.status === 'sat' ? sat : done.status === 'never' ? never : 'Not decided'}</b>
        <span>{busy ? 'Asking the solver, given the domain laws (gives up after a few seconds).' : state === 'off' ? `Check whether ${what}, given the domain laws.` : !done ? 'Asking the solver, given the domain laws.' : done.status === 'unknown' ? (done as unknown as { reason: string }).reason : ''}</span>
      </div>
      {busy && <button type="button" onClick={c.interrupt}>Stop</button>}
      {!busy && !auto && !fresh && <button type="button" onClick={c.run}>Check now</button>}
      {!busy && fresh && done?.status === 'sat' && <button type="button" onClick={onOpen}>Show an example</button>}
      {!busy && fresh && done?.status === 'never' && <button type="button" onClick={onOpen}>Why not?</button>}
      <label className="feasible-auto" title="Check automatically while editing"><input type="checkbox" checked={auto} onChange={c.toggle} />Auto</label>
    </div>
  )
}

/** Lists the parts of a conflict: laws as links, the rest tagged with where they come from. */
function WhyCore({ core }: { core: { text: string; law?: Id<'assumption'>; from?: string }[] }) {
  const labels = useLabels()
  return core.length ? (
    <ul className="why-core">
      {core.map((c, i) => (
        <li key={i} className={c.law ? 'law' : 'cond'}>
          <span className="why-tag">{c.law ? <Ref id={c.law} /> : c.from === 'pre' ? 'Precondition' : c.from === 'post' ? 'Postcondition' : 'This condition'}</span>
          <span>{renderText(labels, c.text)}</span>
        </li>
      ))}
    </ul>
  ) : <p className="muted">It contradicts itself or the domain rules (the smallest conflicting set was too large to isolate).</p>
}

/** "Is this possible?": asks the solver whether the condition can hold given the domain laws, and shows a smallest example state or why not. */
function FeasibilityCheck({ e, ctx }: { e: Expr; ctx: Ctx }) {
  const [open, setOpen] = useState(false)
  const c = useAutoCheck<Feasibility>(JSON.stringify(e), (stopped) => checkCondition(ctx.p, e, ctx, stopped))
  const sat = c.done?.status === 'sat' ? c.done : null, never = c.done?.status === 'never' ? c.done : null
  return (
    <>
      <CheckBar c={c} what="this can happen" sat="This situation can occur" never="This situation can never occur" onOpen={() => setOpen(true)} />
      {sat && c.fresh && open && (
        <Modal title="A state where this holds" huge stacked onClose={() => setOpen(false)}>
          <EscapeFirst onEscape={() => setOpen(false)} />
          <p className="muted">One example with {sat.instances} instance{sat.instances > 1 ? 's' : ''} of each repeated entity, showing only what the condition mentions.</p>
          <div className="feasible-dia">{sat.diagram.boxes.length ? <DomainSvg layout={sat.diagram} /> : <ul>{sat.example.map((x, i) => <li key={i}>{x.label} = {x.value}</li>)}</ul>}</div>
        </Modal>
      )}
      {never && c.fresh && open && (
        <Modal title="Why this can never hold" wide stacked onClose={() => setOpen(false)}>
          <EscapeFirst onEscape={() => setOpen(false)} />
          <p>No state satisfies this condition together with the domain laws{never.core.length > 1 ? '. These parts contradict each other, and none can be left out:' : '.'}</p>
          <WhyCore core={never.core} />
          {never.core.length > 0 && !never.core.some((x) => x.law) && <p className="muted">The laws are not involved: the condition contradicts itself (or the domain's typing).</p>}
          {never.core.some((x) => x.law) && <p className="muted">Relax or remove one of the laws, or change the condition, to make it possible. Laws state facts of the domain, never goals.</p>}
        </Modal>
      )}
    </>
  )
}

/** Status bar of an operation's dialogs: can it be carried out (precondition, postcondition and laws together), with the state before and after as diagrams. `rows` replaces the postcondition (the interrupted outcome). */
export function OperationCheck({ op, rows }: { op: ItemOf<'operation'>; rows?: Expr[] }) {
  const p = useProject()
  const [open, setOpen] = useState(false)
  const o = useMemo(() => (rows ? { ...op, post: rows } : op), [op, rows])
  const c = useAutoCheck<OpFeasibility>(JSON.stringify([o.pre, o.post, o.params, o.interrupt]), (stopped) => checkOperation(p, o, stopped))
  const sat = c.done?.status === 'sat' ? c.done : null, never = c.done?.status === 'never' ? c.done : null
  if (!o.pre && !o.post.length) return null
  return (
    <>
      <CheckBar c={c} what="this operation can be carried out" sat="This operation can be carried out" never="This operation can never be carried out" onOpen={() => setOpen(true)} />
      {sat && c.fresh && open && (
        <Modal title={`${op.title || 'Operation'}: before and after`} huge stacked onClose={() => setOpen(false)}>
          <EscapeFirst onEscape={() => setOpen(false)} />
          <p className="muted">One way to carry it out, with {sat.instances} instance{sat.instances > 1 ? 's' : ''} of each repeated entity, showing only what its conditions mention. Variables the postcondition does not set stay as they were. <span className="op-key del">Removed</span> <span className="op-key add">Added</span> <span className="op-key chg">Changed value</span></p>
          <div className="op-states">
            <div><h4>Before</h4><div className="feasible-dia">{sat.before.boxes.length ? <DomainSvg layout={sat.before} /> : <p className="muted">Nothing visible.</p>}</div></div>
            <div><h4>After</h4><div className="feasible-dia">{sat.after.boxes.length ? <DomainSvg layout={sat.after} /> : <p className="muted">Nothing visible.</p>}</div></div>
          </div>
          <ul className="op-changes">{sat.changes.length ? sat.changes.map((x, i) => <li key={i}>{x}</li>) : <li className="muted">No visible change.</li>}</ul>
        </Modal>
      )}
      {never && c.fresh && open && (
        <Modal title="Why this operation can never be carried out" wide stacked onClose={() => setOpen(false)}>
          <EscapeFirst onEscape={() => setOpen(false)} />
          <p>No state allows it{never.core.length > 1 ? '. These parts contradict each other, and none can be left out:' : '.'}</p>
          <WhyCore core={never.core} />
          <p className="muted">A precondition says when the operation is possible, a postcondition what it does; both must fit the laws of the domain, before and after.</p>
        </Modal>
      )}
    </>
  )
}

/** Closes only the topmost dialog on Escape (the dialog below listens on the window too). */
function EscapeFirst({ onEscape }: { onEscape: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onEscape() } }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [onEscape])
  return null
}
