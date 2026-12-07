import { produce } from 'immer'
import { expect, it } from 'vitest'
import { analyzeScenario, analyzeTrace } from './analysis'
import { replay } from './traceState'
import { loadExample } from '../examples/load'
import { itemsOfKind } from '../project/tree'

const frozen = (id: string) => produce(loadExample(id), () => {})

it('a replay of frozen values is kept, and gives the state of every step', () => {
  const p = frozen('pub-train-door')
  const traced = itemsOfKind(p, 'scenario').filter((s) => s.trace.steps.length)
  expect(traced.length).toBeGreaterThan(0)
  for (const s of traced) {
    const r = replay(p, s.trace)
    expect(replay(p, s.trace)).toBe(r)
    const fresh = replay({ ...p }, s.trace)
    s.trace.steps.forEach((_, i) => expect([...r.state(i)].map(([l, v]) => [l.key, v]).sort()).toEqual([...fresh.state(i)].map(([l, v]) => [l.key, v]).sort()))
  }
})

it('findings are one list tagged by type; no steps, no findings', () => {
  const p = frozen('pub-train-door')
  const types = new Set(['rule-conflict', 'operation', 'no-instances', 'instance', 'unexplained', 'actuation', 'law', 'symbol', 'event-arg', 'no-witness', 'cause-mismatch'])
  for (const s of itemsOfKind(p, 'scenario')) for (const f of analyzeScenario(p, s)) expect(types.has(f.type)).toBe(true)
  expect(analyzeTrace(p, { lanes: [], steps: [] })).toEqual([])
})
