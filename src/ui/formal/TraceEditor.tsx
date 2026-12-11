import { Fragment, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Select } from '../common/Select'
import { ucaItem } from '../../model/stpa/hazards'
import { updateItem } from '../../model/project/edit'
import { operationOf } from '../../model/operation/operations'
import { contextStep } from '../../model/solver/contextStep'
import { analyzeTrace, describe, type FindingOf } from '../../model/simulation/analysis'
import { replay, type Replay } from '../../model/simulation/replay'
import { firstName, instanceLaneSuggestions, textConditions } from '../../model/simulation/lanes'
import { instanceSorts, instanceUses } from '../../model/simulation/env'
import { isA } from '../../model/domain/relations'
import { diagnose, witness } from '../../model/simulation/diagnosis'
import { draftTrace } from '../../model/simulation/traceDraft'
import { ownerEnds } from '../../model/lang/typing'
import { itemsOfKind } from '../../model/project/tree'
import { addEvent, addStep, appendStep, delEvent, delLane, delStep, setEvent, setEventArg, setStep, setValue, withLanes, withSort } from '../../model/trace/steps'
import { valuesOf } from '../../model/types/typeSpec'
import { parseSet, setText } from '../../model/types/sets'
import { idOf, Lane } from '../../model/trace/lane'
import { renderText } from '../../model/project/labels'
import { shortName } from '../../model/domain/names'
import { makeItem } from '../../model/project/create'
import { type Variable, VARIABLE_LAYERS } from '../../model/domain/variable'
import { CAUSE_LABELS, type Scenario } from '../../model/stpa/scenario'
import { paramSummary } from '../../model/stpa/actionParams'
import type { Project } from '../../model/project/item'
import { type Trace, UNKNOWN, TRACE_EVENT_LABELS, TRACE_EVENTS, type TraceEventKind } from '../../model/trace/types'
import type { Id, ItemOf, Patch } from '../../model/base/ids'
import { Ref } from '../common/Ref'
import type { Verdict } from '../common/WhenView'
import { generateUcaText } from '../../model/uca/ucaText'
import { RichText } from '../common/Fields'
import { WhenView } from '../common/WhenView'
import { commit, useLabels, useProject } from '../common/projectHooks'
import { askConfirm } from '../common/dialogs'
import { Picker } from '../common/Picker'
import { Icon, LayerTag } from '../../render/Icon'
import { ScenarioPlayer } from './ScenarioPlayer'
import { InstTag, type LaneRow, lanesOf, Owner } from './traceParts'
import { extendToGoal } from '../../model/simulation/reach'
import { unansweredCommands } from '../../model/simulation/traceChecks'

/** The editor of a UCA's context, supplied by the view (it lives in a layer above). */
export type ContextEditor = ComponentType<{ it: ItemOf<'uca'>; set: (patch: Patch, key?: string) => void; verdict?: Verdict }>

const save = (s: Scenario, trace: Trace, key?: string) => commit((q) => updateItem(q, s.id, { trace }), key && `${s.id}:trace:${key}`)

/** Checks of a trace against its scenario: does it witness the UCA, and does it point at the chosen causal factor? */
function TraceChecks({ s, showWhen = true }: { s: Scenario; showWhen?: boolean }) {
  const p = useProject()
  const w = witness(p, s)
  const d = diagnose(p, s)
  const uca = ucaItem(p, s)
  if (!s.trace.steps.length) return null
  return (
    <div className="trace-checks">
      {w && <span title="Witness: the step where the UCA's context holds as the action is sent or withheld, so the trace shows the unsafe control action actually happening" className={w.ok ? 'ok' : w.ok === false ? 'bad' : 'unk'}>{w.ok ? '✓' : w.ok === false ? '✗' : '?'} Witness: {w.why}</span>}
      {showWhen && w && uca?.when && <WhenView e={uca.when} verdict={(x) => replay(p, s.trace).step(w.step).holds(x)} />}
      {d && <span className={!s.cause || d.cause === s.cause ? 'ok' : 'bad'}>{!s.cause || d.cause === s.cause ? '✓' : '✗'} Trace points at <b>{CAUSE_LABELS[d.cause]}</b> ({d.why}){s.cause && d.cause !== s.cause && <> but the causal factor is {CAUSE_LABELS[s.cause]}</>}</span>}
    </div>
  )
}

