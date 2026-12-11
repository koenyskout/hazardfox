import { useEffect, useMemo, useRef, useState } from 'react'
import { type DomainLayout, offsetLayout } from '../../model/diagram/domainLayout'
import { DomainSvg } from '../../render/DomainSvg'
import { getFlag, setFlag } from '../../state/settings'
import { Modal } from '../common/Modal'
import { Icon } from '../../render/Icon'
import { Ref } from '../common/Ref'
import { useLabels, useProject } from '../common/projectHooks'
import { renderText } from '../../model/project/labels'
import type { Id, ItemOf } from '../../model/base/ids'
import { checkCondition, checkOperation, type Feasibility, type OpFeasibility } from '../../model/solver/feasibility'
import { interruptSolver } from '../../model/solver/satisfiable'
import type { TypeCtx } from '../../model/lang/typing'
import type { Expr } from '../../model/expr/ast'



interface AutoCheck<R> { auto: boolean; toggle: () => void; busy: boolean; run: () => void; interrupt: () => void; done: R | null; fresh: boolean; state: string }
/** Runs an async solver check when `key` changes (after a pause), unless switched off; can be stopped. The last result is kept (greyed out) while it is stale. */
function useAutoCheck<R extends { status: string }>(key: string, check: (stopped: () => boolean) => Promise<R>): AutoCheck<R> {
  const [res, setRes] = useState<{ key: string; r: R } | null>(null)
  const [auto, setAuto] = useState(() => getFlag('autocheck', true))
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
  const toggle = () => setAuto((v) => { setFlag('autocheck', !v); if (v) interrupt(); return !v })
  useEffect(() => {
    if (!auto) return
    const t = setTimeout(run, 1500)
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
        <span>{busy ? 'Checking against the domain laws (gives up after a few seconds).' : state === 'off' ? `Check whether ${what}, given the domain laws.` : !done ? 'Checking against the domain laws.' : done.status === 'unknown' ? (done as unknown as { reason: string }).reason : ''}</span>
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
  ) : <p className="muted">It contradicts itself or the domain rules.</p>
}

/** Browsable list of examples: the first one, then the solver's further ones. The next one is looked up in advance, so `canNext` is false when there is none (or while still searching). */
function useExamples<R extends { status: string; block: string }>(key: string, first: R | null, more: (cur: R, seen: string[]) => Promise<R | { status: string }>) {
  const [st, setSt] = useState<{ key: string; hist: R[]; i: number } | null>(null)
  const [ahead, setAhead] = useState<{ id: string; r: R | 'none' } | null>(null)
  const cur = st?.key === key ? st : null
  const hist = cur ? cur.hist : first ? [first] : []
  const i = cur ? cur.i : 0
  const shown = hist[i] ?? null
  const atEnd = i === hist.length - 1
  const id = shown ? `${key}|${i}|${shown.block}` : ''
  const moreRef = useRef(more)
  moreRef.current = more
  useEffect(() => {
    if (!shown || !atEnd) return
    let live = true
    void moreRef.current(shown, hist.map((h) => h.block)).then((r) => { if (live) setAhead({ id, r: r.status === 'sat' ? (r as R) : 'none' }) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, atEnd])
  const found = ahead?.id === id && atEnd ? ahead.r : null
  const canNext = !atEnd || (found !== null && found !== 'none')
  const next = () => {
    if (!atEnd) setSt({ key, hist, i: i + 1 })
    else if (found && found !== 'none') setSt({ key, hist: [...hist, found], i: i + 1 })
  }
  const back = () => setSt({ key, hist, i: Math.max(0, i - 1) })
  return { shown, next, back, canBack: i > 0, canNext }
}

/** Previous / next example buttons. */
function ExampleNav({ ex }: { ex: { back: () => void; next: () => void; canBack: boolean; canNext: boolean } }) {
  return (
    <span className="example-nav">
      <button type="button" className="btn" onClick={ex.back} disabled={!ex.canBack} title="Previous example" aria-label="Previous example">◀</button>
      <button type="button" className="btn" onClick={ex.next} disabled={!ex.canNext} title={ex.canNext ? 'Next example' : 'No further example'} aria-label="Next example">▶</button>
    </span>
  )
}

/** The values an example chose for the value parameters. */
const ArgsLine = ({ args }: { args: { name: string; value: string }[] }) => (args.length ? <div className="op-args"><span className="muted">With</span> {args.map((x, i) => <span key={x.name}>{i ? ', ' : ''}<b>${x.name}</b> = {x.value}</span>)}</div> : null)

/** "Is this possible?": asks the solver whether the condition can hold given the domain laws, and shows a smallest example state or why not. */
export function FeasibilityCheck({ e, ctx }: { e: Expr; ctx: TypeCtx }) {
  const [open, setOpen] = useState(false)
  const key = JSON.stringify(e)
  const c = useAutoCheck<Feasibility>(key, (stopped) => checkCondition(ctx.p, e, ctx, stopped))
  const sat0 = c.done?.status === 'sat' ? c.done : null
  const ex = useExamples(key, sat0, (cur, seen) => checkCondition(ctx.p, e, ctx, () => false, cur.instances, [...seen]))
  const sat = ex.shown?.status === 'sat' ? ex.shown : null
  const never = c.done?.status === 'never' ? c.done : null
  return (
    <>
      <CheckBar c={c} what="this can happen" sat="This situation can occur" never="This situation can never occur" onOpen={() => setOpen(true)} />
      {sat0 && sat && c.fresh && open && (
        <Modal title="A state where this holds" huge stacked onClose={() => setOpen(false)}>
          <EscapeFirst onEscape={() => setOpen(false)} />
          <p className="muted">One example with {sat.instances} instance{sat.instances > 1 ? 's' : ''} of each repeated entity, showing only what the condition mentions. <ExampleNav ex={ex} /></p>
          <ArgsLine args={sat.args} />
          <div className="feasible-dia">{sat.diagram.boxes.length ? <DraggableDomain layout={sat.diagram} /> : <ul>{sat.example.map((x, i) => <li key={i}>{x.label} = {x.value}</li>)}</ul>}</div>
        </Modal>
      )}
      {never && c.fresh && open && (
        <Modal title="Why this can never hold" wide stacked onClose={() => setOpen(false)}>
          <EscapeFirst onEscape={() => setOpen(false)} />
          <p>No state satisfies this condition together with the domain laws{never.core.length > 1 ? '. These parts contradict each other, and none can be left out:' : '.'}</p>
          <WhyCore core={never.core} />
          {never.core.length > 0 && !never.core.some((x) => x.law) && <p className="muted">The laws are not involved: the condition contradicts itself.</p>}
          {never.core.some((x) => x.law) && <p className="muted">Relax a law or change the condition. Laws state facts of the domain, never goals.</p>}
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
  const opKey = JSON.stringify([o.pre, o.post, o.params, o.interrupt])
  const sat0 = c.done?.status === 'sat' ? c.done : null
  const ex = useExamples(opKey, sat0, (cur, seen) => checkOperation(p, o, () => false, cur.instances, [...seen]))
  const sat = ex.shown?.status === 'sat' ? ex.shown : null
  const never = c.done?.status === 'never' ? c.done : null
  if (!o.pre && !o.post.length) return null
  return (
    <>
      <CheckBar c={c} what="this operation can be carried out" sat="This operation can be carried out" never="This operation can never be carried out" onOpen={() => setOpen(true)} />
      {sat && c.fresh && open && (
        <Modal title={`${op.title || 'Operation'}: before and after`} huge stacked onClose={() => setOpen(false)}>
          <EscapeFirst onEscape={() => setOpen(false)} />
          <div className="op-bar">
            <span className="muted">One way to carry it out, with {sat.instances} instance{sat.instances > 1 ? 's' : ''} of each repeated entity, showing only what its conditions mention. Drag boxes to rearrange.</span>
            <span className="op-bar-end">
              <ExampleNav ex={ex} />
            </span>
          </div>
          <ArgsLine args={sat.args} />
          <div className="op-states">
            <div><h4>Before</h4><div className="feasible-dia">{sat.before.boxes.length ? <DraggableDomain layout={sat.before} /> : <p className="muted">Nothing visible.</p>}</div></div>
            <div className="op-arrow" aria-hidden>→</div>
            <div><h4>After</h4><div className="feasible-dia">{sat.after.boxes.length ? <DraggableDomain layout={sat.after} /> : <p className="muted">Nothing visible.</p>}</div></div>
          </div>
          <div className="op-foot">
            <div className="op-changes">
              <h4>What changes</h4>
              {sat.changes.length ? <ul>{sat.changes.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="muted">No visible change.</p>}
            </div>
            <div className="op-legend muted">
              <span className="op-key del">Removed</span> <span className="op-key add">Added</span> <span className="op-key chg">Changed value</span>
              <div>Variables the postcondition does not set stay as they were.</div>
            </div>
          </div>
        </Modal>
      )}
      {never && c.fresh && open && (
        <Modal title="Why this operation can never be carried out" wide stacked onClose={() => setOpen(false)}>
          <EscapeFirst onEscape={() => setOpen(false)} />
          <p>No state allows it{never.core.length > 1 ? '. These parts contradict each other, and none can be left out:' : '.'}</p>
          <WhyCore core={never.core} />
          <p className="muted">The precondition says when the operation is possible, the postcondition what it does; both must fit the domain laws.</p>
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

/** An example state's diagram whose boxes can be dragged around to read it better (not saved). */
function DraggableDomain({ layout }: { layout: DomainLayout }) {
  const [off, setOff] = useState<Record<string, { dx: number; dy: number }>>({})
  const drag = useRef<{ id: string; sx: number; sy: number; ox: number; oy: number } | null>(null)
  useEffect(() => setOff({}), [layout])
  useEffect(() => {
    const move = (ev: MouseEvent) => { const d = drag.current; if (d) setOff((o) => ({ ...o, [d.id]: { dx: d.ox + ev.clientX - d.sx, dy: d.oy + ev.clientY - d.sy } })) }
    const up = () => { drag.current = null }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
  }, [])
  const onDown = (ev: React.MouseEvent, id: string) => {
    if (!layout.boxes.some((b) => b.id === id)) return
    ev.preventDefault()
    drag.current = { id, sx: ev.clientX, sy: ev.clientY, ox: off[id]?.dx ?? 0, oy: off[id]?.dy ?? 0 }
  }
  return <DomainSvg layout={offsetLayout(layout, off)} h={{ onDown }} />
}


