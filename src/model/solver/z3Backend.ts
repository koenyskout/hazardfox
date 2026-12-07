import type { SmtBackend, SmtVerdict } from './smtBackend'

/** z3 (WASM, loaded on first use: ~40 MB, never needed by text-only projects). Every check runs in its own z3 context that is freed when the check ends: the high-level API frees its objects only when the JS garbage collector gets to them, which it does not do under pressure from the WASM heap, so thousands of checks filled the fixed 2 GB heap (aborts, hangs, killed processes). */

/** z3 cannot start without cross-origin isolation (SharedArrayBuffer): the page must be served with COOP/COEP headers, or through `public/coi-serviceworker.js`. */
const UNAVAILABLE = 'the solver needs a cross-origin isolated page: reload once (the service worker enables it), or serve the app with COOP/COEP headers'
class SolverUnavailable extends Error {}

const loadScript = (src: string) => new Promise<void>((res, rej) => {
  const s = document.createElement('script')
  s.src = src; s.onload = () => res(); s.onerror = () => rej(new SolverUnavailable('could not load the solver'))
  document.head.append(s)
})
async function make() {
  if (typeof window === 'undefined') return (await import('z3-solver')).init().then((m) => m.Z3)
  if (!window.crossOriginIsolated) throw new SolverUnavailable(UNAVAILABLE)
  // browser build: the classic script defines `initZ3`, the wasm is fetched next to it
  const [js, wasm] = await Promise.all([import('z3-solver/build/z3-built.js?url'), import('z3-solver/build/z3-built.wasm?url')])
  await loadScript(js.default)
  const { init } = await import('z3-solver/build/browser.js')
  const m = await init({ locateFile: (f: string) => (f.endsWith('.wasm') ? wasm.default : new URL(f, new URL(js.default, location.href)).href) })
  return m.Z3
}
let z3p: ReturnType<typeof make> | null = null
const z3 = () => (z3p ??= make().catch((e) => { z3p = null; throw e }))

/** A z3 model value as plain text: `(/ 1.0 2.0)` → 0.5, `(- 3.0)` → -3, `4.0` → 4. */
function modelValue(raw: string): string {
  const t = raw.replace(/\s+/g, ' ').trim()
  const num = (x: string): number | null => { const m = /^\(- ([\d.]+)\)$/.exec(x); return m ? -Number(m[1]) : /^[\d.]+$/.test(x) ? Number(x) : null }
  const d = /^\(\/ (.+?) ([\d.]+)\)$/.exec(t)
  const n = d ? (num(d[1]) ?? NaN) / Number(d[2]) : num(t)
  return n === null || Number.isNaN(n) ? t : String(n)
}

type Z3 = Awaited<ReturnType<typeof z3>>
let running: { Z3: Z3; c: Parameters<Z3['interrupt']>[0] } | null = null
let queue: Promise<unknown> = Promise.resolve()

async function run(Z3: Z3, smt: string, timeoutMs: number): Promise<SmtVerdict> {
  const cfg = Z3.mk_config(), c = Z3.mk_context_rc(cfg)
  Z3.del_config(cfg)
  // z3 keeps only the last object it returned alive until it is referenced: take the reference before the next call
  const s = Z3.mk_solver(c)
  Z3.solver_inc_ref(c, s)
  const ps = Z3.mk_params(c)
  Z3.params_inc_ref(c, ps)
  let m: ReturnType<Z3['solver_get_model']> | null = null
  running = { Z3, c }
  try {
    Z3.params_set_uint(c, ps, Z3.mk_string_symbol(c, 'timeout'), timeoutMs)
    Z3.solver_set_params(c, s, ps)
    try { Z3.solver_from_string(c, s, smt) } catch (e) { return { status: 'unknown', reason: `solver rejected the problem: ${(e as Error).message}` } }
    const r = await Z3.solver_check(c, s)
    if (r < 0) return { status: 'unsat' }
    if (r === 0) return { status: 'unknown', reason: 'solver gave up (timeout or too hard)' }
    m = Z3.solver_get_model(c, s)
    Z3.model_inc_ref(c, m)
    const model: { name: string; raw: string; value: string }[] = []
    for (let i = 0, n = Z3.model_get_num_consts(c, m); i < n; i++) {
      const d = Z3.model_get_const_decl(c, m, i), raw = Z3.ast_to_string(c, Z3.model_get_const_interp(c, m, d))
      model.push({ name: Z3.get_symbol_string(c, Z3.get_decl_name(c, d)).replace(/^\|/, '').replace(/\|$/, ''), raw, value: modelValue(raw) })
    }
    return { status: 'sat', model }
  } finally {
    running = null
    if (m) Z3.model_dec_ref(c, m)
    Z3.params_dec_ref(c, ps); Z3.solver_dec_ref(c, s); Z3.del_context(c)
  }
}

export const z3Backend: SmtBackend = {
  available: () => typeof window === 'undefined' || window.crossOriginIsolated,
  warmUp() { if (this.available()) void z3().catch(() => {}) },
  // synchronous: `running` is set only while its context is alive (a deferred interrupt of a context freed meanwhile corrupted the heap)
  interrupt() { if (running) running.Z3.interrupt(running.c) },
  async check(smt, { timeoutMs }) {
    let Z3: Z3
    try { Z3 = await z3() } catch (e) { if (e instanceof SolverUnavailable) return { status: 'unknown', reason: e.message }; throw e }
    // one check at a time, as before (the contexts are independent, but the WASM build is single-instance)
    const result = queue.then(() => run(Z3, smt, timeoutMs))
    queue = result.catch(() => {})
    return result
  },
}
