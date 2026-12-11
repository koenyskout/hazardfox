import { TIME_UNITS, type TimeUnit, isTimeUnit } from '../../model/expr/time'
import { type ReactNode, useState, useMemo, useEffect } from 'react'
import { ARITY_WORD, EntityPill, Env, freshName, Q, varOpts, VarPill } from './ExprEnv'
import { type CmpOp, type EventId, type Expr, type Fn, QUANT_LABELS, type Quantifier, QUANTIFIERS } from '../../model/expr/ast'
import { itemsOfKind } from '../../model/project/tree'
import { eq, HOLE, num, quant, val } from '../../model/expr/build'
import { at, renameName, walk } from '../../model/expr/walk'
import { Select } from '../common/Select'
import { Icon } from '../../render/Icon'
import { NameChip, nameOption } from '../common/NameChip'
import type { Project } from '../../model/project/item'
import { createdEntity, isA, isPredicate, manyEntity } from '../../model/domain/relations'
import { RichText, TextInput } from '../common/Fields'
import { type Id, kindsWith } from '../../model/base/ids'
import { useLabels } from '../common/projectHooks'
import { type Candidate, fills, opsForType, bindingsAt, slotType } from '../../model/lang/slots'
import { ANY, BOOL, check, type Ty, typeOf } from '../../model/lang/typing'
import { Cascade, type CGroup, type COpt } from '../common/Cascade'
import { readRel, type Relationship } from '../../model/domain/relationship'
import type { Variable } from '../../model/domain/variable'
import { renderText } from '../../model/project/labels'
import { printExpr } from '../../model/lang/text/print'


/** and / or: members as rows, with buttons for what may be added. */
export function Group({ env, x, path, head, top, onRemove }: { env: Env; x: Expr; path: number[]; head?: ReactNode; top?: boolean; onRemove?: () => void }) {
  const members = x.k === 'and' || x.k === 'or' ? x.of : x.k === 'hole' ? [] : [x]
  const kind = x.k === 'or' ? 'any' : 'all'
  const { edit } = env
  const [more, setMore] = useState(false)
  const many = firstMany(env.p)
  const events = useMemo(() => kindsWith('event').some((k) => itemsOfKind(env.p, k).length > 0), [env.p])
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
                {members.map((m, i) => { const swap = (d: number) => () => { const o = [...members]; [o[i], o[i + d]] = [o[i + d], o[i]]; setMembers(o) }; return <Row key={i} env={env} x={m} path={pathOf(i)} onRemove={() => setMembers(members.filter((_, j) => j !== i))} move={members.length > 1 ? [i > 0 ? swap(-1) : null, i < members.length - 1 ? swap(1) : null] : undefined} /> })}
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
          <button className="more" aria-expanded={more} title="Other kinds of condition" onClick={() => setMore(!more)}>{more ? '▾' : '▸'} more</button>
          {more && <>
            {x.k !== 'hole' && !lone && <button title="A nested group" onClick={() => add({ k: x.k === 'or' ? 'and' : 'or', of: [HOLE, HOLE] })}><Icon name="plus" size={12} /> {x.k === 'or' ? 'all of' : 'any of'}</button>}
            <button title="Holds when the condition does not" onClick={() => put({ k: 'not', e: HOLE })}><Icon name="plus" size={12} /> not</button>
            <button title="If one condition holds, another must hold too" onClick={() => put({ k: 'imp', a: HOLE, b: HOLE })}><Icon name="plus" size={12} /> if…then</button>
            <button title="Two conditions hold together or fail together" onClick={() => put({ k: 'iff', a: HOLE, b: HOLE })}><Icon name="plus" size={12} /> iff</button>
            {many && <button title="About instances of an entity that has several: some, every or no instance" onClick={() => put(quant('some', '', many, HOLE))}><Icon name="plus" size={12} /> instance</button>}
            {events && <button title="Time since a control action or feedback occurred. Checked only in traces with step times." onClick={() => put({ k: 'cmp', op: '≥', l: { k: 'app', fn: 'since', args: [{ k: 'event', id: '' as EventId }] }, r: num('', 's') })}><Icon name="plus" size={12} /> time since an event</button>}
            <button title="A condition in words, for something that is not a variable. Traces treat it as true or false." onClick={() => put({ k: 'text', text: '' })}><Icon name="plus" size={12} /> free text</button>
          </>}
        </div>}
      </div>
    </>
  )
}

