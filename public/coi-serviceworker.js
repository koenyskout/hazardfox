// Service worker, two jobs. Registered from index.html.
// 1. Static hosting without server headers: adds COOP/COEP to every response so the page is cross-origin isolated (the SMT solver, z3 WASM with threads, needs it; the page reloads once).
// 2. Keeps the solver's WASM (~38 MB, content-hashed file name) in the Cache API after the first download: later visits, and other deployments of the same z3 build, read it locally. A new z3 build replaces the old copy.
const WASM_CACHE = 'hazardfox-wasm'
if (typeof window === 'undefined') {
  self.addEventListener('install', () => self.skipWaiting())
  self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
  const isolate = (res) => {
    if (res.status === 0) return res
    const h = new Headers(res.headers)
    h.set('Cross-Origin-Embedder-Policy', 'require-corp')
    h.set('Cross-Origin-Opener-Policy', 'same-origin')
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h })
  }
  const wasm = async (r) => {
    const cache = await caches.open(WASM_CACHE)
    const hit = await cache.match(r)
    if (hit) return isolate(hit)
    const res = await fetch(r)
    if (res.ok && res.status === 200) {
      for (const k of await cache.keys()) await cache.delete(k)
      await cache.put(r, res.clone())
    }
    return isolate(res)
  }
  self.addEventListener('fetch', (e) => {
    const r = e.request
    if (r.cache === 'only-if-cached' && r.mode !== 'same-origin') return
    if (r.method === 'GET' && new URL(r.url).pathname.endsWith('.wasm')) { e.respondWith(wasm(r).catch(() => fetch(r))); return }
    e.respondWith(fetch(r).then(isolate).catch((err) => { console.error(err); return Response.error() }))
  })
} else if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register(document.currentScript.src).then((reg) => {
    if (window.crossOriginIsolated) return
    reg.addEventListener('updatefound', () => location.reload())
    if (reg.active && !navigator.serviceWorker.controller) location.reload()
  }).catch((e) => console.warn('coi-serviceworker failed', e))
}
