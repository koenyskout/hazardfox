import { selfBindings, selfNames, withSelf } from '../../model/lang/instances'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Cascade } from '../common/Cascade'
import { Icon } from '../../render/Icon'
import { useLabels, useProject } from '../common/projectHooks'
import { variableName } from '../../model/domain/names'
import { isA, manyEndsOf, worldVariables } from '../../model/domain/relations'
import { assignment, choice, existence, postDiags, quantAssign } from '../../model/operation/postcondition'
import { createdEntity } from '../../model/domain/relations'
import { Select } from '../common/Select'
import { opCtx } from '../../model/operation/precondition'
import type { Id, ItemOf } from '../../model/base/ids'
import type { Variable } from '../../model/domain/variable'
import { caseOf, eq, HOLE, ite, primed, variable } from '../../model/expr/build'
import { children, replaceAt } from '../../model/expr/walk'
import { isUnchanged } from '../../model/lang/text/print'
import { slotType } from '../../model/lang/slots'
import { ANY, check, type TypeCtx } from '../../model/lang/typing'
import type { Expr } from '../../model/expr/ast'
import { ConditionEditor, TextEdit, useNavigate } from './ExprEditor'
import { Env, varOpts } from './ExprEnv'
import { Operand } from './ExprRows'
import { OperationCheck } from './Feasibility'



// ---- operation postcondition

type RowKind = 'set' | 'keep' | 'choose' | 'each' | 'delete' | 'require'
const KIND_WORD: Record<RowKind, string> = { set: 'set', keep: 'keep', choose: 'choose', each: 'for each', delete: 'delete', require: 'require' }
const KIND_HINT: Record<RowKind, string> = {
  set: 'Sets a variable to a value: x′ = value',
  keep: 'The variable keeps its value: x′ = x',
  choose: 'The variable gets one of several values (the trace decides): x′ ∈ {a, b}',
  each: 'Sets the variable for every instance: all x in E: …',
  delete: 'Removes an instance: it exists before the operation and not after (delete o)',
  require: 'A condition over the values before (x) and after (x′) that must hold',
}
/** What a row is: `x′ = …`, `x′ = x`, `x′ ∈ {…}`, a quantified one of those, or any other condition (also a new row that is still empty). */
const rowKind = (row: Expr): RowKind => (isUnchanged(row) ? 'keep' : existence(row)?.exists === false ? 'delete' : assignment(row) ? 'set' : choice(row) ? 'choose' : quantAssign(row) ? 'each' : 'require')

/** A "⋯" button with a list of actions. */
function RowMenu({ items }: { items: { label: string; onClick: () => void; disabled?: boolean }[] }) {
  const btn = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!at) return
    const down = (e: MouseEvent) => { if (!(e.target as Element).closest('.row-menu') && !btn.current?.contains(e.target as Node)) setAt(null) }
    const away = (e: Event) => { if (!(e.target as Element).closest?.('.row-menu')) setAt(null) }
    window.addEventListener('mousedown', down, true); window.addEventListener('scroll', away, true); window.addEventListener('resize', away as () => void)
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away as () => void) }
  }, [at])
  return (
    <>
      <button ref={btn} type="button" className="x" title="More for this row" aria-label="More for this row" onClick={() => { const r = btn.current!.getBoundingClientRect(); setAt(at ? null : { x: Math.min(r.right, window.innerWidth - 8), y: r.bottom + 4 }) }}>⋯</button>
      {at && createPortal(
        <ul className="row-menu" style={{ right: window.innerWidth - at.x, top: at.y }}>
          {items.map((it, i) => <li key={i} className={it.disabled ? 'off' : ''} onClick={() => { if (it.disabled) return; setAt(null); it.onClick() }}>{it.label}</li>)}
        </ul>, document.body)}
    </>
  )
}