const firstMany = (p: Project) => itemsOfKind(p, 'entity').find((x) => manyEntity(p, x.id))?.id

/** One member of a group: a nested group, negation, quantifier, or a single condition. */
function Row({ env, x, path, onRemove, move }: { env: Env; x: Expr; path: number[]; onRemove: () => void; /** reorder within the group (null = not possible in that direction) */ move?: [(() => void) | null, (() => void) | null] }) {
  const { edit } = env
  const remove = <span className="mv-box">{move && <><button type="button" className="x" title="Move up" disabled={!move[0]} onClick={move[0] ?? undefined}><Icon name="up" size={12} /></button><button type="button" className="x" title="Move down" disabled={!move[1]} onClick={move[1] ?? undefined}><Icon name="down" size={12} /></button></>}<button className="x" title="Remove" onClick={onRemove}><Icon name="x" size={12} /></button></span>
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
        <div className="ite-line"><button type="button" className="decl-add" title="Give the value for when the condition does not hold" onClick={() => edit(path, { k: 'ite', c: x.a, a: x.b, b: HOLE })}><Icon name="plus" size={12} /> else</button></div>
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
        <div className="ite-line"><span className="cond-word">else</span><div className="ite-cond"><Row env={env} x={x.b} path={[...path, 2]} onRemove={() => edit(path, { k: 'imp', a: x.c, b: x.a })} /></div></div>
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
  const entities = itemsOfKind(p, 'entity').filter((e) => manyEntity(p, e.id) || e.id === x.entity) // an end of a relationship may be many by its cardinality only
  const body = x.body
  const multi = body.k === 'and' || body.k === 'or'
  return (
    <div className="cond xr cond-q">
      <div className="decl">
        <span className="cond-word">for</span>
        <Select value={x.q} onChange={(ev) => edit(path, { ...x, q: ev.target.value as Quantifier })}>{QUANTIFIERS.map((q) => <option key={q} value={q} label={QUANT_LABELS[q]}><Icon name={`quant-${q}`} size={13} /> {QUANT_LABELS[q]}</option>)}</Select>
        <Select value={x.entity} onChange={(ev) => edit(path, { ...x, entity: ev.target.value, name: x.name || freshName(p, env.root, ev.target.value) })}>
          <option value="" disabled hidden>entity…</option>
          {entities.map((e) => <option key={e.id} value={e.id} label={e.title.trim() || 'instance'}><EntityPill e={e} /></option>)}
        </Select>
        <input className="decl-name" value={x.name} placeholder="name" onChange={(ev) => { const to = ev.target.value.replace(/\s/g, ''); edit(path, { ...x, name: to, body: x.name && to ? renameName(x.body, x.name, to) : x.body }) }} />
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
  const sc = bindingsAt(env.ctx, env.root, path).bindings ?? {}
  const alive = Object.keys(sc).filter((n) => createdEntity(p, sc[n]))
  const pick = (v: string) => {
    if (v === '\0words') return edit(path, { k: 'text', text: '' })
    if (v === '\0true' || v === '\0false') return edit(path, { k: 'const', v: v.slice(1) })
    if (v === '\0all') return edit(path, { k: 'and', of: [HOLE, HOLE] })
    if (v === '\0any') return edit(path, { k: 'or', of: [HOLE, HOLE] })
    if (v === '\0not') return edit(path, { k: 'not', e: HOLE })
    if (v === '\0some') return edit(path, quant('some', '', firstMany(p) ?? (''), HOLE))
    if (v === '\0imp') return edit(path, { k: 'imp', a: HOLE, b: HOLE })
    if (v === '\0iff') return edit(path, { k: 'iff', a: HOLE, b: HOLE })
    if (v === '\0if') return edit(path, { k: 'ite', c: HOLE, a: HOLE, b: HOLE })
    if (v === '\0exists') { const [n] = alive; return edit(path, { k: 'member', name: n, entity: sc[n] as Id<'entity'> }) }
    if (v === '\0event') return edit(path, { k: 'cmp', op: '≥', l: { k: 'app', fn: 'since', args: [{ k: 'event', id: '' as EventId }] }, r: num('', 's') })
    const [k0, a0] = v.split('\0')
    if (k0 === 'param') return edit(path, eq({ k: 'param', name: a0 }, HOLE))
    if (k0 === 'name') return edit(path, eq({ k: 'name', name: a0 }, HOLE))
    const x = p.items[v]
    if (x?.kind === 'definition') { const sc = bindingsAt(env.ctx, env.root, path).bindings ?? {}; return edit(path, { k: 'call', def: x.id, args: x.params.map((q) => Object.keys(sc).find((n) => sc[n] === q.entity) ?? '') }) }
    if (x?.kind !== 'variable') return
    ensureNames(env, path, mkVar(x.id), (e) => edit(path, x.type === 'boolean' ? e : eq(e, HOLE)))
  }
  const given = env.ctx.given ?? []
  const params = [...Object.keys(env.ctx.params ?? {}).map((n) => ({ n, k: 'param' })), ...Object.keys(sc).filter((n) => given.includes(n)).map((n) => ({ n, k: 'param' }))]
  const insts = Object.keys(sc).filter((n) => !given.includes(n))
  const groups: CGroup[] = [
    { key: 'var', label: 'Variable', options: varOpts(p, labels, vars, vars, (v) => v.id) },
    ...(params.length ? [{ key: 'param', label: 'Parameter', options: params.map(({ n }): COpt => ({ value: (env.ctx.params?.[n] ? 'param' : 'name') + '\0' + n, text: n, node: <NameChip ctx={env.ctx} name={n} param /> })) }] : []),
    ...(insts.length ? [{ key: 'inst', label: 'Instance', options: insts.map((n): COpt => ({ value: 'name\0' + n, text: n, node: <NameChip ctx={env.ctx} name={n} /> })) }] : []),
    { key: 'val', label: 'Value', options: [{ value: '\0true', text: 'true always', node: <>true (always holds)</> }, { value: '\0false', text: 'false never', node: <>false (never holds)</> }] },
    { key: 'cond', label: 'Other condition', options: [{ value: '\0all', text: 'all of', node: <>all of…</> }, { value: '\0any', text: 'any of', node: <>any of…</> }, { value: '\0not', text: 'not', node: <>not…</> }, { value: '\0some', text: 'instance some every', node: <>for instances of an entity…</> }, { value: '\0words', text: 'in words', node: <>in words…</> }, ...(alive.length ? [{ value: '\0exists', text: 'exists instance created deleted', node: <>an instance exists…</> }] : []), { value: '\0event', text: 'time since an event', node: <>time since an event…</> }, { value: '\0imp', text: 'if then implies', node: <>if … then…</> }, { value: '\0iff', text: 'iff equivalent exactly when', node: <>… iff …</> }, { value: '\0if', text: 'if then else', node: <>if … then … else…</> }] },
  ]
  const defs = itemsOfKind(p, 'definition').filter((d) => d.id !== env.ctx.self && typeOf({ p, self: env.ctx.self }, { k: 'call', def: d.id, args: d.params.map((x) => x.name) }).t === 'bool')
  if (defs.length) groups.splice(1, 0, { key: 'def', label: 'Named condition', options: defs.map((d) => ({ value: d.id, text: `${labels[d.id]} ${d.title}`, node: <>{labels[d.id]} {d.title || 'untitled'}</> })) })
  return <Cascade className="cond-var" groups={groups} onPick={pick} display={<span className="muted">variable or condition…</span>} />
}

/** Names for the many-ends of a variable put in a slot: an instance name in scope, else a new quantifier around the condition. */
type V = Extract<Expr, { k: 'var' }>

const mkVar = (id: Id<'variable'>): V => ({ k: 'var', id })

function ensureNames(env: Env, path: number[], v: V, done: (e: Expr) => void): void {
  const cand = fills(bindingsAt(env.ctx, env.root, path), ANY).find((c): c is Extract<Candidate, { k: 'var' }> => c.k === 'var' && c.id === v.id)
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
  if (x.k === 'member') {
    const sc = bindingsAt(env.ctx, env.root, path).bindings ?? {}
    const names = Object.keys(sc).filter((n) => createdEntity(env.p, sc[n]))
    return (
      <div className="cond xr">
        <Select value={x.name} onChange={(ev) => edit(path, { ...x, name: ev.target.value, entity: sc[ev.target.value] as Id<'entity'> })}>
          {!names.includes(x.name) && <option value={x.name}>{x.name || '?'}</option>}
          {names.map((n) => nameOption(env.ctx, n, env.p.items[sc[n]]?.title.trim()))}
        </Select>
        <span className="cond-word">exists</span>
        {env.ctx.primes
          ? <Select className="cond-op" value={x.next ? 'after' : 'before'} onChange={(ev) => edit(path, { ...x, next: ev.target.value === 'after' || undefined })}><option value="before">before</option><option value="after">afterwards</option></Select>
          : <span className="cond-word">now</span>}
        {remove}
      </div>
    )
  }
  if (x.k === 'call') {
    const d = env.p.items[x.def]
    const sc = bindingsAt(env.ctx, env.root, path).bindings ?? {}
    return (
      <div className="cond xr">
        <Select value={x.def} onChange={(ev) => edit(path, { k: 'call', def: ev.target.value, args: [] })}>
          {itemsOfKind(env.p, 'definition').map((q) => <option key={q.id} value={q.id}>{q.title || labels[q.id]}</option>)}
        </Select>
        {d?.kind === 'definition' && d.params.map((q, i) => (
          <Select key={i} value={x.args[i] ?? ''} onChange={(ev) => edit(path, { ...x, args: d.params.map((_, j) => (j === i ? ev.target.value : x.args[j] ?? '')) })}>
            <option value="" disabled hidden>{q.name}…</option>
            {Object.keys(sc).filter((n) => isA(env.p, sc[n], q.entity)).map((n) => nameOption(env.ctx, n))}
          </Select>
        ))}
        <span className="cond-word">holds</span>
        {remove}
      </div>
    )
  }
  const l = x.k === 'cmp' || x.k === 'between' || x.k === 'in' ? (x.k === 'cmp' ? x.l : x.e) : x
  const lpath = [...path, 0]
  const sc = bindingsAt(env.ctx, env.root, path)
  const lt = x.k === 'var' || x.k === 'name' || x.k === 'const' ? BOOL : typeOf(sc, l)
  const ops = opsForType(lt)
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
    <div className={'cond xr' + (truth !== null ? ' tr' : '')}>
      {truth !== null ? <>
        <Operand env={env} x={bvar!} path={x.k === 'var' ? path : lpath} ty={BOOL} />
        <button type="button" className={'truth ' + (truth ? 't' : 'f')} title={(truth ? 'Holds' : 'Does not hold') + ' (click to switch)'} onClick={() => edit(path, eq(bvar!, val(truth ? 'false' : 'true')))}><span className={'wv-ver ' + (truth ? 't' : 'f')}>{truth ? '✓' : '✕'}</span>{truth ? 'holds' : 'does not hold'}</button>
      </> : <>
        <Operand env={env} x={l} path={lpath} ty={ANY} />
        {op !== null && (ops.length
          ? <Select className="cond-op" value={op} onChange={(ev) => setOp(ev.target.value)}>{ops.map((o) => <option key={o} value={o}>{o === 'between' ? 'between' : o === 'in' ? '∈ one of' : o}</option>)}</Select>
          : <span className="cond-word">{op}</span>)}
        {x.k === 'cmp' && <Operand env={env} x={x.r} path={[...path, 1]} ty={slotType(env.ctx, env.root, [...path, 1])} />}
        {x.k === 'between' && <><Operand env={env} x={x.lo} path={[...path, 1]} ty={slotType(env.ctx, env.root, [...path, 1])} /><span className="cond-word">and</span><Operand env={env} x={x.hi} path={[...path, 2]} ty={slotType(env.ctx, env.root, [...path, 2])} /></>}
        {x.k === 'in' && <span className="cond-set">{x.set.map((m, i) => <Operand key={i} env={env} x={m} path={[...path, i + 1]} ty={slotType(env.ctx, env.root, [...path, i + 1])} />)}<button type="button" className="x" title="Add a value" onClick={() => edit(path, { ...x, set: [...x.set, HOLE] })}><Icon name="plus" size={12} /></button></span>}
      </>}
      {!(path.length > 1 && (parent => parent?.k === 'app' && parent.fn === 'heldFor')(at(env.root, path.slice(0, -1)))) && <button type="button" className="hold-btn" title="Require this to have held for a time (checked only in traces with step times)" onClick={() => edit(path, { k: 'cmp', op: '≥', l: { k: 'app', fn: 'heldFor', args: [x] }, r: num('', 's') })} aria-label="Require this to have held for a time">⏱</button>}
      {remove}
      <Problems env={env} path={path} />
    </div>
  )
}

