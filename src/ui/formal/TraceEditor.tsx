import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Select } from '../common/Select'
import { ucaItem } from '../../model/stpa/hazards'
import { updateItem } from '../../model/project/edit'
import { isRef, parseRich } from '../../model/base/richtext'
import { applyOverrides } from '../../model/diagram/overrides'
import { type Drawn, pointAt, type Pt } from '../../model/diagram/geometry'
import { layoutStructure } from '../../model/diagram/structureLayout'
import { operationOf } from '../../model/operation/operations'
import { pathTrace, reach } from '../../model/simulation/reach'
import { contextStep } from '../../model/solver/contextStep'
import { analyzeTrace } from '../../model/simulation/analysis'
import { replay, traceState } from '../../model/simulation/replay'
import { syncInstances, textConditions } from '../../model/simulation/lanes'
import { whenHolds } from '../../model/simulation/env'
import { contextHolds, diagnose, mismatches, witness } from '../../model/simulation/diagnosis'
import { draftTrace } from '../../model/simulation/traceDraft'
import { beliefsAbout, controlledBy, feedbackInto, signalsOf } from '../../model/stpa/processModel'
import { isMany, variablesIn, worldVariables } from '../../model/domain/relations'
import { itemsOfKind } from '../../model/project/tree'
import { generateUcaText } from '../../model/uca/ucaText'
import { addStep, delLane, delStep, setStep, setValue, withInstances, withLanes } from '../../model/trace/steps'
import { stepOf, valuesOf } from '../../model/types/typeSpec'
import { Lane, type LaneKey, type State } from '../../model/trace/lane'
import { laneOfVar, requiredAtoms } from '../../model/lang/literals'
import { renderText } from '../../model/project/labels'
import { shortName } from '../../model/domain/names'
import { makeItem } from '../../model/project/create'
import { aboutOf, type Variable, VARIABLE_LAYERS } from '../../model/domain/variable'
import { CAUSE_LABELS, type Scenario } from '../../model/stpa/scenario'
import { paramSummary } from '../../model/stpa/actionParams'
import type { Project } from '../../model/project/item'
import { type Trace, TRACE_EVENT_LABELS, TRACE_EVENTS, type TraceEventKind } from '../../model/trace/types'
import type { Id } from '../../model/base/ids'
import { Ref } from '../common/Ref'
import { RichText } from '../common/Fields'
import { WhenView } from '../common/WhenView'
import { commit, useLabels, useProject } from '../common/projectHooks'
import { askConfirm } from '../common/dialogs'
import { Picker } from '../common/Picker'
import { Icon, LayerIcon, LayerTag } from '../../render/Icon'
import { StructureSvg } from '../../render/StructureSvg'



/** A trace lane: a variable (all instances alike), a variable's single instance(s) ("<variable>@t1"), or a condition in words. */
interface LaneRow { lane: Lane; key: LaneKey; v: Variable; names: string[] }
const lanesOf = (p: Project, t: Trace): LaneRow[] => t.lanes.flatMap((lane) => { const v = lane.kind === 'var' ? p.items[lane.id] : undefined; return lane.kind === 'var' && v?.kind === 'variable' ? [{ lane, key: lane.key, v, names: lane.named }] : [] })
const InstTag = ({ l }: { l: LaneRow }) => (l.names.length ? <span className="inst-name" title="Lane of one instance">{l.names.join(', ')}</span> : null)

const save = (s: Scenario, trace: Trace, key?: string) => commit((q) => updateItem(q, s.id, { trace: syncInstances(q, trace) }), key && `${s.id}:trace:${key}`)

function RichView({ text }: { text: string }) {
  return <>{parseRich(text).map((segs, k) => (
    <Fragment key={k}>{k > 0 && <br />}{segs.map((s, i) => isRef(s) ? <Ref key={i} id={s.id} /> : <span key={i} style={{ fontWeight: s.bold ? 700 : undefined, fontStyle: s.italic ? 'italic' : undefined }}>{s.text}</span>)}</Fragment>
  ))}</>
}

