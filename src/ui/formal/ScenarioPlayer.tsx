import { useEffect, useMemo, useState } from 'react'
import { ucaItem } from '../../model/stpa/hazards'
import { applyOverrides } from '../../model/diagram/overrides'
import { type Drawn, pointAt, type Pt } from '../../model/diagram/geometry'
import { layoutStructure, structureKey } from '../../model/diagram/structureLayout'
import { replay } from '../../model/simulation/replay'
import { witness } from '../../model/simulation/diagnosis'
import { controlledBy } from '../../model/stpa/processModel'
import { variablesIn } from '../../model/domain/relations'
import { generateUcaText } from '../../model/uca/ucaText'
import type { Lane, State } from '../../model/trace/lane'
import type { Mismatch } from '../../model/simulation/replay'
import type { TraceEvent } from '../../model/trace/types'
import { shortName } from '../../model/domain/names'
import { aboutOf, type Variable } from '../../model/domain/variable'
import { type Scenario } from '../../model/stpa/scenario'
import type { Project } from '../../model/project/item'
import type { Id } from '../../model/base/ids'
import { Ref } from '../common/Ref'
import { useLabels, useProject } from '../common/projectHooks'
import { LayerIcon } from '../../render/Icon'
import { StructureSvg } from '../../render/StructureSvg'



import { InstTag, type LaneRow, lanesOf, Owner, RichView } from './traceParts'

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
  const sig = structureKey(p)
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
/** Within a step's animation: feedback travels first, values change halfway, the control action travels last. */
const FEEDBACK_END = 0.45, VALUES_AT = 0.5, ACTION_START = 0.55

/** Which step is shown, whether it plays on, and how far its animation has come. */
function usePlayback(s: Scenario) {
  const n = s.trace.steps.length
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [run, setRun] = useState(0)
  const step = Math.min(i, n - 1)
  const prog = useProgress(`${s.id}:${step}:${run}`, STEP_MS)
  useEffect(() => {
    if (!playing || prog < 1) return
    if (step >= n - 1) { setPlaying(false); return }
    const h = setTimeout(() => setI(step + 1), 700)
    return () => clearTimeout(h)
  }, [playing, prog, step, n])
  useEffect(() => { setI(0); setPlaying(false) }, [s.id])
  const restart = () => setRun((r) => r + 1)
  const go = (k: number) => { setI(Math.max(0, Math.min(n - 1, k))); restart() }
  const toggle = () => { if (!playing && step >= n - 1) go(0); else restart(); setPlaying(!playing) }
  return { step, prog, playing, go, toggle, restart, last: step >= n - 1 }
}

type Callout = { at: Pt; w: number; vars: LaneRow[] }
/** Where each lane is drawn, right of its element: beliefs/internal on their controller, signals on their feedback, world values on the process of their entity, else where they are sensed or acted on; lanes at one place share a callout. */
function calloutGroups(p: Project, d: Drawn, vars: LaneRow[]): Callout[] {
  const box = Object.fromEntries(d.nodes.map((n) => [n.id, n]))
  const edge = Object.fromEntries(d.edges.map((e) => [e.id, e]))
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
  const groups = new Map<string, Callout>()
  for (const l of vars) {
    const a = anchor(l.v)
    if (!a) continue
    const k = `${a.at.x},${a.at.y}`
    if (!groups.has(k)) groups.set(k, { ...a, vars: [] })
    groups.get(k)!.vars.push(l)
  }
  return [...groups.values()]
}

/** The events of the shown step drawn on their arrows: a dot travels, a lost one stops short, an absent one is crossed out. */
function EventOverlay({ d, events, prog }: { d: Drawn; events: TraceEvent[]; prog: number }) {
  const edge = Object.fromEntries(d.edges.map((e) => [e.id, e]))
  const phase = (on: Id) => (edge[on]?.kind === 'feedback' ? clamp01(prog / FEEDBACK_END) : clamp01((prog - ACTION_START) / (1 - ACTION_START)))
  return <>{events.map((e, k) => {
    const r = edge[e.on]
    if (!r) return null
    const ph = phase(e.on)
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
    if (e.what === 'stopped') {
      const m = pointAt(r.points, 0.5)
      return (
        <g key={k} opacity={ph > 0 ? 1 : 0.15}>
          <path d={pth} fill="none" stroke={col} strokeWidth={4} strokeDasharray="2 6" opacity={0.6} />
          <text x={m.x + 14} y={m.y + 4} fill={col} fontSize={12} fontWeight={700}>stopped</text>
        </g>
      )
    }
    const at = pointAt(r.points, ph * (e.what === 'lost' ? 0.55 : 1))
    return (
      <g key={k}>
        <path d={pth} fill="none" stroke={col} strokeWidth={5} opacity={0.25 + 0.35 * Math.min(ph, 1)} />
        {(e.what !== 'lost' || ph < 1) && <circle cx={at.x} cy={at.y} r={7} fill={col} stroke="#fff" strokeWidth={2} />}
        {e.what === 'lost' && ph >= 1 && <><Cross at={at} scale={1} /><text x={at.x + 14} y={at.y + 4} fill="#c92a2a" fontSize={12} fontWeight={700}>lost</text></>}
      </g>
    )
  })}</>
}

