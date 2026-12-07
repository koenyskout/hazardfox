import type { SmtBackend } from './smtBackend'

/** z3 (WASM, loaded on first use: ~40 MB, never needed by text-only projects). */

/** z3 cannot start without cross-origin isolation (SharedArrayBuffer): the page must be served with COOP/COEP headers, or through `public/coi-serviceworker.js`. */
const UNAVAILABLE = 'the solver needs a cross-origin isolated page: reload once (the service worker enables it), or serve the app with COOP/COEP headers'
class SolverUnavailable extends Error {}

const loadScript = (src: string) => new Promise<void>((res, rej) => {
  const s = document.createElement('script')
  s.src = src; s.onload = () => res(); s.onerror = () => rej(new SolverUnavailable('could not load the solver'))
  document.head.append(s)
})
async function make() {
  if (typeof window === 'undefined') return (await import('z3-solver')).init().then((m) => m.Context('main'))
  if (!window.crossOriginIsolated) throw new SolverUnavailable(UNAVAILABLE)
  // browser build: the classic script defines `initZ3`, the wasm is fetched next to it
  const [js, wasm] = await Promise.all([import('z3-solver/build/z3-built.js?url'), import('z3-solver/build/z3-built.wasm?url')])
  await loadScript(js.default)
  const { init } = await import('z3-solver/build/browser.js')
  const m = await init({ locateFile: (f: string) => (f.endsWith('.wasm') ? wasm.default : new URL(f, new URL(js.default, location.href)).href) })
  return m.Context('main')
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

export const z3Backend: SmtBackend = {
  available: () => typeof window === 'undefined' || window.crossOriginIsolated,
  warmUp() { if (this.available()) void z3().catch(() => {}) },
  interrupt() { void z3p?.then((c) => c.interrupt()).catch(() => {}) },
  async check(smt, { timeoutMs }) {
    let ctx: Awaited<ReturnType<typeof z3>>
    try { ctx = await z3() } catch (e) { if (e instanceof SolverUnavailable) return { status: 'unknown', reason: e.message }; throw e }
    const s = new ctx.Solver()
    s.set('timeout', timeoutMs)
    try { s.fromString(smt) } catch (e) { return { status: 'unknown', reason: `solver rejected the problem: ${(e as Error).message}` } }
    const r = await s.check()
    if (r === 'unsat') return { status: 'unsat' }
    if (r !== 'sat') return { status: 'unknown', reason: 'solver gave up (timeout or too hard)' }
    const m = s.model()
    return { status: 'sat', model: m.decls().map((d) => ({ name: d.name().toString().replace(/^\|/, '').replace(/\|$/, ''), raw: String(m.get(d)), value: modelValue(String(m.get(d))) })) }
  },
}