/** Checks of a trace against its scenario: does it witness the UCA, and does it point at the chosen causal factor? */
function TraceChecks({ s }: { s: Scenario }) {
  const p = useProject()
  const w = witness(p, s)
  const d = diagnose(p, s)
  const uca = ucaItem(p, s)
  if (!s.trace.steps.length) return null
  return (
    <div className="trace-checks">
      {w && <span title="Witness: the step where the UCA's context holds as the action is sent or withheld, so the trace shows the unsafe control action actually happening" className={w.ok ? 'ok' : w.ok === false ? 'bad' : 'unk'}>{w.ok ? '✓' : w.ok === false ? '✗' : '?'} Witness: {w.why}</span>}
      {w && uca?.when && <WhenView e={uca.when} verdict={(x) => whenHolds(p, x, replay(p, s.trace).env(w.step))} />}
      {d && <span className={!s.cause || d.cause === s.cause ? 'ok' : 'bad'}>{!s.cause || d.cause === s.cause ? '✓' : '✗'} Trace points at <b>{CAUSE_LABELS[d.cause]}</b> ({d.why}){s.cause && d.cause !== s.cause && <> but the causal factor is {CAUSE_LABELS[s.cause]}</>}</span>}
    </div>
  )
}

/** Lanes (variables) × steps grid; empty cells carry the previous value forward. */
/** The parameters an event can carry values for: those of its operation (instances or values) and, for a control action, its own. */
const eventParams = (p: Project, on: Id): { name: string; title: string }[] => {
  const op = (operationOf(p, on)?.params ?? []).map((q) => ({ name: q.name, title: q.data ? `${q.name}: value` : `${q.name}: instance of ${p.items[q.entity]?.title ?? '?'}` }))
  const ca = p.items[on]
  const own = ca?.kind === 'ca' ? ca.params.filter((x) => x.name && !op.some((q) => q.name === x.name)).map((x) => ({ name: x.name, title: paramSummary(p, x) })) : []
  return [...op, ...own]
}

