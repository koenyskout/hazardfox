import { Fragment } from 'react'
import { isRef, parseRich } from '../../model/base/richtext'
import { Lane, type LaneKey } from '../../model/trace/lane'
import { type Variable } from '../../model/domain/variable'
import type { Project } from '../../model/project/item'
import { type Trace } from '../../model/trace/types'
import { Ref } from '../common/Ref'
import { useProject } from '../common/projectHooks'

/** A trace lane: a variable (all instances alike), a variable's single instance(s) ("<variable>@t1"), or a condition in words. */
export interface LaneRow { lane: Lane; key: LaneKey; v: Variable; names: string[] }
export const lanesOf = (p: Project, t: Trace): LaneRow[] => t.lanes.flatMap((lane) => { const v = lane.kind === 'var' ? p.items[lane.id] : undefined; return lane.kind === 'var' && v?.kind === 'variable' ? [{ lane, key: lane.key, v, names: lane.named }] : [] })
export const InstTag = ({ l }: { l: LaneRow }) => (l.names.length ? <span className="inst-name" title="Lane of one instance">{l.names.join(', ')}</span> : null)

export function RichView({ text }: { text: string }) {
  return <>{parseRich(text).map((segs, k) => (
    <Fragment key={k}>{k > 0 && <br />}{segs.map((s, i) => isRef(s) ? <Ref key={i} id={s.id} /> : <span key={i} style={{ fontWeight: s.bold ? 700 : undefined, fontStyle: s.italic ? 'italic' : undefined }}>{s.text}</span>)}</Fragment>
  ))}</>
}

export function Owner({ v }: { v: Variable }) {
  const p = useProject()
  const o = v.layer !== 'domain' && v.parent ? p.items[v.parent] : null
  return o ? <small className="muted">{o.title}</small> : null
}

/** The scenario played on the control structure: control actions and feedback travel along the arrows, world values sit on the
 * processes, signals on the feedback and beliefs on the controllers; red marks what is missing, lost or believed wrongly. */
