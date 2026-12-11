import { lower, type Lowered, type SmtPart, Unsupported } from './lowering'
import { customBackend } from './smtBackend'
import { z3Backend } from './z3Backend'
import type { Id, ItemOf } from '../base/ids'
import type { Project } from '../project/item'
import type { Expr } from '../expr/ast'
import { walk } from '../expr/walk'
import { secs } from '../expr/time'
import { unfold } from '../lang/unfold'
import type { Ty } from '../lang/typing'


/** Lowers conditions to SMT-LIB and runs them on the SMT backend (z3 unless `setSmtBackend` says otherwise). */
export type SmtResult =
  | { status: 'sat'; witness: { label: string; value: string; id?: Id<'variable'>; names?: string[] }[]; /** values of the `$parameters` the conditions mention */ params: Record<string, string>; /** an SMT assertion excluding this state's values of the yes/no, enumeration and set variables in `opts.blockOn` and the classes of its numbers (`landmarks`) (to ask for another example) */ block: string }
  | { status: 'unsat' }
  | { status: 'unknown'; reason: string }

type Model = { name: string; value: string; raw: string }[]
const endOf = (lane: Lowered['lanes'][number], model: Model) => (lane.end ? model.find((d) => `|${d.name}|` === lane.end) : undefined)
/** A lane's value; a period reads `start..end` from its two constants. */
const periodValue = (lane: Lowered['lanes'][number], d: Model[number], model: Model) => { const e = endOf(lane, model); return e ? `${lane.decode(d.value)}..${lane.decode(e.value)}` : lane.decode(d.value) }

const backend = () => customBackend() ?? z3Backend

const realLit = (n: number) => { const t = Number.isInteger(n) ? n.toFixed(1) : String(n); return n < 0 ? `(- ${t.slice(1)})` : t }
/** The values that often make a difference to a number variable, in its own unit: −1, 0, 1, its bounds, the constants it is compared with, and every plain number in the conditions. */
export function landmarks(p: Project, exprs: Expr[], params: Record<string, Ty> = {}): (key: string) => number[] {
  // a number variable (by id) or an operation's value parameter (by `$name`)
  const range = (key: string): { min: number | null; max: number | null; unit: string } | null => {
    if (key.startsWith('$')) { const t = params[key.slice(1)]; return t?.t === 'num' ? { min: t.min ?? null, max: t.max ?? null, unit: t.unit ?? '' } : null }
    const v = p.items[key]
    return v?.kind === 'variable' && v.type === 'range' ? { min: v.min, max: v.max, unit: v.unit.trim() } : null
  }
  const plain = new Set<number>([-1, 0, 1]), own = new Map<string, Set<number>>()
  for (const e0 of exprs) walk(unfold(p, e0), (e) => {
    if (e.k === 'const' && !e.unit && e.v.trim() !== '' && Number.isFinite(Number(e.v))) plain.add(Number(e.v))
    if (e.k !== 'cmp' && e.k !== 'between') return
    const sides = e.k === 'cmp' ? [e.l, e.r] : [e.e, e.lo, e.hi]
    for (const x of sides) {
      const key = x.k === 'var' ? x.id : x.k === 'param' ? '$' + x.name : '', v = key && range(key)
      if (!v) continue
      for (const c of sides) if (c.k === 'const' && c.v.trim() !== '' && Number.isFinite(Number(c.v))) {
        const set = own.get(key) ?? new Set<number>(); own.set(key, set)
        set.add(c.unit ? (Number(c.v) * secs(c.unit)) / secs(v.unit) : Number(c.v))
      }
    }
  })
  return (key) => {
    const v = range(key)
    if (!v) return []
    const all = [...plain, ...(own.get(key) ?? []), ...(v.min !== null ? [v.min] : []), ...(v.max !== null ? [v.max] : [])]
    return [...new Set(all)].filter((n) => (v.min === null || n >= v.min) && (v.max === null || n <= v.max)).sort((a, b) => a - b)
  }
}
/** Which class of `marks` the value `x` of `smt` is in, as an SMT condition: exactly a landmark, or strictly between two (below the first, above the last). */
function numClass(smt: string, x: number, marks: number[]): string | null {
  if (!Number.isFinite(x) || !marks.length) return null
  if (marks.some((m) => Math.abs(m - x) < 1e-9)) return `(= ${smt} ${realLit(marks.find((m) => Math.abs(m - x) < 1e-9)!)})`
  const i = marks.findIndex((m) => m > x)
  return i < 0 ? `(> ${smt} ${realLit(marks[marks.length - 1])})` : i === 0 ? `(< ${smt} ${realLit(marks[0])})` : `(and (> ${smt} ${realLit(marks[i - 1])}) (< ${smt} ${realLit(marks[i])}))`
}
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
  // another example must differ in a yes/no, enumeration or set value, or put a number in another class (below, at or between its landmarks); symbols and exact numbers have endless values
  const finite = (id: string) => { const t = (p.items[id] as { type?: string } | undefined)?.type; return t === 'boolean' || t === 'enum' || t === 'set' }
  const ptys: Record<string, Ty> = Object.assign({}, ...parts.map((x) => x.ctx.params ?? {}))
  const marks = landmarks(p, parts.map((x) => x.expr), ptys)
  const classes = known.flatMap(({ lane, d }) => { if (!opts.blockOn?.has(lane.id!) || lane.end) return []; const c = numClass(lane.smt, Number(d.value), marks(lane.id!)); return c ? [c] : [] })
  // value parameters count too: a number by its class, a yes/no or enumeration value exactly
  for (const d of v.model) {
    const lane = byName.get(`|${d.name}|`), t = lane && lane.id === null && lane.label.startsWith('$') ? ptys[lane.label.slice(1)] : undefined
    if (!lane || !t) continue
    const c = t.t === 'num' ? numClass(lane.smt, Number(d.value), marks(lane.label)) : t.t === 'bool' || t.t === 'enum' ? `(= ${lane.smt} ${d.raw})` : null
    if (c) classes.push(c)
  }
  const eqs = [...classes, ...known.flatMap(({ lane, d }) => (opts.blockOn?.has(lane.id!) && finite(lane.id!) ? [`(= ${lane.smt} ${d.raw})`, ...(lane.end ? [`(= ${lane.end} ${endOf(lane, v.model)?.raw})`] : [])] : []))]
  return { status: 'sat', witness, params, block: eqs.length ? `(not (and ${eqs.join(' ')}))` : 'false' }
}