/** The parameters an event can carry values for: those of its operation (instances or values) and, for a control action, its own. */
const eventParams = (p: Project, on: Id): { name: string; title: string; fresh?: Id }[] => {
  const op = (operationOf(p, on)?.params ?? []).map((q) => ({ name: q.name, title: q.data ? `${q.name}: value` : `${q.name}: ${q.new ? 'new ' : ''}instance of ${p.items[q.entity]?.title ?? '?'}`, ...(q.new ? { fresh: q.entity } : {}) }))
  const ca = p.items[on]
  const own = ca?.kind === 'ca' ? ca.params.filter((x) => x.name && !op.some((q) => q.name === x.name)).map((x) => ({ name: x.name, title: paramSummary(p, x) })) : []
  return [...op, ...own]
}

/** A name for a new instance of `entity` that the trace does not use yet (order1, order2, …). */
function freshName(p: Project, t: Trace, entity: Id): string {
  const used = new Set(instanceUses(p, t).keys()), base = firstName(p, entity).replace(/1$/, '')
  let k = 1
  while (used.has(base + k)) k++
  return base + k
}

/** A toolbar button with a small panel of controls under it; closes on an outside click (not on the pickers it opens). */
function TbMenu({ label, title, children }: { label: ReactNode; title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { const t = e.target as Element; if (!box.current?.contains(t) && !t.closest('.select-pop, .picker-pop')) setOpen(false) }
    window.addEventListener('mousedown', h)
    return () => window.removeEventListener('mousedown', h)
  }, [open])
  return <span className="tb-menu" ref={box}><button type="button" className={open ? 'on' : ''} title={title} onClick={() => setOpen(!open)}>{label} <span className="muted">▾</span></button>{open && <div className="tb-pop">{children}</div>}</span>
}

const pickLane = (e: React.ChangeEvent<HTMLSelectElement>, add: (lane: Lane) => void) => { const x = e.target.value; if (x && x !== '*') add(Lane.parse(x)) }

