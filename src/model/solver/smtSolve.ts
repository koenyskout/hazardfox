import { lower, Unsupported, type Lowered, type SmtPart } from './smt'
import type { ItemOf, Project } from '../core/types'

/** Runs SMT-LIB from `smt.ts` on z3 (WASM, loaded on first use: ~40 MB, never needed by text-only projects). */
export type SmtResult =
  | { status: 'sat'; witness: { label: string; value: string; id?: string; names?: string[]; part?: { entity: string; a: string; b: string } }[]; /** an SMT assertion excluding this state's values of the variables in `opts.blockOn` (to ask for another example) */ block: string }
  | { status: 'unsat' }
  | { status: 'unknown'; reason: string }

/** z3 cannot start without cross-origin isolation (SharedArrayBuffer): the page must be served with COOP/COEP headers, or through `public/coi-serviceworker.js`. */
class SolverUnavailable extends Error {}

const loadScript = (src: string) => new Promise<void>((res, rej) => {
  const s = document.createElement('script')
  s.src = src; s.onload = () => res(); s.onerror = () => rej(new SolverUnavailable('could not load the solver'))
  document.head.append(s)
})
async function make() {
  if (typeof window === 'undefined') return (await import('z3-solver')).init().then((m) => m.Context('main'))
  if (!window.crossOriginIsolated) throw new SolverUnavailable('the solver needs a cross-origin isolated page: reload once (the service worker enables it), or serve the app with COOP/COEP headers')
  // browser build: the classic script defines `initZ3`, the wasm is fetched next to it
  const [js, wasm] = await Promise.all([import('z3-solver/build/z3-built.js?url'), import('z3-solver/build/z3-built.wasm?url')])
  await loadScript(js.default)
  const { init } = await import('z3-solver/build/browser.js')
  const m = await init({ locateFile: (f: string) => (f.endsWith('.wasm') ? wasm.default : new URL(f, new URL(js.default, location.href)).href) })
  return m.Context('main')
}
let z3p: ReturnType<typeof make> | null = null
const z3 = () => (z3p ??= make().catch((e) => { z3p = null; throw e }))
/** Aborts the check in progress (it then reports `unknown`). */
export const interruptSolver = () => { void z3p?.then((c) => c.interrupt()).catch(() => {}) }

/** Whether the solver can start here (Node, or an isolated page). */
export const solverAvailable = () => typeof window === 'undefined' || window.crossOriginIsolated

/** Start loading z3 in the background (download, compile) so the first check does not wait for it. Never throws. */
export const warmUp = () => { if (solverAvailable()) void z3().catch(() => {}) }

/** A z3 model value as plain text: `(/ 1.0 2.0)` → 0.5, `(- 3.0)` → -3, `4.0` → 4. */
function modelValue(raw: string): string {
  const t = raw.replace(/\s+/g, ' ').trim()
  const num = (x: string): number | null => { const m = /^\(- ([\d.]+)\)$/.exec(x); return m ? -Number(m[1]) : /^[\d.]+$/.test(x) ? Number(x) : null }
  const d = /^\(\/ (.+?) ([\d.]+)\)$/.exec(t)
  const n = d ? (num(d[1]) ?? NaN) / Number(d[2]) : num(t)
  return n === null || Number.isNaN(n) ? t : String(n)
}

/** Whether the conjunction of `parts` can hold in some state (with `instances` instances per many-entity). `unsat` is a proof: no state satisfies it. */
export async function satisfiable(p: Project, parts: SmtPart[], opts: { instances?: number; timeoutMs?: number; frame?: ItemOf<'operation'>; frames?: { op: ItemOf<'operation'>; step: number }[]; laws?: boolean; partOf?: boolean; avoid?: string[]; blockOn?: Set<string> } = {}): Promise<SmtResult> {
  let low: Lowered
  try { low = lower(p, parts, opts) } catch (e) { if (e instanceof Unsupported) return { status: 'unknown', reason: e.message }; throw e }
  let ctx: Awaited<ReturnType<typeof z3>>
  try { ctx = await z3() } catch (e) { if (e instanceof SolverUnavailable) return { status: 'unknown', reason: e.message }; throw e }
  const s = new ctx.Solver()
  s.set('timeout', opts.timeoutMs ?? 5000)
  try { s.fromString(low.smt + (opts.avoid ?? []).map((c) => `\n(assert ${c})`).join('')) } catch (e) { return { status: 'unknown', reason: `solver rejected the problem: ${(e as Error).message}` } }
  const r = await s.check()
  if (r === 'unsat') return { status: 'unsat' }
  if (r !== 'sat') return { status: 'unknown', reason: 'solver gave up (timeout or too hard)' }
  const m = s.model(), byName = new Map(low.lanes.map((l) => [l.smt, l]))
  const witness = m.decls().flatMap((d): Extract<SmtResult, { status: 'sat' }>['witness'] => {
    const lane = byName.get(`|${d.name().toString().replace(/^\|/, '').replace(/\|$/, '')}|`)
    if (lane?.part) return [{ label: lane.label, value: String(m.get(d)), part: lane.part }]
    if (!lane || lane.id === null) return []
    return [{ label: lane.label, id: lane.id, names: lane.names, value: lane.decode(modelValue(String(m.get(d)))) }]
  })
  const eqs = m.decls().flatMap((d) => {
    const lane = byName.get(`|${d.name().toString().replace(/^\|/, '').replace(/\|$/, '')}|`)
    return lane && (lane.part ? opts.partOf : lane.id !== null && opts.blockOn?.has(lane.id!)) ? [`(= ${lane.smt} ${String(m.get(d))})`] : []
  })
  return { status: 'sat', witness, block: eqs.length ? `(not (and ${eqs.join(' ')}))` : 'false' }
}