/** Type problems of the condition at path, if any (the editor does not create them, but text and old data can). */
function Problems({ env, path }: { env: Env; path: number[] }) {
  const x = at(env.root, path)
  const sc = bindingsAt(env.ctx, env.root, path)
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
  const events = kindsWith('event').flatMap((k) => itemsOfKind(p, k))
  return (
    <div className="cond cond-ev">
      <TimeEdit x={x} onChange={(n) => edit(path, n)} />
      <span className="cond-word">after</span>
      <Select value={ev} onChange={(e) => edit(path, { ...x, l: { k: 'app', fn: 'since', args: [{ k: 'event', id: e.target.value as EventId }] } })}>
        <option value="" disabled hidden>event…</option>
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
export function Operand(props: OperandProps) {
  const { env, x, path } = props
  const inner = <OperandBase {...props} />
  if (x.k !== 'var' || !env.newOk?.(path)) return inner
  const { next, ...old } = x
  return (
    <span className={'ov' + (next ? ' new' : '')}>
      {inner}
      <span className="ov-seg" role="group" aria-label="Value read">
        <button type="button" className={next ? '' : 'on'} title="The value before the operation" onClick={() => next && env.edit(path, old)}>before</button>
        <button type="button" className={next ? 'on' : ''} title="The value after the operation (defined by a row `x′ = …` or `x′ in {…}`)" onClick={() => !next && env.edit(path, { ...old, next: true })}>after</button>
      </span>
    </span>
  )
}

/** A match on a yes/no value always has the two arms: filled in once the value is chosen. */
function BoolArms({ onFill }: { onFill: () => void }) {
  useEffect(onFill)
  return null
}

type VarX = Extract<Expr, { k: 'var' }>
type Choose = (display: ReactNode, value?: string) => ReactNode

/** A variable operand: its pill, and a picker for each many-end (or the relationship's sentence). */
function VarOperand({ env, x, path, cands, choose }: OperandProps & { x: VarX; cands: Candidate[]; choose: Choose }) {
  const { p, vars, edit } = env
  const here = (e: Expr) => edit(path, e)
    const cand = cands.find((c): c is Extract<Candidate, { k: 'var' }> => c.k === 'var' && c.id === x.id)
    const v = p.items[x.id]
    const rel = v?.kind === 'variable' && isPredicate(p, v) ? (p.items[v.parent!] as Relationship) : null
    /** instances reachable from an instance in scope through a relationship whose far end is single: "the House that has opening" */
    const navs = (target: Id<'entity'>) => Object.entries(env.ctx.bindings ?? {}).flatMap(([name, ent]) => itemsOfKind(p, 'relationship').flatMap((r) => {
      const fi = r.ends.findIndex((m) => isA(p, ent, m.entity)), ti = r.ends.findIndex((m, i) => i !== fi && isA(p, target, m.entity))
      if (fi < 0 || ti < 0 || !['1', '0..1'].includes(r.ends[ti].card)) return []
      return [{ key: `${name}|${r.id}`, text: `${p.items[target]?.title.trim() || 'instance'} of ${name}` }]
    }))
    const pick1 = (end: number) => {
      const e = cand?.ends.find((m) => m.end === end)
      if (!e) return null
      return e.many
        ? <Select key={'at' + end} className="cond-at" value={x.at?.[end] ?? ''} onChange={(ev) => { const at = [...(x.at ?? [])]; let n = ev.target.value; if (n.startsWith('\0')) { const [from, rel] = n.slice(1).split('|'); n = env.navigate!(from, rel, e.entity) }; at[end] = n; here({ ...x, at }) }}>
            <option value="">any {p.items[e.entity]?.title.trim() || 'instance'}</option>
            {e.names.map((n) => nameOption(env.ctx, n))}
            {env.navigate && navs(e.entity).map((n) => <option key={n.key} value={'\0' + n.key}>{n.text}</option>)}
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

type IteX = Extract<Expr, { k: 'ite' }>

/** if / then / else. */
function IteOperand({ env, x, path }: OperandProps & { x: IteX }) {
  const { edit } = env
  return (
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
}

type CaseX = Extract<Expr, { k: 'case' }>

/** match … with: one line per case. */
function CaseOperand({ env, x, path, sc }: OperandProps & { x: CaseX; sc: ReturnType<typeof bindingsAt> }) {
  const { edit } = env
    const ts = typeOf(sc, x.on)
    const states = ts.t === 'enum' ? ts.states : ts.t === 'bool' ? ['true', 'false'] : []
    const used = x.arms.flatMap((a) => a.vs)
    const free = states.filter((s) => !used.includes(s))
    const setArm = (i: number, a: { vs: string[]; e: Expr }) => edit(path, { ...x, arms: x.arms.map((m, j) => (j === i ? a : m)) })
    return (
      <div className="ite-box">
        {ts.t === 'bool' && x.arms.length === 1 && !x.arms[0].vs.length && <BoolArms onFill={() => edit(path, { ...x, arms: [{ vs: ['true'], e: x.arms[0].e }, { vs: ['false'], e: HOLE }] })} />}
        <div className="ite-line"><span className="cond-word">match</span><Operand env={env} x={x.on} path={[...path, 0]} ty={ANY} /><span className="cond-word">with</span></div>
        {x.arms.map((a, i) => (
          <div key={i} className="ite-line">
            {a.vs.map((v) => <span key={v} className="cond-word">{v}<button type="button" className="x" title={`Take ${v} out of this case`} onClick={() => setArm(i, { ...a, vs: a.vs.filter((m) => m !== v) })}><Icon name="x" size={10} /></button></span>)}
            {free.length > 0 && <Select value="" onChange={(ev) => setArm(i, { ...a, vs: [...a.vs, ev.target.value] })}><option value="" disabled hidden>{a.vs.length ? '+ state' : 'state…'}</option>{free.map((s) => <option key={s}>{s}</option>)}</Select>}
            <span className="cond-word">→</span>
            <Operand env={env} x={a.e} path={[...path, i + 1]} ty={slotType(env.ctx, env.root, [...path, i + 1])} />
            <button type="button" className="x" title="Remove this case" onClick={() => edit(path, { ...x, arms: x.arms.filter((_, j) => j !== i) })}><Icon name="x" size={12} /></button>
          </div>
        ))}
        <div className="ite-line">
          {(states.length === 0 || free.length > 0) && <button type="button" className="hold-btn" title="Add a case for the states not covered yet" onClick={() => edit(path, { ...x, arms: [...x.arms, { vs: free.slice(0, 1), e: HOLE }] })}>+ case</button>}
          {x.arms.length > 1 && <button type="button" className="hold-btn" title="Merge the cases that give the same value" onClick={() => edit(path, { ...x, arms: x.arms.reduce<{ vs: string[]; e: Expr }[]>((o, a) => { const m = o.find((q) => printExpr(q.e) === printExpr(a.e)); if (m) m.vs = [...m.vs, ...a.vs]; else o.push({ ...a, vs: [...a.vs] }); return o }, []) })}>merge equal</button>}
        </div>
      </div>
    )
}

function OperandBase({ env, x, path, ty }: OperandProps) {
  const { p, edit, vars } = env
  const labels = useLabels()
  const sc = bindingsAt(env.ctx, env.root, path)
  const cands = fills(sc, ty).filter((c) => c.k !== 'var' || vars.some((v) => v.id === c.id))
  const here = (e: Expr) => edit(path, e)
  const unit = ty.t === 'num' ? ty.unit : null
  const pick = (v: string) => {
    const [k, a] = v.split('\0')
    switch (k) {
      case 'var': return ensureNames(env, path, mkVar(a), (e) => here(x.k === 'var' && x.next && e.k === 'var' ? { ...e, next: true } : e))
      case 'const': return here({ k: 'const', v: a })
      case 'number': return here({ k: 'const', v: '', ...(isTimeUnit(unit) ? { unit } : {}) })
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
    { key: 'param', label: 'Parameter', options: cands.flatMap((c): COpt[] => (c.k === 'param' ? [{ value: 'param\0' + c.name, text: c.name, node: <NameChip ctx={env.ctx} name={c.name} param /> }] : [])) },
    { key: 'inst', label: 'Instance', options: cands.flatMap((c): COpt[] => (c.k === 'name' ? [{ value: 'name\0' + c.name, text: c.name, node: <NameChip ctx={env.ctx} name={c.name} /> }] : [])) },
    { key: 'fn', label: 'Function', options: cands.flatMap((c): COpt[] => (c.k === 'fn' ? [{ value: 'fn\0' + c.fn, text: ARITY_WORD[c.fn], node: <>{ARITY_WORD[c.fn]}(…)</> }] : [])) },
  ]
  const choose = (display: ReactNode, value?: string) => <Cascade className="cond-var" groups={groups} value={value} onPick={pick} display={display} />
  switch (x.k) {
    case 'hole': return choose(<span className="muted">…</span>)
    case 'var': return <VarOperand env={env} x={x} path={path} ty={ty} cands={cands} choose={choose} />
    case 'const': {
      if (ty.t === 'enum') return <Select value={x.v} onChange={(ev) => here({ k: 'const', v: ev.target.value })}><option value="" disabled hidden>value…</option>{ty.states.map((s) => <option key={s}>{s}</option>)}</Select>
      if (ty.t === 'bool') return <Select value={x.v} onChange={(ev) => here({ k: 'const', v: ev.target.value })}><option>true</option><option>false</option></Select>
      if (ty.t === 'num' && !isTimeUnit(x.unit ?? null)) return <span className="cond-time"><input className="time-amount" type="number" step="any" value={x.v} placeholder="number" onChange={(ev) => here({ k: 'const', v: ev.target.value })} />{ty.unit && <span className="cond-word">{ty.unit}</span>}</span>
      return <TextInput value={x.v} onChange={(v) => here({ ...x, v })} placeholder={ty.t === 'num' ? 'number' : 'value'} />
    }
    case 'name': return choose(<NameChip ctx={env.ctx} name={x.name} />, 'name\0' + x.name)
    case 'param': return choose(<NameChip ctx={env.ctx} name={x.name} param />, 'param\0' + x.name)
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
    case 'ite': return <IteOperand env={env} x={x} path={path} ty={ty} />
    case 'case': return <CaseOperand env={env} x={x} path={path} ty={ty} sc={sc} />
    default: return <span className="cond-word">{printExpr(x)}</span>
  }
}