/** Adds rows, instances, steps and drafted or searched steps to a trace. */
function TraceToolbar({ s, side }: { s: Scenario; side?: { open: boolean; toggle: () => void } }) {
  const p = useProject()
  const labels = useLabels()
  const t = s.trace
  const [found, setFound] = useState('')
  const uca = ucaItem(p, s)
  const instPick = uca ? instanceLaneSuggestions(p, uca, t) : []
  const manyOf = (v: ItemOf<'variable'>) => ownerEnds(p, v).some((e) => e.many)
  const manyVars = itemsOfKind(p, 'variable').filter(manyOf)
  // each instance name has the most specific entity among its uses; the trace may say it is something more specific
  const sorts = [...instanceSorts(p, t)]
  const narrow = sorts.flatMap(([n, en]) => [
    ...(en ? itemsOfKind(p, 'entity').filter((x) => x.id !== en && isA(p, x.id, en)).map((x) => ({ key: `${n}\u0000${x.id}`, text: `${n} is a ${x.title}` })) : []),
    ...(t.sorts?.[n] ? [{ key: `${n}\u0000`, text: `${n}: only what its rows say` }] : []),
  ])
  const instText = sorts.map(([n, en]) => `${n} (${en ? p.items[en]?.title ?? '?' : 'conflicting kinds'})`).join(', ')
  const goals = itemsOfKind(p, 'hazard').filter((h) => h.when)
  const lanePick = itemsOfKind(p, 'variable').filter((v) => !manyOf(v) && !t.lanes.includes(Lane.variable(v.id)))
  const wordPick = textConditions(p).filter((k) => !t.lanes.includes(k))
  const addLane = (lane: Lane) => save(s, withLanes(t, lane))
  const addCustom = (id: Id | null) => {
    const v = id ? p.items[id] : null
    if (v?.kind !== 'variable') return
    const n = prompt(`Instance name${itemsOfKind(p, 'relationship').some((r) => r.id === v.parent) ? 's (separate the ends with |)' : ''}`)?.trim()
    if (n) addLane(Lane.variable(v.id, n.split('|')))
  }
  const setSort = (key: string) => { const [n, en] = key.split('\u0000'); save(s, withSort(t, n, (en || null) as Id<'entity'> | null)) }
  const draft = async () => { if (!t.steps.length || (await askConfirm('The current trace is replaced by a drafted one.', { title: 'Draft a new trace?', confirm: 'Replace' }))) save(s, draftTrace(p, s)) }
  const solveContext = async () => {
    setFound('Searching…')
    const r = await contextStep(p, s, t)
    if (r.status !== 'found') { setFound(r.reason); return }
    setFound('Added a step in which the context holds.')
    save(s, appendStep(t, r.step))
  }
  const findPath = (id: Id) => {
    const h = p.items[id]
    if (h?.kind !== 'hazard' || !h.when) return
    const { trace, note } = extendToGoal(p, t, h.when)
    setFound(note)
    if (trace !== t) save(s, trace)
  }
  return (
    <div className="toolbar">
      {side && <button className={side.open ? 'on' : ''} title="Show or hide the UCA and its context" onClick={side.toggle}>UCA &amp; context</button>}
      <button onClick={() => save(s, addStep(t))}><Icon name="plus" size={12} /> step</button>
      <TbMenu label="Add row" title="Add a variable, an instance of a variable or a condition in words as a row">
        <Picker prompt="Add a row for which variable?" options={lanePick} onPick={(id) => id && addLane(Lane.variable(id))}><span className="muted">+ variable lane…</span></Picker>
        {(instPick.length > 0 || manyVars.length > 0) && <Select value="" title="Add a row for one instance of a variable that exists several times" onChange={(e) => pickLane(e, addLane)}>
          <option value="">+ instance lane…</option>
          {instPick.map(({ lane, v, tag }) => <option key={lane.key} value={lane.key}>{shortName(p, v)} · {tag}</option>)}
        </Select>}
        {manyVars.length > 0 && <Picker prompt="Add a row for an instance of which variable?" options={manyVars} onPick={addCustom}><span className="muted">+ other instance…</span></Picker>}
        {narrow.length > 0 && <Select value="" title={`Instances of this trace: ${instText}. Each is the most specific kind its rows use; say here when one is more specific.`} onChange={(e) => e.target.value && setSort(e.target.value)}><option value="">kind of an instance…</option>{narrow.map((o) => <option key={o.key} value={o.key}>{o.text}</option>)}</Select>}
        {wordPick.length > 0 && <Select value="" onChange={(e) => pickLane(e, addLane)}><option value="">+ condition in words…</option>{wordPick.map((k) => <option key={k.key} value={k.key}>{renderText(labels, (k as Extract<Lane, { kind: 'text' }>).text)}</option>)}</Select>}
      </TbMenu>
      <TbMenu label="Generate steps" title="Let the tool propose steps">
        {(uca?.when || uca?.argsWhen) && <button onClick={solveContext} title="Find world values (and parameter values) for which the UCA context holds and add them as a step">Find a context state</button>}
        <button onClick={draft} title="Generate steps from the UCA context (or the control action) and the causal factor">Draft trace</button>
        {goals.length > 0 && itemsOfKind(p, 'operation').some((o) => o.post.length) && <Select value="" title="Search for operations that lead from the last step to the hazard, and add them as steps" onChange={(e) => e.target.value && findPath(e.target.value)}>
          <option value="">Find a way to a hazard…</option>
          {goals.map((h) => <option key={h.id} value={h.id}>{labels[h.id]} {h.title}</option>)}
        </Select>}
      </TbMenu>
      {found && <span className="hint found">{found}</span>}
      <span className="hint info" title="A trace is a sequence of steps; a value stays until a later step changes it. Red marks a signal or belief that differs from the world; the outlined step is where the unsafe control action happens (the witness).">ⓘ</span>
    </div>
  )
}

