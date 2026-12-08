import { Fragment, useState, type ReactNode } from 'react'
import { Select } from '../common/Select'
import { ucaItem } from '../../model/stpa/hazards'
import { updateItem } from '../../model/project/edit'
import { operationOf } from '../../model/operation/operations'
import { pathTrace, reach } from '../../model/simulation/reach'
import { contextStep } from '../../model/solver/contextStep'
import { analyzeTrace, describe } from '../../model/simulation/analysis'
import { replay, traceState } from '../../model/simulation/replay'
import { syncInstances, textConditions } from '../../model/simulation/lanes'
import { diagnose, witness } from '../../model/simulation/diagnosis'
import { draftTrace } from '../../model/simulation/traceDraft'
import { beliefsAbout, feedbackInto, signalsOf } from '../../model/stpa/processModel'
import { isMany, worldVariables } from '../../model/domain/relations'
import { itemsOfKind } from '../../model/project/tree'
import { addStep, delLane, delStep, setStep, setValue, withInstances, withLanes } from '../../model/trace/steps'
import { stepOf, valuesOf } from '../../model/types/typeSpec'
import { Lane } from '../../model/trace/lane'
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
import { Icon, LayerTag } from '../../render/Icon'
import { ScenarioPlayer } from './ScenarioPlayer'
import { InstTag, type LaneRow, lanesOf, Owner } from './traceParts'




const save = (s: Scenario, trace: Trace, key?: string) => commit((q) => updateItem(q, s.id, { trace: syncInstances(q, trace) }), key && `${s.id}:trace:${key}`)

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
      {w && uca?.when && <WhenView e={uca.when} verdict={(x) => replay(p, s.trace).step(w.step).holds(x)} />}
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
  const rp = replay(p, t)
  const mm = rp.steps().map((st) => new Map(st.mismatches().map((m) => [m.lane, m])))
  const computed = t.steps.map((_, i) => rp.state(i))
  const problems = analyzeTrace(p, t)
  const conflicts = t.steps.map((_, i) => new Map(problems.flatMap((x) => (x.type === 'rule-conflict' && x.step === i ? [[x.lane.key, x.expected] as const] : []))))
  const actIssues = problems.flatMap((x) => (x.type === 'actuation' ? [x] : []))
  const sym = new Map(problems.flatMap((x) => (x.type === 'symbol' ? [[`${x.step}:${x.id}`, describe(p, x, labels).text] as const] : [])))
  const lane = ({ lane: ln, key, v }: LaneRow, head: ReactNode) => (
    <tr key={key}>
      <th>{head} <button className="x" title="Remove lane" onClick={() => save(s, delLane(t, ln))}><Icon name="x" size={12} /></button></th>
      {t.steps.map((_, i) => {
        const { value, set } = rp.step(i).valueAt(ln)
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
                    {actIssues.filter((x) => x.step === i).map((x, k) => <div key={k} className="muted" title={describe(p, x, labels).text}>⚠ {x.kind === 'uncommanded' ? 'effect without command' : x.kind === 'late' ? 'effect too late' : 'command not answered'}</div>)}
                    <Picker options={events} onPick={(id) => id && save(s, setStep(t, i, (o) => ({ events: [...o.events, { on: id, what: 'occurs' }] })))}><span className="muted">+ event</span></Picker>
                  </td>
                ))}
              </tr>
              {uca && (
                <tr>
                  <th className="muted">Context of {labels[uca.id]}</th>
                  {t.steps.map((_, i) => {
                    const h = rp.step(i).holds(uca.when) ?? true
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