const LAYER_VERB = { belief: 'believes', signal: 'reports', internal: 'state', domain: 'actual' } as const
/** The values at the shown step next to the element they belong to. Signals and beliefs change once the feedback has arrived, world and internal values at once. */
function Callouts({ p, groups, before, after, mismatch, fbDone }: { p: Project; groups: Callout[]; before: State; after: State; mismatch: Map<Lane, Mismatch>; fbDone: boolean }) {
  return <>{groups.map((g, k) => (
    <foreignObject key={k} x={g.at.x} y={g.at.y} width={g.w} height={10 + g.vars.length * 20}>
      <div className="callout">
        {g.vars.map((l) => {
          const { v, key } = l
          const immediate = v.layer === 'domain' || v.layer === 'internal'
          const val = (immediate || fbDone ? after : before).get(l.lane)
          const changed = val !== before.get(l.lane) && (immediate || fbDone)
          const bad = mismatch.has(l.lane) && (v.layer === 'signal' || (v.layer === 'belief' && fbDone))
          return (
            <div key={key} className={'cv l-' + v.layer + (changed ? ' changed' : '') + (bad ? ' bad' : '')} title={bad ? `Actual: ${mismatch.get(l.lane)!.actual}` : undefined}>
              <span className="layer"><LayerIcon layer={v.layer} size={11} />{LAYER_VERB[v.layer]}</span> {v.title || shortName(p, v)}{l.names.length > 0 && <i> {l.names.join(', ')}</i>} = <b>{val ?? '?'}</b>
            </div>
          )
        })}
      </div>
    </foreignObject>
  ))}</>
}

/** Every lane's value at the shown step, marked when it changed or differs from the world. */
function StateTable({ vars, before, after, mismatch, at }: { vars: LaneRow[]; before: State; after: State; mismatch: Map<Lane, Mismatch>; at: string }) {
  return (
    <table className="grid player-state">
      <thead><tr><th>Variable</th><th>Value at {at}</th><th>World</th></tr></thead>
      <tbody>
        {vars.map((l) => {
          const m = mismatch.get(l.lane)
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
  )
}

/** The scenario's trace played on the control structure, one step at a time. */
export function ScenarioPlayer({ s }: { s: Scenario }) {
  const p = useProject()
  const labels = useLabels()
  const d0 = useDrawn(p)
  const d = d0 && { ...d0, width: d0.width + 240, height: d0.height + 20 }
  const t = s.trace
  const { step, prog, playing, go, toggle, restart, last } = usePlayback(s)
  if (!t.steps.length) return null
  if (!d) return <p className="empty">Laying out the control structure…</p>
  const cur = t.steps[step]
  const rp = replay(p, t)
  const before: State = step > 0 ? rp.state(step - 1) : new Map()
  const after = rp.state(step)
  const mismatch = new Map(rp.step(step).mismatches().map((m) => [m.lane, m]))
  const vars = lanesOf(p, t)
  const uca = ucaItem(p, s)
  const w = witness(p, s)
  const ctx = uca ? rp.step(step).holds(uca.when) ?? true : null
  return (
    <div className="player">
      <div className="player-bar">
        <button onClick={() => go(0)} title="First step">⏮</button>
        <button onClick={() => go(step - 1)} disabled={step === 0} title="Previous step">◀</button>
        <button className="primary" onClick={toggle}>{playing ? '⏸ Pause' : '▶ Play'}</button>
        <button onClick={() => go(step + 1)} disabled={last} title="Next step">▶</button>
        <span className="steps">{t.steps.map((st, k) => <button key={k} className={'dot' + (k === step ? ' on' : '') + (k === w?.step ? ' act' : '')} onClick={() => go(k)} title={st.t}>{st.t}</button>)}</span>
        <button onClick={restart} title="Replay this step">↻</button>
      </div>
      <div className="player-caption">
        <b>{cur.t}</b> <RichView text={cur.note} />
        {uca && <div className={'ctxline ' + (ctx ? 'on' : '')}>{ctx ? '⚠ The context of ' : 'Context of '}<Ref id={uca.id} />{ctx ? ' holds' : ctx === false ? ' does not hold' : ' unknown'}{step === w?.step && ctx && <>: <i>{generateUcaText(p, labels, uca)}</i></>}</div>}
      </div>
      <div className="stage">
        <StructureSvg p={p} d={d} h={{ hideDevices: false }} />
        <svg className="overlay" viewBox={`${d.minX} ${d.minY} ${d.width} ${d.height}`}>
          <EventOverlay d={d} events={cur.events} prog={prog} />
          <Callouts p={p} groups={calloutGroups(p, d, vars)} before={before} after={after} mismatch={mismatch} fbDone={prog >= VALUES_AT} />
        </svg>
      </div>
      <StateTable vars={vars} before={before} after={after} mismatch={mismatch} at={cur.t} />
    </div>
  )
}

const Cross = ({ at, scale }: { at: Pt; scale: number }) => (
  <g transform={`translate(${at.x} ${at.y}) scale(${scale})`}>
    <circle r={10} fill="#fff" stroke="#c92a2a" strokeWidth={2} />
    <path d="M-5 -5L5 5M5 -5L-5 5" stroke="#c92a2a" strokeWidth={2.5} />
  </g>
)