/** A trace's checks in one place for the grid: what a cell, a lane or a step needs to show about the findings. */
function useCellNotes(s: Scenario) {
  const p = useProject()
  const labels = useLabels()
  const t = s.trace
  const problems = analyzeTrace(p, t)
  const at = (step: number) => problems.filter((x) => 'step' in x && x.step === step)
  return {
    conflict: (step: number, lane: Lane) => at(step).find((x) => x.type === 'rule-conflict' && x.lane === lane) as FindingOf<'rule-conflict'> | undefined,
    symbol: (step: number, lane: Lane) => at(step).find((x) => (x.type === 'symbol' && x.id === idOf(lane)) || (x.type === 'property' && x.lane === lane)) as FindingOf<'symbol' | 'property'> | undefined,
    actuation: (step: number) => at(step).flatMap((x) => (x.type === 'actuation' ? [{ f: x, text: describe(p, x, labels).text }] : [])),
  }
}

/** The instance names a lane is about that do not exist at a step (not created yet, or deleted). */
const missing = (step: ReturnType<Replay['step']>, lane: Lane) => (lane.kind === 'var' ? lane.at.filter((n) => n && step.state.get(Lane.exists(n)) === 'false') : [])
/** When an instance of a created entity comes into existence and when it is deleted, as step labels. */
function lifeOf(rp: Replay, t: Trace, name: string): string {
  const ex = [rp.start(), ...rp.steps().map((x) => x.state)].map((st) => st.get(Lane.exists(name)) !== 'false')
  const label = (i: number) => t.steps[i]?.t || `step ${i + 1}`
  const born = ex.findIndex((x, i) => i > 0 && x && !ex[i - 1]), gone = ex.findIndex((x, i) => i > 0 && !x && ex[i - 1])
  return [born > 0 && `new at ${label(born - 1)}`, gone > 0 && `deleted at ${label(gone - 1)}`].filter(Boolean).join(', ')
}

/** One lane's cells over the steps. */
function LaneCells({ s, rp, row, notes, actionAt }: { s: Scenario; rp: Replay; row: LaneRow; notes: ReturnType<typeof useCellNotes>; actionAt: number }) {
  const p = useProject()
  const labels = useLabels()
  const t = s.trace
  const { lane, key, v } = row
  return <>
    {t.steps.map((_, i) => {
      const step = rp.step(i)
      const { value, set } = step.valueAt(lane)
      const gone = missing(step, lane)
      if (gone.length && !set) return <td key={i} className="absent" title={`${gone.join(' and ')} does not exist at this step: no values, no relationships`} />
      const m = step.mismatches().find((x) => x.lane === lane)
      const c = notes.conflict(i, lane), sv = notes.symbol(i, lane)
      const symText = sv && describe(p, sv, labels).text
      const computed = step.state.get(lane)
      const derived = !set && computed !== undefined && computed !== value
      const title = gone.length ? `${gone.join(' and ')} does not exist here: this value is not possible` : symText ?? (c ? `Contradicts its parts, which give ${c.expected}` : m ? `Differs from the world (${labels[m.world]} = ${m.actual})` : derived ? 'Computed from other variables: not carried from an earlier step' : undefined)
      const shown = (k: number) => rp.step(k).state.get(lane) ?? rp.step(k).valueAt(lane).value
      const changed = i > 0 && shown(i) !== shown(i - 1)
      const cls = [set ? 'set' : 'carried', derived && 'computed', i > 0 && (changed ? 'chg' : 'flat'), m && 'mm', (c || sv || gone.length) && 'conflict', i === actionAt && 'act'].filter(Boolean).join(' ')
      return (
        <td key={i} className={cls} title={title}>
          <ValueInput v={v} value={set ? value ?? '' : ''} carried={set ? undefined : derived ? computed : value} derived={derived} onChange={(x) => save(s, setValue(t, i, lane, x), `${i}:${key}`)} />
        </td>
      )
    })}
  </>
}