/** The postcondition of an operation as rows. Each row is one of: set a variable (`x′ = value`), keep it, choose its value from several (`x′ ∈ {a, b}`), a quantified one of those (text), or a free condition over the old and new values (`x′ ≥ x`). The order of rows does not matter. */
export function PostEditor({ op, rows = op.post, onChange, bare }: { op: ItemOf<'operation'>; rows?: Expr[]; onChange: (post: Expr[]) => void; /** the check bar is shown by the dialog footer */ bare?: boolean }) {
  const p = useProject()
  const labels = useLabels()
  const ctx = useMemo(() => opCtx(p, op), [p, op])
  const navigate = useNavigate(op)
  const vars = useMemo(() => worldVariables(p), [p])
  const diags = postDiags(p, op, rows)
  const [mode, setMode] = useState<'rows' | 'text'>('rows')
  const setRow = (i: number, x: Expr) => onChange(rows.map((r, j) => (j === i ? x : r)))
  const move = (i: number, d: number) => { const r = [...rows]; const [x] = r.splice(i, 1); r.splice(i + d, 0, x); onChange(r) }
  /** Instance names of the operation's parameters for the many-ends of a variable. */
  const namesFor = (v: Variable) => manyEndsOf(p, v).map((e) => op.params.find((q) => q.entity && !q.data && q.name && isA(p, q.entity, e.entity))?.name ?? '')
  const target = (id: Id<'variable'>) => { const n = namesFor(p.items[id] as Variable); return primed(id, ...(n.some(Boolean) ? n : [])) as Extract<Expr, { k: 'var' }> }
  const opts = (value: (v: Variable) => string) => varOpts(p, labels, vars, vars, value)
  const frame = op.params.filter((x) => x.entity && !x.data && x.name)
  /** Parameters whose instance the operation may delete: existing instances of entities whose instances are created. */
  const deletable = frame.filter((x) => !x.new && p.items[x.entity]?.kind === 'entity' && createdEntity(p, x.entity))
  const del = (name: string, ent: string): Expr => ({ k: 'not', e: { k: 'member', name, entity: ent as Id<'entity'>, next: true } })
  const adders: { key: string; label: string; title: string; make: (id: Id<'variable'>) => Expr }[] = [
    { key: 'set', label: 'set a value', title: KIND_HINT.set, make: (id) => eq(target(id), HOLE) },
    { key: 'choose', label: 'choose a value', title: KIND_HINT.choose, make: (id) => ({ k: 'in', e: target(id), set: [HOLE] }) },
    { key: 'keep', label: 'keep unchanged', title: KIND_HINT.keep, make: (id) => { const t = target(id); return eq(t, { ...t, next: undefined }) } },
  ]
  return (
    <div className="rule post-editor">
      <div className="post-head">
        <div className="tx-tabs">
          <button type="button" className={mode === 'rows' ? 'on' : ''} onClick={() => setMode('rows')}>Rows</button>
          <button type="button" className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')} title="Edit the rows as text, one row per line">Text</button>
        </div>
        <span className="muted post-hint">The order of rows does not matter. <span className="ov-old">before</span> is the value when the operation starts; <span className="ov-new">after</span> is the value another row defines; every after-value that is read must be defined by some row.</span>
      </div>
      {rows.map((row, i) => {
        const kind = rowKind(row)
        const asg = assignment(row), cho = choice(row)
        const tgt = asg?.l ?? cho?.l
        const keep = kind === 'keep'
        const errs = diags.filter((d) => d.row === i && d.level === 'error')
        const env: Env = {
          p, root: row, ctx, vars, navigate,
          edit: (path, to) => {
            if (keep && path.length === 1 && to.k === 'var') return setRow(i, eq({ ...to, next: true }, { ...to, next: undefined }))
            const x = path.length === 1 && path[0] === 0 && tgt && to.k === 'var' ? { ...to, next: true } : to
            setRow(i, path.length ? replaceAt(row, path, x) : x)
          },
          wrap: () => {}, remove: () => {},
          newOk: (path) => {
            if (!tgt || keep || (path.length === 1 && path[0] === 0)) return false
            let x: Expr | undefined = row
            for (const i of path) { if (!x) return false; x = children(x)[i] }
            return true
          },
        }
        const full = mode === 'text' || kind === 'each' || kind === 'require'
        const menu = [
          ...(kind === 'set' && asg ? [
            { label: 'Choose the value by a condition (if … then … else)', disabled: asg.r.k === 'ite', onClick: () => setRow(i, eq(asg.l, ite(HOLE, asg.r, ((v) => { const { next: _n, ...o } = v; return o })(asg.l)))) },
            { label: 'Choose the value by a state (match …)', disabled: asg.r.k === 'case', onClick: () => setRow(i, eq(asg.l, caseOf(HOLE, [[[], asg.r]]))) },
            { label: 'Allow several values instead (x′ ∈ {…})', onClick: () => setRow(i, { k: 'in', e: asg.l, set: [asg.r] }) },
          ] : []),
          ...(kind === 'choose' && cho ? [{ label: 'Set one value instead (x′ = …)', onClick: () => setRow(i, eq(cho.l, cho.set[0] ?? HOLE)) }] : []),
          ...(keep ? [{ label: 'Set a value instead (x′ = …)', onClick: () => setRow(i, eq((row as Extract<Expr, { k: 'cmp' }>).l, HOLE)) }] : []),
          { label: 'Move up', disabled: i === 0, onClick: () => move(i, -1) },
          { label: 'Move down', disabled: i === rows.length - 1, onClick: () => move(i, 1) },
        ]
        let body: ReactNode
        if (mode === 'text') body = <TextEdit e={row} ctx={ctx} onChange={(x) => setRow(i, x)} brief />
        else if (kind === 'each') body = <TextEdit e={row} ctx={ctx} onChange={(x) => setRow(i, x)} brief />
        else if (kind === 'require') body = <ConditionEditor compact e={row.k === 'hole' ? null : row} onChange={(x) => setRow(i, x ?? HOLE)} vars={vars} ctx={ctx} navigate={navigate} bar={<></>} />
        else if (keep) body = <><div className="post-cell"><Operand env={env} x={(row as Extract<Expr, { k: 'cmp' }>).r} path={[0]} ty={ANY} /></div><div className="post-line"><span className="post-verb">stays unchanged</span></div></>
        else if (asg) body = <>
          <div className="post-cell"><Operand env={env} x={asg.l} path={[0]} ty={ANY} /></div>
          <div className="post-line">
            <span className="post-verb">to</span>
            <div className="post-cell"><Operand env={env} x={asg.r} path={[1]} ty={slotType(ctx, row, [1])} /></div>
          </div>
        </>
        else if (cho) body = <>
          <div className="post-cell"><Operand env={env} x={cho.l} path={[0]} ty={ANY} /></div>
          <div className="post-line">
            <span className="post-verb">to one of</span>
            <div className="post-cell post-set">
            {cho.set.map((m, k) => (
              <span key={k} className="post-member">
                <Operand env={env} x={m} path={[k + 1]} ty={slotType(ctx, row, [k + 1])} />
                {cho.set.length > 1 && <button type="button" className="x" title="Remove this value" onClick={() => setRow(i, { k: 'in', e: cho.l, set: cho.set.filter((_, j) => j !== k) })}><Icon name="x" size={10} /></button>}
              </span>
            ))}
            <button type="button" className="x" title="Add a value" onClick={() => setRow(i, { k: 'in', e: cho.l, set: [...cho.set, HOLE] })}><Icon name="plus" size={12} /></button>
            </div>
          </div>
        </>
        else if (kind === 'delete') { const ex = existence(row)!, cur = op.params.find((x) => x.name === ex.name); body = <>
          <div className="post-cell"><Select value={ex.name} onChange={(e) => { const q = deletable.find((x) => x.name === e.target.value); if (q) setRow(i, del(q.name, q.entity)) }}>
            {!deletable.some((x) => x.name === ex.name) && <option value={ex.name}>{ex.name}</option>}
            {deletable.map((x) => <option key={x.name} value={x.name}>{x.name} ({p.items[x.entity]?.title.trim()})</option>)}
          </Select></div>
          <div className="post-line"><span className="post-verb">no longer exists{cur ? '' : ' (not a parameter)'}</span></div>
        </> }
        else body = null
        return (
          <div key={i} className={'post-row k-' + kind}>
            <span className="post-n">{i + 1}</span>
            <span className="post-kind" title={KIND_HINT[kind]}>{KIND_WORD[kind]}</span>
            <div className={'post-body' + (full ? ' full' : '')}>{body}</div>
            <span className="post-acts">
              <RowMenu items={menu} />
              <button type="button" className="x" title="Remove this row" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
            </span>
            {errs.map((d, k) => <div key={k} className="cond-err">{d.msg}</div>)}
          </div>
        )
      })}
      <div className="post-add">
        <span className="muted">Add a row:</span>
        {adders.map((a) => (
          <Cascade key={a.key} className="decl-add" title={a.title} groups={[{ key: 'var', label: 'Variable', options: opts((v) => v.id) }]} onPick={(v) => onChange([...rows, a.make(v)])} display={<><Icon name="plus" size={12} /> {a.label}…</>} />
        ))}
        {deletable.length > 0 && <Select className="decl-add" value="" title={KIND_HINT.delete} onChange={(e) => { const q = deletable.find((x) => x.name === e.target.value); if (q) onChange([...rows, del(q.name, q.entity)]) }}>
          <option value="">+ delete an instance…</option>
          {deletable.map((x) => <option key={x.name} value={x.name}>{x.name} ({p.items[x.entity]?.title.trim()})</option>)}
        </Select>}
        <button type="button" className="decl-add select" title={KIND_HINT.require} onClick={() => onChange([...rows, HOLE])}><span className="select-val"><Icon name="plus" size={12} /> condition</span></button>
      </div>
      <div className={'post-frame' + (rows.length ? '' : ' none')}>
        <Icon name="info" size={13} />
        {rows.length === 0
          ? <span><b>No rows: the operation says nothing about what changes.</b> Any variable may take any value. Add a row to state what it does; everything else of the instances it acts on then stays unchanged.</span>
          : frame.length
            ? <span>Everything else of {frame.map((x, i) => <span key={i}>{i > 0 && ', '}<b>{x.name}</b></span>)} <b>stays unchanged</b>. Variables of other instances are not constrained.</span>
            : <span>The operation acts on no instance (no parameter), so only these rows constrain it; nothing else is assumed to stay unchanged.</span>}
      </div>
      {!bare && <OperationCheck op={op} rows={rows} />}
    </div>
  )
}