export function TraceEditor({ s }: { s: Scenario }) {
  const p = useProject()
  const labels = useLabels()
  const t = s.trace
  const [found, setFound] = useState('')
  const vars = lanesOf(p, t)
  const uca = ucaItem(p, s)
  // lanes for the instances the UCA's conditions name, with the signals and beliefs about them
  const ctrl = uca ? p.items[uca.ca] : null
  const instPick = uca && ctrl?.kind === 'ca' ? requiredAtoms(uca.when, {}, p).flatMap((a) => {
    const l = a.lit
    if (l?.kind !== 'value' && l?.kind !== 'var') return []
    const v = p.items[l.id]
    const k = laneOfVar(l)
    if (v?.kind !== 'variable' || !k.at.length) return []
    const tag = k.named.join(', ')
    const related = [v, ...feedbackInto(p, ctrl.from).flatMap((f) => signalsOf(p, f.id)).filter((x) => aboutOf(x) === v.id), ...beliefsAbout(p, ctrl.from, v.id)]
    return related.filter((x) => !t.lanes.includes(k.like(x.id))).map((x) => ({ k: k.like(x.id).key, label: `${shortName(p, x)} · ${tag}` }))
  }) : []
  const manyVars = worldVariables(p).filter((v) => isMany(p, v))
  const addCustom = (id: Id | null) => { const v = id ? p.items[id] : null; if (v?.kind !== 'variable') return; const n = prompt(`Instance name${itemsOfKind(p, 'relationship').some((r) => r.id === v.parent) ? 's (separate the ends with |)' : ''}`)?.trim(); if (n) save(s, withLanes(t, Lane.variable(id!, n.split('|')))) }
  const manyEnts = itemsOfKind(p, 'entity').filter((e) => e.many)
  const declare = (id: Id | null) => {
    const en = id ? p.items[id] : null
    if (en?.kind !== 'entity') return
    const n = prompt(`Instances of ${en.title} in this trace (comma separated)`, (t.instances?.[en.id] ?? []).join(', '))
    if (n === null) return
    const names = n.split(',').map((x) => x.trim()).filter(Boolean)
    save(s, withInstances(t, en.id, names))
  }
  const actionAt = witness(p, s)?.step ?? -1
  const draft = async () => { if (!t.steps.length || (await askConfirm('The current trace is replaced by a drafted one.', { title: 'Draft a new trace?', confirm: 'Replace' }))) save(s, draftTrace(p, s)) }
  const solveContext = async () => {
    setFound('Searching…')
    const r = await contextStep(p, s, t)
    if (r.status !== 'found') { setFound(r.reason); return }
    setFound('Added a step in which the context holds.')
    save(s, { ...withLanes(t, ...r.step.values.keys()), steps: [...t.steps, r.step] })
  }
  const goals = itemsOfKind(p, 'hazard').filter((h) => h.when)
  const findPath = (id: Id) => {
    const h = p.items[id]
    if (h?.kind !== 'hazard' || !h.when) return
    if (!t.steps.length) { setFound('Add a start state first: the search starts from the last step.'); return }
    const start = new Map([...traceState(p, t, t.steps.length - 1)].filter(([, v]) => v !== ''))
    const r = reach(p, start, h.when)
    if (!r.found) { setFound(`No way found within 6 operations (${r.explored} states tried${r.truncated ? ', search cut off' : ''}).`); return }
    const add = pathTrace(p, start, r.path, r.chosen)
    setFound(r.path.length ? `Reached by ${r.path.length} operation${r.path.length > 1 ? 's' : ''}, added as steps.` : 'The hazard condition already holds.')
    save(s, { ...withLanes(t, ...add.lanes), steps: [...t.steps, ...add.steps.slice(1).map((x, k) => ({ ...x, t: 't' + (t.steps.length + k) }))] })
  }
  const events = [...itemsOfKind(p, 'ca'), ...itemsOfKind(p, 'feedback'), ...itemsOfKind(p, 'information'), ...itemsOfKind(p, 'operation')]
  const lanePick = itemsOfKind(p, 'variable').filter((v) => !t.lanes.includes(Lane.variable(v.id)))
  // Conditions in words are boolean lanes keyed by their text.
  const words = t.lanes.flatMap((k) => (k.kind === 'text' ? [{ lane: k as Lane, key: k.key, v: { ...makeItem('variable', { title: renderText(labels, k.text), type: 'boolean' }), id: k.key as Id<'variable'> } as Variable, names: [] as string[] }] : []))
  const wordPick = textConditions(p).filter((k) => !t.lanes.includes(k))
  const mm = t.steps.map((_, i) => new Map(mismatches(p, t, i).map((m) => [m.lane, m])))
  const rp = replay(p, t)
  const computed = t.steps.map((_, i) => rp.state(i))
  const problems = analyzeTrace(p, t)
  const conflicts = t.steps.map((_, i) => new Map(problems.flatMap((x) => (x.type === 'rule-conflict' && x.step === i ? [[x.lane.key, x.expected] as const] : []))))
  const actIssues = problems.flatMap((x) => (x.type === 'actuation' ? [x] : []))
  const sym = new Map(problems.flatMap((x) => (x.type === 'symbol' ? [[`${x.step}:${x.id}`, `Breaks "${x.property}": ${x.previous} → ${x.value}`] as const] : [])))
  const lane = ({ lane: ln, key, v }: LaneRow, head: ReactNode) => (
    <tr key={key}>
      <th>{head} <button className="x" title="Remove lane" onClick={() => save(s, delLane(t, ln))}><Icon name="x" size={12} /></button></th>
      {t.steps.map((_, i) => {
        const { value, set } = rp.valueAt(i, ln)
        const m = mm[i].get(ln)
        const c = conflicts[i].get(key)
        const sv = sym.get(`${i}:${key}`)
        const derived = !set && computed[i].get(ln) !== undefined && computed[i].get(ln) !== value
        return (
          <td key={i} className={(set ? 'set' : 'carried') + (derived ? ' computed' : '') + (m ? ' mm' : '') + (c || sv ? ' conflict' : '') + (i === actionAt ? ' act' : '')} title={sv ?? (c ? `Contradicts its parts, which give ${c}` : m ? `Differs from the world (${labels[m.world]} = ${m.actual})` : derived ? 'Computed from its parts' : undefined)}>
            <ValueInput v={v} value={set ? value ?? '' : ''} carried={set ? undefined : derived ? computed[i].get(ln) : value} onChange={(x) => save(s, setValue(t, i, ln, x), `${i}:${key}`)} />
          </td>
        )
      })}
    </tr>
  )
  return (
    <div className="trace">
      <div className="toolbar">
        {(uca?.when || uca?.argsWhen) && <button onClick={solveContext} title="Find world values (and parameter values) for which the UCA context holds and add them as a step">Find a context state</button>}
        <button onClick={draft} title="Generate steps from the UCA context (or the control action) and the causal factor">Draft trace</button>
        <button onClick={() => save(s, addStep(t))}><Icon name="plus" size={12} /> step</button>
        <span className="tb-group"><span className="muted">Rows:</span>
        <Picker options={lanePick} onPick={(id) => id && save(s, withLanes(t, Lane.variable(id)))}><span className="muted">+ variable lane…</span></Picker>
        {(instPick.length > 0 || manyVars.length > 0) && <Select value="" title="Add a row for one instance of a variable that exists several times" onChange={(e) => { const x = e.target.value; if (x === '*') return; x && save(s, withLanes(t, Lane.parse(x))) }}>
          <option value="">+ instance lane…</option>
          {instPick.map(({ k, label }) => <option key={k} value={k}>{label}</option>)}
        </Select>}
        {manyVars.length > 0 && <Picker options={manyVars} onPick={addCustom}><span className="muted">+ other instance…</span></Picker>}
        {manyEnts.length > 0 && <Picker options={manyEnts} onPick={declare}><span className="muted" title="Name the instances that exist in this trace, so ‘all’ and ‘none’ conditions can be judged">{t.instances ? 'declared: ' + Object.entries(t.instances).map(([e, n]) => `${p.items[e as Id]?.title} ${n.join(', ')}`).join('; ') : '+ declare instances…'}</span></Picker>}
        {wordPick.length > 0 && <Select value="" onChange={(e) => e.target.value && save(s, withLanes(t, Lane.parse(e.target.value)))}><option value="">+ condition in words…</option>{wordPick.map((k) => <option key={k.key} value={k.key}>{renderText(labels, (k as Extract<Lane, { kind: 'text' }>).text)}</option>)}</Select>}
        </span>
        {goals.length > 0 && itemsOfKind(p, 'operation').some((o) => o.post.length) && <Select value="" title="Search for operations that lead from the last step to the hazard, and add them as steps" onChange={(e) => e.target.value && findPath(e.target.value as Id)}>
          <option value="">Find a way to a hazard…</option>
          {goals.map((h) => <option key={h.id} value={h.id}>{labels[h.id]} {h.title}</option>)}
        </Select>}
        {found && <span className="hint">{found}</span>}
        <span className="hint">A trace is a sequence of steps; a value stays until a later step changes it. Red marks a signal or belief that differs from the world; the outlined step is where the unsafe control action happens (the witness).</span>
      </div>
      <TraceChecks s={s} />
      {t.steps.length === 0 ? <p className="empty">No trace yet. “Draft trace” builds one from the {s.scenarioType === 'uca' ? 'UCA context and causal factor' : 'control action'}.</p> : (
        <div className="trace-wrap">
          <table className="grid trace-grid">
            <thead>
              <tr>
                <th />
                {t.steps.map((st, i) => (
                  <th key={i} className={i === actionAt ? 'act' : ''}>
                    <input className="step-t" value={st.t} onChange={(e) => save(s, setStep(t, i, () => ({ t: e.target.value })), `${i}:t`)} />
                    <button className="x" title="Remove step" onClick={() => save(s, delStep(t, i))}><Icon name="x" size={12} /></button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {VARIABLE_LAYERS.map((layer) => {
                const rows = vars.filter((l) => l.v.layer === layer)
                return rows.length > 0 && (
                  <Fragment key={layer}>
                    <tr className="layer-row"><th colSpan={t.steps.length + 1}><LayerTag layer={layer} /></th></tr>
                    {rows.map((l) => lane(l, <><Ref id={l.v.id} /> <InstTag l={l} /> <Owner v={l.v} /></>))}
                  </Fragment>
                )
              })}
              {words.length > 0 && <tr className="layer-row"><th colSpan={t.steps.length + 1}>In words</th></tr>}
              {words.map((w) => lane(w, <span className="lane-words">{w.v.title}</span>))}
              <tr className="layer-row"><th colSpan={t.steps.length + 1}>Events</th></tr>
              <tr>
                <th className="muted">Events</th>
                {t.steps.map((st, i) => (
                  <td key={i} className={i === actionAt ? 'act' : ''}>
                    {st.events.map((e, k) => (
                      <div key={k} className="ev">
                        <Ref id={e.on} />
                        {eventParams(p, e.on).map((q) => <input key={q.name} className="ev-arg" size={6} placeholder={q.name} title={q.title} value={e.args?.[q.name] ?? ''} onChange={(x) => save(s, setStep(t, i, (o) => ({ events: o.events.map((y, j) => (j === k ? { ...y, args: { ...y.args, [q.name]: x.target.value } } : y)) })), `${i}:${k}:${q.name}`)} />)}
                        <Select value={e.what} onChange={(x) => save(s, setStep(t, i, (o) => ({ events: o.events.map((y, j) => (j === k ? { ...y, what: x.target.value as TraceEventKind } : y)) })))}>
                          {TRACE_EVENTS.map((w) => <option key={w} value={w}>{TRACE_EVENT_LABELS[w]}</option>)}
                        </Select>
                        <button className="x" title="Remove" onClick={() => save(s, setStep(t, i, (o) => ({ events: o.events.filter((_, j) => j !== k) })))}><Icon name="x" size={12} /></button>
                      </div>
                    ))}
                    {st.events.map((e, k) => { const c = p.items[e.on]; return c?.kind === 'ca' && c.actuation === 'explicit' && c.operation && e.what === 'occurs' && !t.steps.slice(i).some((x) => x.events.some((y) => y.on === c.operation)) ? <button key={'eff' + k} className="link" title="A command alone changes nothing: add the operation the actuator should cause" onClick={() => save(s, setStep(t, Math.min(i + 1, t.steps.length - 1), (o) => ({ events: [...o.events, { on: c.operation!, what: 'occurs' }] })))}>+ effect of {labels[c.id]}</button> : null })}
                    {st.events.map((e, k) => { const c = p.items[e.on]; return c?.kind === 'ca' && c.actuation === 'explicit' && c.operation && e.what === 'occurs' && !t.steps.slice(i).some((x) => x.events.some((y) => y.on === c.operation)) ? <button key={'abs' + k} className="link" title="Record that the actuator does not respond to the command" onClick={() => save(s, setStep(t, Math.min(i + 1, t.steps.length - 1), (o) => ({ events: [...o.events, { on: c.operation!, what: 'absent' }] })))}>actuator does not respond</button> : null })}
                    {actIssues.filter((x) => x.step === i).map((x, k) => <div key={k} className="muted" title="The actuator assumption (command, then effect) fails in this trace">⚠ {x.kind === 'uncommanded' ? 'effect without command' : x.kind === 'late' ? 'effect too late' : 'command not answered'}</div>)}
                    <Picker options={events} onPick={(id) => id && save(s, setStep(t, i, (o) => ({ events: [...o.events, { on: id, what: 'occurs' }] })))}><span className="muted">+ event</span></Picker>
                  </td>
                ))}
              </tr>
              {uca && (
                <tr>
                  <th className="muted">Context of {labels[uca.id]}</th>
                  {t.steps.map((_, i) => {
                    const h = contextHolds(p, uca, rp.env(i))
                    return <td key={i} className={'ctx ' + (h ? 'ok' : h === false ? 'no' : 'unk') + (i === actionAt ? ' act' : '')}>{h ? 'holds' : h === false ? 'does not hold' : 'unknown'}</td>
                  })}
                </tr>
              )}
              <tr>
                <th className="muted">Note</th>
                {t.steps.map((st, i) => (
                  <td key={i} className="note"><RichText value={st.note} onChange={(v) => save(s, setStep(t, i, () => ({ note: v })), `${i}:note`)} rows={2} /></td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function ValueInput({ v, value, carried, onChange }: { v: Variable; value: string; carried?: string; onChange: (v: string) => void }) {
  const vals = valuesOf(v)
  if (vals) return (
    <Select value={value} display={value === '' ? (carried !== undefined ? `↳ ${carried}` : '—') : undefined} onChange={(e) => onChange(e.target.value)}>
      <option value="">{carried !== undefined ? `use previous (${carried})` : 'use previous'}</option>
      {vals.map((x) => <option key={x}>{x}</option>)}
    </Select>
  )
  if (v.type === 'symbolic') return <input type="text" value={value} placeholder={carried !== undefined ? `↳ ${carried}` : 'symbol'} onChange={(e) => onChange(e.target.value)} />
  return <input type="number" value={value} step={stepOf(v)} min={v.min ?? undefined} max={v.max ?? undefined} placeholder={carried !== undefined ? `↳ ${carried}` : '—'} onChange={(e) => onChange(e.target.value)} />
}

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** 0 → 1 over `ms`, restarting when `key` changes. */
function useProgress(key: string, ms: number) {
  const [t, setT] = useState(0)
  useEffect(() => {
    if (reduced()) { setT(1); return }
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => { const x = Math.min(1, (now - t0) / ms); setT(x); if (x < 1) raf = requestAnimationFrame(tick) }
    setT(0)
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [key, ms])
  return t
}

function useDrawn(p: Project): Drawn | null {
  const sig = JSON.stringify([itemsOfKind(p, 'node').map((n) => [n.id, n.parent, n.rank, n.title, n.role, n.wide, n.tall]), itemsOfKind(p, 'ca').map((c) => [c.id, c.from, c.to, c.title]), itemsOfKind(p, 'feedback').map((c) => [c.id, c.from, c.to, c.title])])
  const [layout, setLayout] = useState<Awaited<ReturnType<typeof layoutStructure>> | null>(null)
  useEffect(() => {
    let live = true
    layoutStructure(p).then((l) => live && setLayout(l), () => {})
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  return useMemo(() => (layout ? applyOverrides(p, layout) : null), [layout, p])
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
const STEP_MS = 2200

/** Whose signal, belief or internal state a lane is (world variables need no owner). */
function Owner({ v }: { v: Variable }) {
  const p = useProject()
  const o = v.layer !== 'domain' && v.parent ? p.items[v.parent] : null
  return o ? <small className="muted">{o.title}</small> : null
}

/** The scenario played on the control structure: control actions and feedback travel along the arrows, world values sit on the
 * processes, signals on the feedback and beliefs on the controllers; red marks what is missing, lost or believed wrongly. */
function ScenarioPlayer({ s }: { s: Scenario }) {
  const p = useProject()
  const labels = useLabels()
  const d0 = useDrawn(p)
  const d = d0 && { ...d0, width: d0.width + 240, height: d0.height + 20 }
  const t = s.trace
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [run, setRun] = useState(0)
  const step = Math.min(i, t.steps.length - 1)
  const prog = useProgress(`${s.id}:${step}:${run}`, STEP_MS)
  useEffect(() => {
    if (!playing || prog < 1) return
    if (step >= t.steps.length - 1) { setPlaying(false); return }
    const h = setTimeout(() => setI(step + 1), 700)
    return () => clearTimeout(h)
  }, [playing, prog, step, t.steps.length])
  useEffect(() => { setI(0); setPlaying(false) }, [s.id])
  if (!t.steps.length) return null
  if (!d) return <p className="empty">Laying out the control structure…</p>
  const cur = t.steps[step]
  const before: State = step > 0 ? traceState(p, t, step - 1) : new Map()
  const after = traceState(p, t, step)
  const fbDone = prog >= 0.5
  const shown = ({ v, lane }: LaneRow): string | undefined => (v.layer === 'domain' || v.layer === 'internal' ? after : fbDone ? after : before).get(lane)
  const mm = new Map(mismatches(p, t, step).map((m) => [m.lane, m]))
  const vars = lanesOf(p, t)
  const uca = ucaItem(p, s)
  const w = witness(p, s)
  const ctx = uca ? contextHolds(p, uca, replay(p, t).env(step)) : null
  const box = Object.fromEntries(d.nodes.map((n) => [n.id, n]))
  const edge = Object.fromEntries(d.edges.map((e) => [e.id, e]))
  // Where each lane is drawn, right of its element: beliefs/internal on their controller, signals on their feedback, world values on the
  // process of their entity, else where they are sensed or acted on.
  const worldNode = (v: Variable) => {
    const par = v.parent ? p.items[v.parent] : null
    const ents = par?.kind === 'relationship' ? par.ends.map((e) => e.entity) : [v.parent]
    const role = (n: { id: Id }, r?: string) => { const it = p.items[n.id]; return it?.kind === 'node' && it.entities.some((e) => ents.includes(e)) && (!r || it.role === r) }
    const sensed = variablesIn(p, 'signal').find((x) => aboutOf(x) === v.id && x.parent)
    const fb = sensed && p.items[sensed.parent!]
    const ca = controlledBy(p, v.id)[0]
    return d.nodes.find((n) => role(n, 'process')) ?? (fb?.kind === 'feedback' ? box[fb.from] : undefined) ?? (ca ? box[ca.to] : undefined) ?? d.nodes.find((n) => role(n))
  }
  const anchor = (v: Variable): { at: Pt; w: number } | null => {
    if (v.layer === 'signal') { const e = v.parent ? edge[v.parent] : null; if (!e) return null; const q = e.label ?? { ...pointAt(e.points, 0.5), w: 0, h: 0 }; return { at: { x: q.x + q.w + 6, y: q.y }, w: 210 } }
    const node = v.layer === 'domain' ? worldNode(v) : v.parent ? box[v.parent] : null
    return node ? { at: { x: node.x + node.w + 8, y: node.y }, w: 230 } : null
  }
  const groups = new Map<string, { at: Pt; w: number; vars: LaneRow[] }>()
  for (const l of vars) {
    const a = anchor(l.v)
    if (!a) continue
    const k = `${a.at.x},${a.at.y}`
    if (!groups.has(k)) groups.set(k, { ...a, vars: [] })
    groups.get(k)!.vars.push(l)
  }
  const evPhase = (on: Id) => (p.items[on]?.kind === 'feedback' ? clamp01(prog / 0.45) : clamp01((prog - 0.55) / 0.45))
  const go = (n: number) => { setI(Math.max(0, Math.min(t.steps.length - 1, n))); setRun((r) => r + 1) }
  return (
    <div className="player">
      <div className="player-bar">
        <button onClick={() => go(0)} title="First step">⏮</button>
        <button onClick={() => go(step - 1)} disabled={step === 0} title="Previous step">◀</button>
        <button className="primary" onClick={() => { if (!playing && step >= t.steps.length - 1) go(0); else setRun((r) => r + 1); setPlaying(!playing) }}>{playing ? '⏸ Pause' : '▶ Play'}</button>
        <button onClick={() => go(step + 1)} disabled={step >= t.steps.length - 1} title="Next step">▶</button>
        <span className="steps">{t.steps.map((st, k) => <button key={k} className={'dot' + (k === step ? ' on' : '') + (k === w?.step ? ' act' : '')} onClick={() => go(k)} title={st.t}>{st.t}</button>)}</span>
        <button onClick={() => setRun((r) => r + 1)} title="Replay this step">↻</button>
      </div>
      <div className="player-caption">
        <b>{cur.t}</b> <RichView text={cur.note} />
        {uca && <div className={'ctxline ' + (ctx ? 'on' : '')}>{ctx ? '⚠ The context of ' : 'Context of '}<Ref id={uca.id} />{ctx ? ' holds' : ctx === false ? ' does not hold' : ' unknown'}{step === w?.step && ctx && <>: <i>{generateUcaText(p, labels, uca)}</i></>}</div>}
      </div>
      <div className="stage">
        <StructureSvg p={p} d={d} h={{ hideDevices: false }} />
        <svg className="overlay" viewBox={`${d.minX} ${d.minY} ${d.width} ${d.height}`}>
          {cur.events.map((e, k) => {
            const r = edge[e.on]
            if (!r) return null
            const ph = evPhase(e.on)
            const col = r.kind === 'ca' ? '#e8590c' : '#16a34a'
            const pth = r.points.map((q, j) => `${j ? 'L' : 'M'}${q.x} ${q.y}`).join(' ')
            if (e.what === 'absent') {
              const m = pointAt(r.points, 0.5)
              return (
                <g key={k} opacity={ph > 0 ? 1 : 0.15}>
                  <path d={pth} fill="none" stroke="#c92a2a" strokeWidth={4} strokeDasharray="6 6" opacity={0.7} />
                  <Cross at={m} scale={0.6 + 0.4 * ph} />
                  <text x={m.x + 14} y={m.y + 4} fill="#c92a2a" fontSize={12} fontWeight={700}>not sent</text>
                </g>
              )
            }
            const stop = e.what === 'lost' ? 0.55 : 1
            const at = pointAt(r.points, ph * stop)
            return (
              <g key={k}>
                <path d={pth} fill="none" stroke={col} strokeWidth={5} opacity={0.25 + 0.35 * Math.min(ph, 1)} />
                {(e.what !== 'lost' || ph < 1) && <circle cx={at.x} cy={at.y} r={7} fill={col} stroke="#fff" strokeWidth={2} />}
                {e.what === 'lost' && ph >= 1 && <><Cross at={at} scale={1} /><text x={at.x + 14} y={at.y + 4} fill="#c92a2a" fontSize={12} fontWeight={700}>lost</text></>}
              </g>
            )
          })}
          {[...groups.values()].map((g, k) => (
            <foreignObject key={k} x={g.at.x} y={g.at.y} width={g.w} height={10 + g.vars.length * 20}>
              <div className="callout">
                {g.vars.map((l) => {
                  const { v, key } = l
                  const val = shown(l)
                  const changed = val !== before.get(l.lane) && (v.layer === 'domain' || v.layer === 'internal' || fbDone)
                  const bad = mm.has(l.lane) && (v.layer !== 'belief' && v.layer !== 'signal' ? false : fbDone || v.layer === 'signal')
                  return (
                    <div key={key} className={'cv l-' + v.layer + (changed ? ' changed' : '') + (bad ? ' bad' : '')} title={bad ? `Actual: ${mm.get(l.lane)!.actual}` : undefined}>
                      <span className="layer"><LayerIcon layer={v.layer} size={11} />{v.layer === 'belief' ? 'believes' : v.layer === 'signal' ? 'reports' : v.layer === 'internal' ? 'state' : 'actual'}</span> {v.title || shortName(p, v)}{l.names.length > 0 && <i> {l.names.join(', ')}</i>} = <b>{val ?? '?'}</b>
                    </div>
                  )
                })}
              </div>
            </foreignObject>
          ))}
        </svg>
      </div>
      <table className="grid player-state">
        <thead><tr><th>Variable</th><th>Value at {cur.t}</th><th>World</th></tr></thead>
        <tbody>
          {vars.map((l) => {
            const m = mm.get(l.lane)
            return (
              <tr key={l.key} className={(after.get(l.lane) !== before.get(l.lane) ? 'changed' : '') + (m ? ' bad' : '')}>
                <th><Ref id={l.v.id} /> <InstTag l={l} /> <Owner v={l.v} /></th>
                <td>{after.get(l.lane) ?? '—'}</td>
                <td>{m ? <>actual <b>{m.actual}</b></> : ''}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

const Cross = ({ at, scale }: { at: Pt; scale: number }) => (
  <g transform={`translate(${at.x} ${at.y}) scale(${scale})`}>
    <circle r={10} fill="#fff" stroke="#c92a2a" strokeWidth={2} />
    <path d="M-5 -5L5 5M5 -5L-5 5" stroke="#c92a2a" strokeWidth={2.5} />
  </g>
)

let lastTab: 'play' | 'edit' = 'play'
/** Trace editor and animation for the selected scenario (remembers the last tab). */
export function ScenarioTrace({ s }: { s: Scenario }) {
  const [tab, setTabState] = useState<'play' | 'edit'>(s.trace.steps.length ? lastTab : 'edit')
  const setTab = (t: 'play' | 'edit') => { lastTab = t; setTabState(t) }
  return (
    <div className="trace-panel">
      <div className="tabs">
        <button className={tab === 'play' ? 'on' : ''} onClick={() => setTab('play')} disabled={!s.trace.steps.length}>Animation</button>
        <button className={tab === 'edit' ? 'on' : ''} onClick={() => setTab('edit')}>Steps <i>{s.trace.steps.length}</i></button>
      </div>
      {tab === 'play' && s.trace.steps.length ? <><TraceChecks s={s} /><ScenarioPlayer s={s} /></> : <TraceEditor s={s} />}
    </div>
  )
}


