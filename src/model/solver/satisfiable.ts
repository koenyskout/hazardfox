import { lower, type Lowered, type SmtPart, Unsupported } from './lowering'
import { customBackend } from './smtBackend'
import { z3Backend } from './z3Backend'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'


/** Lowers conditions to SMT-LIB and runs them on the SMT backend (z3 unless `setSmtBackend` says otherwise). */
export type SmtResult =
  | { status: 'sat'; witness: { label: string; value: string; id?: Id<'variable'>; names?: string[] }[]; /** values of the `$parameters` the conditions mention */ params: Record<string, string>; /** an SMT assertion excluding this state's values of the yes/no, enumeration and set variables in `opts.blockOn` (to ask for another example) */ block: string }
  | { status: 'unsat' }
  | { status: 'unknown'; reason: string }

type Model = { name: string; value: string; raw: string }[]
const endOf = (lane: Lowered['lanes'][number], model: Model) => (lane.end ? model.find((d) => `|${d.name}|` === lane.end) : undefined)
/** A lane's value; a period reads `start..end` from its two constants. */
const periodValue = (lane: Lowered['lanes'][number], d: Model[number], model: Model) => { const e = endOf(lane, model); return e ? `${lane.decode(d.value)}..${lane.decode(e.value)}` : lane.decode(d.value) }

const backend = () => customBackend() ?? z3Backend
/** Aborts the check in progress (it then reports `unknown`). */
export const interruptSolver = () => backend().interrupt()
/** Whether the solver can start here (Node, or an isolated page). */
export const solverAvailable = () => backend().available()
/** Start loading the solver in the background so the first check does not wait for it. Never throws. */
export const warmUp = () => backend().warmUp()

/** Whether the conjunction of `parts` can hold in some state (with `instances` instances per many-entity). `unsat` is a proof: no state satisfies it. */
export async function satisfiable(p: Project, parts: SmtPart[], opts: { instances?: number; timeoutMs?: number; frame?: ItemOf<'operation'>; frames?: { op: ItemOf<'operation'>; step: number }[]; laws?: boolean; avoid?: string[]; blockOn?: Set<string> } = {}): Promise<SmtResult> {
  let low: Lowered
  try { low = lower(p, parts, opts) } catch (e) { if (e instanceof Unsupported) return { status: 'unknown', reason: e.message }; throw e }
  const v = await backend().check(low.smt + (opts.avoid ?? []).map((c) => `\n(assert ${c})`).join(''), { timeoutMs: opts.timeoutMs ?? 5000 })
  if (v.status !== 'sat') return v
  const byName = new Map(low.lanes.map((l) => [l.smt, l]))
  const known = v.model.flatMap((d) => { const lane = byName.get(`|${d.name}|`); return lane && lane.id !== null ? [{ lane, d }] : [] })
  const witness = known.map(({ lane, d }): Extract<SmtResult, { status: 'sat' }>['witness'][number] => ({ label: lane.label, id: lane.id!, names: lane.names, value: periodValue(lane, d, v.model) }))
  const params = Object.fromEntries(v.model.flatMap((d) => { const lane = byName.get(`|${d.name}|`); return lane && lane.id === null && lane.label.startsWith('$') ? [[lane.label.slice(1), lane.decode(d.value)] as const] : [] }))
  // another example must differ in a yes/no, enumeration or set value: numbers and symbols have endless values, so a new one is no new example
  const finite = (id: string) => { const t = (p.items[id] as { type?: string } | undefined)?.type; return t === 'boolean' || t === 'enum' || t === 'set' }
  const eqs = known.flatMap(({ lane, d }) => (opts.blockOn?.has(lane.id!) && finite(lane.id!) ? [`(= ${lane.smt} ${d.raw})`, ...(lane.end ? [`(= ${lane.end} ${endOf(lane, v.model)?.raw})`] : [])] : []))
  return { status: 'sat', witness, params, block: eqs.length ? `(not (and ${eqs.join(' ')}))` : 'false' }
}

