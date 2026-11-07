import { lower, Unsupported, type Lowered, type SmtPart } from './smt'
import type { Project } from './types'

/** Runs SMT-LIB from `smt.ts` on z3 (WASM, loaded on first use: ~40 MB, never needed by text-only projects). */
export type SmtResult =
  | { status: 'sat'; witness: { label: string; value: string }[] }
  | { status: 'unsat' }
  | { status: 'unknown'; reason: string }

const make = () => import('z3-solver').then((m) => m.init()).then((m) => m.Context('main'))
let z3p: ReturnType<typeof make> | null = null
const z3 = () => (z3p ??= make())

/** A z3 model value as plain text: `(/ 1.0 2.0)` → 0.5, `(- 3.0)` → -3, `4.0` → 4. */
function modelValue(raw: string): string {
  const t = raw.replace(/\s+/g, ' ').trim()
  const num = (x: string): number | null => { const m = /^\(- ([\d.]+)\)$/.exec(x); return m ? -Number(m[1]) : /^[\d.]+$/.test(x) ? Number(x) : null }
  const d = /^\(\/ (.+?) ([\d.]+)\)$/.exec(t)
  const n = d ? (num(d[1]) ?? NaN) / Number(d[2]) : num(t)
  return n === null || Number.isNaN(n) ? t : String(n)
}

/** Whether the conjunction of `parts` can hold in some state (with `instances` instances per many-entity). `unsat` is a proof: no state satisfies it. */
export async function satisfiable(p: Project, parts: SmtPart[], opts: { instances?: number; timeoutMs?: number } = {}): Promise<SmtResult> {
  let low: Lowered
  try { low = lower(p, parts, opts) } catch (e) { if (e instanceof Unsupported) return { status: 'unknown', reason: e.message }; throw e }
  const ctx = await z3()
  const s = new ctx.Solver()
  s.set('timeout', opts.timeoutMs ?? 5000)
  try { s.fromString(low.smt) } catch (e) { return { status: 'unknown', reason: `solver rejected the problem: ${(e as Error).message}` } }
  const r = await s.check()
  if (r === 'unsat') return { status: 'unsat' }
  if (r !== 'sat') return { status: 'unknown', reason: 'solver gave up (timeout or too hard)' }
  const m = s.model(), byName = new Map(low.lanes.map((l) => [l.smt, l]))
  const witness = m.decls().flatMap((d) => {
    const lane = byName.get(`|${d.name().toString().replace(/^\|/, '').replace(/\|$/, '')}|`)
    if (!lane || lane.id === null) return []
    return [{ label: lane.label, value: lane.decode(modelValue(String(m.get(d)))) }]
  })
  return { status: 'sat', witness }
}