// ---- defined value of a variable

/** The value a world variable has in every state, as one expression over other world variables: "x = [value]", with if…then…else and a text form. */
export function ComputedEditor({ v, e, onChange }: { v: Variable; e: Expr | null; onChange: (e: Expr | null) => void }) {
  const p = useProject()
  // a variable of a many entity: its own instance is `this`
  const ctx = useMemo<TypeCtx>(() => ({ p, bindings: selfBindings(p, v) }), [p, v])
  const vars = useMemo(() => worldVariables(p).filter((w) => w.id !== v.id), [p, v.id])
  const [text, setText] = useState(false)
  const self = selfNames(p, v).reduce<string[]>((at, x) => { at[x.end] = x.name; return at }, [])
  const row = eq(variable(v.id, ...self), e ? withSelf(p, v, e) : HOLE)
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
                {e && e.k !== 'ite' && e.k !== 'case' && <button type="button" className="hold-btn" title="Choose the value by a condition" onClick={() => onChange(ite(HOLE, e, HOLE))}>if…then…else</button>}
                {e && e.k !== 'ite' && e.k !== 'case' && <button type="button" className="hold-btn" title="Choose the value by the state of a variable" onClick={() => onChange(caseOf(HOLE, [[[], e]]))}>match…</button>}
              </>}
        </div>
        {e && <button type="button" className="x" title="Remove" onClick={() => onChange(null)}><Icon name="x" size={12} /></button>}
      </div>
      {diags.map((d, k) => <div key={k} className="cond-err">{d.msg}</div>)}
    </div>
  )
}


