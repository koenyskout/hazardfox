import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// z3 (WASM, threads) needs SharedArrayBuffer: cross-origin isolation. Dev and preview send the headers; static hosting uses public/coi-serviceworker.js.
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }

export default defineConfig({
  plugins: [react()],
  base: './',
  define: { global: 'globalThis' },
  server: { headers: isolation },
  preview: { headers: isolation },
  optimizeDeps: { include: ['z3-solver/build/browser.js'] },
  test: { environment: 'node', setupFiles: ['src/model/schema/register.ts'], exclude: ['**/node_modules/**', '.claude/**'] },
})