/** The events of one step: editable, with what the actuator assumption still needs. */
function EventsCell({ s, i, notes, actionAt }: { s: Scenario; i: number; notes: ReturnType<typeof useCellNotes>; actionAt: number }) {
  const p = useProject()
  const labels = useLabels()
  const t = s.trace
  const events = [...itemsOfKind(p, 'ca'), ...itemsOfKind(p, 'feedback'), ...itemsOfKind(p, 'information'), ...itemsOfKind(p, 'operation')]
  const next = Math.min(i + 1, t.steps.length - 1)
  return (
    <td className={i === actionAt ? 'act' : ''}>
      {t.steps[i].events.map((e, k) => (
        <div key={k} className="ev">
          <Ref id={e.on} />
          {eventParams(p, e.on).map((q) => <Fragment key={q.name}>
            <input className="ev-arg" size={6} placeholder={q.fresh ? `new ${q.name}` : q.name} title={q.title} value={e.args?.[q.name] ?? ''} onChange={(x) => save(s, setEventArg(t, i, k, q.name, x.target.value), `${i}:${k}:${q.name}`)} />
            {q.fresh && !e.args?.[q.name] && <button className="link" title="Give the new instance a name no step uses yet" onClick={() => save(s, setEventArg(t, i, k, q.name, freshName(p, t, q.fresh!)))}>+ new {p.items[q.fresh]?.title.trim().toLowerCase() || 'instance'}</button>}
          </Fragment>)}
          <Select value={e.what} onChange={(x) => save(s, setEvent(t, i, k, { what: x.target.value as TraceEventKind }))}>
            {TRACE_EVENTS.filter((w) => w !== 'stopped' || p.items[e.on]?.kind === 'ca').map((w) => <option key={w} value={w}>{TRACE_EVENT_LABELS[w]}</option>)}
          </Select>
          <button className="x" title="Remove" onClick={() => save(s, delEvent(t, i, k))}><Icon name="x" size={12} /></button>
        </div>
      ))}
      {unansweredCommands(p, t, i).map(({ ca, op }) => <Fragment key={ca.id}>
        <button className="link" title="A command alone changes nothing: add the operation the actuator should cause" onClick={() => save(s, addEvent(t, next, { on: op, what: 'occurs' }))}>+ effect of {labels[ca.id]}</button>
        <button className="link" title="Record that the actuator does not respond to the command" onClick={() => save(s, addEvent(t, next, { on: op, what: 'absent' }))}>actuator does not respond</button>
      </Fragment>)}
      {notes.actuation(i).map(({ f, text }, k) => <div key={k} className="muted" title={text}>⚠ {f.kind === 'uncommanded' ? 'effect without command' : f.kind === 'late' ? 'effect too late' : 'command not answered'}</div>)}
      <Picker prompt="Which event happens in this step?" options={events} onPick={(id) => id && save(s, addEvent(t, i, { on: id, what: 'occurs' }))}><span className="muted">+ event</span></Picker>
    </td>
  )
}

