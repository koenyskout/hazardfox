import { useMemo, useState } from 'react'
import { Cascade } from '../common/Cascade'
import { Icon } from '../../render/Icon'
import { useLabels, useProject } from '../common/hooks'
import { variableName } from '../../model/core/labels'
import { isA, worldVariables } from '../../model/core/relations'
import { manyEndsOf } from '../../model/core/variables'
import { assignment, opCtx, postDiags } from '../../model/formal/operations'
import { type Id, type ItemOf, type Variable } from '../../model/core/types'
import { HOLE, caseOf, children, eq, ite, primed, variable, replaceAt } from '../../model/core/expr'
import { isUnchanged } from '../../model/lang/text'
import { ANY, check, slotType, type Ctx } from '../../model/lang/typing'
import { type Expr } from '../../model/core/types'
import { Env, Operand, useNavigate, TextEdit, varOpts } from './ExprEditor'
import { OperationCheck } from './Feasibility'

// ---- operation postcondition

/** The postcondition of an operation as rows: "set [variable] to [value]", "[variable] stays unchanged", or a text row (conditions, constraints). Rows run top to bottom. */
export function PostEditor({ op, rows = op.post, onChange, bare }: { op: ItemOf<'operation'>; rows?: Expr[]; onChange: (post: Expr[]) => void; /** the check bar is shown by the dialog footer */ bare?: boolean }) {
  const p = useProject()
  const labels = useLabels()
  const ctx = useMemo(() => opCtx(p, op), [p, op])
  const navigate = useNavigate(op)
  const vars = useMemo(() => worldVariables(p), [p])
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
      {rows.length === 0 && <div className="muted post-empty">No rows: the operation changes nothing.</div>}
      {rows.map((row, i) => {
        const asg = assignment(row)
        const same = isUnchanged(row)
        const errs = diags.filter((d) => d.row === i && d.level === 'error')
        const env: Env = {
          p, root: row, ctx, vars, navigate,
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
                  {asg.r.k !== 'case' && <button type="button" className="hold-btn" title="Choose the value by the state of a variable" onClick={() => setRow(i, eq(asg.l, caseOf(HOLE, [[[], asg.r]])))}>match…</button>}{asg.r.k !== 'ite' && <button type="button" className="hold-btn" title="Choose the value by a condition" onClick={() => setRow(i, eq(asg.l, ite(HOLE, asg.r, ((v) => { const { next: _n, ...o } = v; return o })(asg.l))))}>if…then…else</button>}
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
      {!bare && <OperationCheck op={op} rows={rows} />}
    </div>
  )
}

// ---- defined value of a variable

/** The value a world variable has in every state, as one expression over other world variables: "x = [value]", with if…then…else and a text form. */
export function ComputedEditor({ v, e, onChange }: { v: Variable; e: Expr | null; onChange: (e: Expr | null) => void }) {
  const p = useProject()
  const ctx = useMemo<Ctx>(() => ({ p }), [p])
  const vars = useMemo(() => worldVariables(p).filter((w) => w.id !== v.id), [p, v.id])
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
