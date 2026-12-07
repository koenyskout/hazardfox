import { describe, expect, it } from 'vitest'
import { loadExample } from '../examples/examples'
import { diagnose } from './diagnosis'
import { itemsOfKind } from '../project/tree'
import type { Scenario } from '../stpa/types'
import { Lane, stateOf, stateRecord } from '../trace/lane'



const rename = (s: Scenario, map: Record<string, string>): Scenario => {
  const sub = (k: string) => k.replace(/@(.*)$/, (_, n: string) => '@' + n.split('|').map((x) => map[x] ?? x).join('|'))
  const t = s.trace!
  return { ...s, trace: { ...t, lanes: t.lanes.map((l) => Lane.parse(sub(l.key))), steps: t.steps.map((st) => ({ ...st, values: stateOf(Object.fromEntries(Object.entries(stateRecord(st.values)).map(([k, v]) => [sub(k), v]))) })), instances: t.instances && Object.fromEntries(Object.entries(t.instances).map(([e, ns]) => [e, ns.map((n) => map[n] ?? n)])) } }
}

describe('diagnose resolves instances by binding', () => {
  it('is unchanged when trace instances are renamed', () => {
    const p = loadExample('alarm')
    let checked = 0
    for (const s of itemsOfKind(p, 'scenario')) {
      if (!s.trace) continue
      const names = new Set(s.trace.lanes.flatMap((l) => (l.kind === 'var' ? l.named : [])))
      if (!names.size) continue
      const map = Object.fromEntries([...names].map((n, i) => [n, `inst_${i}_${n}`]))
      const q = rename(s, map)
      expect([s.title, diagnose(p, q)?.cause]).toEqual([s.title, diagnose(p, s)?.cause])
      checked++
    }
    expect(checked).toBeGreaterThan(0)
  })
})