/** Lanes (variables) × steps grid; empty cells carry the previous value forward. */
function TraceGrid({ s, notes: showNotes, setNotes, sel, setSel }: { s: Scenario; notes: boolean; setNotes: (b: boolean) => void; sel: number; setSel: (i: number) => void }) {
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const [showConst, setShowConst] = useState(false)
  const fold = (k: string) => setFolded((f) => { const n = new Set(f); if (!n.delete(k)) n.add(k); return n })
  const p = useProject()
  const labels = useLabels()
  const t = s.trace
  const rp = replay(p, t)
  const notes = useCellNotes(s)
  const uca = ucaItem(p, s)
  const actionAt = witness(p, s)?.step ?? -1
  const all = lanesOf(p, t)
  // a row whose value is the same at every step, and never off from the world, adds nothing to read: tucked away unless asked for
  const valueIn = (i: number, lane: Lane) => rp.step(i).state.get(lane) ?? rp.step(i).valueAt(lane).value
  const constant = (lane: Lane) => { const v0 = valueIn(0, lane); return v0 !== undefined && t.steps.every((_, i) => valueIn(i, lane) === v0 && !rp.step(i).mismatches().some((x) => x.lane === lane) && !notes.conflict(i, lane) && !notes.symbol(i, lane)) }
  const constRows = t.steps.length > 1 ? all.filter((l) => constant(l.lane)) : []
  const vars = showConst ? all : all.filter((l) => !constRows.includes(l))
  // Conditions in words are boolean lanes keyed by their text.
  const words: LaneRow[] = t.lanes.flatMap((k) => (k.kind === 'text' ? [{ lane: k as Lane, key: k.key, v: { ...makeItem('variable', { title: renderText(labels, k.text), type: 'boolean' }), id: k.key } as Variable, names: [] as string[] }] : []))
  const laneRow = (row: LaneRow, head: ReactNode) => (
    <tr key={row.key}>
      <th>{head} <button className="x" title="Remove lane" onClick={() => save(s, delLane(t, row.lane))}><Icon name="x" size={12} /></button></th>
      <LaneCells s={s} rp={rp} row={row} notes={notes} actionAt={actionAt} />
    </tr>
  )
  const section = (title: ReactNode) => <tr className="layer-row"><th colSpan={t.steps.length + 1}>{title}</th></tr>
  return (
    <div className="trace-wrap">
      <table className="grid trace-grid">
        <thead>
          <tr>
            <th />
            {t.steps.map((st, i) => (
              <th key={i} className={(i === actionAt ? 'act' : '') + (uca && i === sel ? ' sel' : '')} onClick={() => setSel(i)} title={uca ? 'Click to check the UCA context at this step' : undefined}>
                <input className="step-t" value={st.t} onChange={(e) => save(s, setStep(t, i, () => ({ t: e.target.value })), `${i}:t`)} />
                <button className="x" title="Remove step" onClick={() => save(s, delStep(t, i))}><Icon name="x" size={12} /></button>
                {i === actionAt && <div className="ctx-badge act-badge" title="Witness: the unsafe control action happens at this step">unsafe action</div>}
                {uca && (() => { const h = rp.step(i).holds(uca.when) ?? true; return h ? <div className="ctx-badge" title={`The context of ${labels[uca.id]} holds in this step`}>context holds</div> : null })()}
                {!showNotes && st.note && <div className="ctx-badge note-dot" title={renderText(labels, st.note)}>note</div>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {!showNotes ? <tr className="layer-row"><th colSpan={t.steps.length + 1}><button type="button" className="fold" title="Show what happens in each step" onClick={() => setNotes(true)}>▸ What happens <span className="muted">{t.steps.filter((x) => x.note).length}</span></button></th></tr> : <tr>
            <th><button type="button" className="fold" title="Hide the notes" onClick={() => setNotes(false)}>▾ What happens</button></th>
            {t.steps.map((st, i) => (
              <td key={i} className="note"><RichText value={st.note} onChange={(v) => save(s, setStep(t, i, () => ({ note: v })), `${i}:note`)} rows={2} compact /></td>
            ))}
          </tr>}
          {section(<span title="Events happen at the step; the rows below show the state after them">Events at this step</span>)}
          <tr>
            <th className="muted">Events</th>
            {t.steps.map((_, i) => <EventsCell key={i} s={s} i={i} notes={notes} actionAt={actionAt} />)}
          </tr>
          {section(<span className="muted" title="Values after the events of the step took effect; a faint value just continues">State after the events</span>)}
          {VARIABLE_LAYERS.map((layer) => {
            const rows = vars.filter((l) => l.v.layer === layer)
            return rows.length > 0 && (
              <Fragment key={layer}>
                {section(<button type="button" className="fold" onClick={() => fold(layer)}>{folded.has(layer) ? '▸' : '▾'} <LayerTag layer={layer} /> <span className="muted">{rows.length}</span></button>)}
                {!folded.has(layer) && rows.map((l) => { const life = l.names.map((n) => lifeOf(rp, t, n)).filter(Boolean).join('; '); return laneRow(l, <><Ref id={l.v.id} /> <InstTag l={l} /> <Owner v={l.v} />{life && <span className="muted lifetime-tag" title="Where this instance is created and deleted in this trace">{life}</span>}</>) })}
              </Fragment>
            )
          })}
          {constRows.length > 0 && <tr className="const-row"><th colSpan={t.steps.length + 1}>{showConst ? 'All rows shown. ' : `${constRows.length} row${constRows.length > 1 ? 's' : ''} never change${constRows.length > 1 ? '' : 's'} and ${constRows.length > 1 ? 'are' : 'is'} hidden: ${[...new Set(constRows.map((l) => (l.v.title || '').trim()).filter(Boolean))].slice(0, 4).join(', ')}${new Set(constRows.map((l) => (l.v.title || '').trim())).size > 4 ? '…' : ''}. `}<button type="button" onClick={() => setShowConst(!showConst)}>{showConst ? 'Hide the unchanging rows' : 'Show them'}</button></th></tr>}
          {words.length > 0 && section('In words')}
          {words.map((w) => laneRow(w, <span className="lane-words">{w.v.title}</span>))}
        </tbody>
      </table>
    </div>
  )
}

/** The UCA a trace is about and its context (editable), with each part marked as holding or not at the selected step. */
function UcaSide({ s, sel, Context }: { s: Scenario; sel: number; Context: ContextEditor }) {
  const p = useProject()
  const labels = useLabels()
  const uca = ucaItem(p, s)
  if (!uca) return null
  const step = s.trace.steps[sel] ? replay(p, s.trace).step(sel) : null
  const set = (patch: Patch, key?: string) => commit((q) => updateItem(q, uca.id, patch), key && `${uca.id}:${key}`)
  return (
    <aside className="uca-side">
      <div className="uca-sent"><Ref id={uca.id} /> {generateUcaText(p, labels, uca)}</div>
      <div className="muted uca-at">{step ? <>Context at <b>{s.trace.steps[sel].t || `step ${sel + 1}`}</b> <span title="Click a step header in the grid">(click a step to change)</span></> : 'Context'}</div>
      <Context it={uca} set={set} verdict={step ? (x) => step.holds(x) : undefined} />
    </aside>
  )
}

export function TraceEditor({ s, context }: { s: Scenario; context?: ContextEditor }) {
  const p = useProject()
  const [notes, setNotes] = useState(true)
  const [side, setSide] = useState(true)
  const [picked, setPicked] = useState<number | null>(null)
  const has = !!context && !!ucaItem(p, s)
  const sel = Math.min(picked ?? witness(p, s)?.step ?? 0, Math.max(0, s.trace.steps.length - 1))
  return (
    <div className={'trace' + (has && side ? ' with-side' : '')}>
      {has && side && <UcaSide s={s} sel={sel} Context={context!} />}
      <div className="trace-main">
        <TraceToolbar s={s} side={has ? { open: side, toggle: () => setSide(!side) } : undefined} />
        <TraceChecks s={s} showWhen={false} />
        {s.trace.steps.length === 0 ? <p className="empty">No trace yet. “Draft trace” builds one from the {s.scenarioType === 'uca' ? 'UCA context and causal factor' : 'control action'}.</p> : <TraceGrid s={s} notes={notes} setNotes={setNotes} sel={sel} setSel={setPicked} />}
      </div>
    </div>
  )
}

function ValueInput({ v, value, carried, derived, onChange }: { v: Variable; value: string; carried?: string; derived?: boolean; onChange: (v: string) => void }) {
  const mark = derived ? 'ƒ ' : ''
  const vals = valuesOf(v)
  if (vals) return (
    <Select value={value} display={value === '' ? (carried !== undefined ? `${mark}${carried}` : '—') : undefined} onChange={(e) => onChange(e.target.value)}>
      <option value="">{derived ? `computed (${carried})` : carried !== undefined ? `use previous (${carried})` : 'use previous'}</option>
      {vals.map((x) => <option key={x}>{x}</option>)}
      <option value={UNKNOWN}>? (unknown from here)</option>
    </Select>
  )
  if (v.type === 'set') {
    const shown = value !== '' ? value : carried
    const has = new Set(parseSet(shown ?? '') ?? [])
    const flip = (x: string) => { const m = new Set(has); if (m.has(x)) m.delete(x); else m.add(x); onChange(setText(m, v.states)) }
    return (
      <span className={'set-input' + (value === '' ? ' carried' : '')} title={value === '' && carried !== undefined ? `${mark} ${carried} (${derived ? 'computed from other variables' : 'from an earlier step'})` : 'Click a state to add or remove it'}>
        {v.states.map((x) => <button type="button" key={x} className={'chip' + (has.has(x) ? ' on' : '')} onClick={() => flip(x)}>{x}</button>)}
        <button type="button" className={'chip' + (value === UNKNOWN ? ' on' : '')} title="Unknown from this step on" onClick={() => onChange(value === UNKNOWN ? '' : UNKNOWN)}>?</button>
        {value !== '' && <button type="button" className="icon-btn" aria-label="Use previous" title="Use the previous value" onClick={() => onChange('')}>×</button>}
      </span>
    )
  }
  if (v.type === 'symbolic' || v.type === 'period') return <input type="text" value={value} placeholder={carried !== undefined ? `${mark}${carried}` : v.type === 'period' ? 'start..end' : 'symbol'} title="? = unknown from this step on" onChange={(e) => onChange(e.target.value)} />
  return <input type="text" inputMode="decimal" size={6} value={value} placeholder={carried !== undefined ? `${mark}${carried}` : '—'} title={`a number${v.min != null || v.max != null ? ` (${v.min ?? ''}..${v.max ?? ''})` : ''}; ? = unknown from this step on`} onChange={(e) => onChange(e.target.value.trim())} />
}

let lastTab: 'play' | 'edit' = 'play'
/** Trace editor and animation for the selected scenario (remembers the last tab). */
export function ScenarioTrace({ s, context }: { s: Scenario; context?: ContextEditor }) {
  const [tab, setTabState] = useState<'play' | 'edit'>(s.trace.steps.length ? lastTab : 'edit')
  const setTab = (t: 'play' | 'edit') => { lastTab = t; setTabState(t) }
  return (
    <div className="trace-panel">
      <div className="tabs">
        <button className={tab === 'play' ? 'on' : ''} onClick={() => setTab('play')} disabled={!s.trace.steps.length}>Animation</button>
        <button className={tab === 'edit' ? 'on' : ''} onClick={() => setTab('edit')}>Steps <i>{s.trace.steps.length}</i></button>
      </div>
      {tab === 'play' && s.trace.steps.length ? <><TraceChecks s={s} /><ScenarioPlayer s={s} /></> : <TraceEditor s={s} context={context} />}
    </div>
  )
}

