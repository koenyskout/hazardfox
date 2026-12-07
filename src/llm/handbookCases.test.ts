import { describe, expect, it } from 'vitest'
import { BSCU, type Example, EXAMPLES, LOSSES, agrees } from './handbookCases'
import { projectBuilder } from '../model/examples/builder/build'
import { computeLabels } from '../model/project/labels'
import type { Id, Item } from '../model/base/ids'
import type { Project } from '../model/project/item'
import { CHECKS, FAIL, PASS, REVIEW_KINDS, checksFor, decisionRequest, summarise } from './review'
import { llmFor, loadLlm } from './ollama'
import { validate } from '../model/validation/validate'

export interface Built { p: Project; L: Record<Id, string>; it: Item }

/** Builds a small in-memory project around an example so the review checks see linked items like they would in a real project. */
export function buildExample(ex: Example): Built {
  const b = projectBuilder()
  const { add } = b
  const mkHazards = (titles: string[] = []) => titles.map((t) => b.hazard(t, [b.loss(LOSSES[0])]))
  let id: Id
  switch (ex.kind) {
    case 'loss':
      id = b.loss(ex.text)
      break
    case 'hazard':
      id = b.hazard(ex.text, (ex.losses ?? []).map((t) => b.loss(t)))
      break
    case 'constraint':
      id = b.constraint(ex.text, mkHazards(ex.hazards))
      break
    default: {
      const ctrl = b.node(ex.controller ?? BSCU.controller, 'controller')
      const act = b.node('Aircraft', 'process')
      const ca = b.ca(ex.action ?? BSCU.action, ctrl, act, { actuator: 'Brakes' })
      const hazards = mkHazards(ex.hazards)
      if (ex.kind === 'uca') id = b.uca(ca, ex.guide ?? 'provided', { override: ex.text, hazards, constraint: ex.constraint ?? '' })
      else if (ex.kind === 'scenario') {
        const u = ex.scenarioType === 'uca' ? b.uca(ca, 'not-provided', { override: ex.uca ?? '', hazards: mkHazards(['Deceleration is insufficient upon landing, rejected takeoff, or during taxiing']) }) : null
        id = add('scenario', { title: ex.text, scenarioType: ex.scenarioType ?? 'uca', uca: u, ca: ex.scenarioType === 'ca' ? ca : null, hazards: ex.scenarioType === 'ca' ? hazards : [], adversarial: !!ex.adversarial, threat: ex.adversarial ? ex.text : '', stride: [] })
      } else id = add(ex.kind, { title: ex.text })
    }
  }
  const p = b.project
  return { p, L: computeLabels(p), it: p.items[id] }
}

describe('handbook examples (offline)', () => {
  it('have unique ids and cover every reviewed kind except requirements', () => {
    expect(new Set(EXAMPLES.map((e) => e.id)).size).toBe(EXAMPLES.length)
    for (const k of REVIEW_KINDS.filter((k) => k !== 'requirement')) {
      expect(EXAMPLES.some((e) => e.kind === k && e.good), k).toBe(true)
      expect(EXAMPLES.some((e) => e.kind === k && !e.good), k).toBe(true)
    }
  })

  it('expected flaws are checks that exist and apply to the example', () => {
    for (const e of EXAMPLES) {
      const { it: item } = buildExample(e)
      const ids = checksFor(e.kind, item).map((c) => c.id)
      for (const f of e.flaws ?? []) expect(ids, `${e.id}: ${f}`).toContain(f)
      if (e.good) expect(e.flaws).toBeUndefined()
    }
  })

  it('build into items with linked context and a complete decision request', () => {
    for (const e of EXAMPLES) {
      const { p, L, it: item } = buildExample(e)
      expect(item.kind).toBe(e.kind)
      const { state, questions } = decisionRequest(p, L, item)
      expect(state).toContain(e.text.slice(0, 40))
      expect(Object.keys(questions).length).toBeGreaterThan(0)
      expect(validate(p).filter((i) => i.item === item.id && /dangling|missing/i.test(i.message))).toEqual([])
    }
    expect(Object.keys(CHECKS).length).toBeGreaterThan(0)
  })
})

/** Live tests are opt-in (`LIVE_LLM=1 npm test`) and need a running Ollama with the decision model; they are skipped otherwise or when it is unreachable. */
const settings = { ...loadLlm(), endpoint: process.env.OLLAMA_ENDPOINT ?? 'http://localhost:11434', model: process.env.OLLAMA_MODEL ?? 'd1' }
const live = !!process.env.LIVE_LLM && await fetch(`${settings.endpoint}/api/tags`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)

describe.skipIf(!live)('handbook examples (decision model)', () => {
  it('judges good and bad examples like the Handbook', async () => {
    const rows: Record<string, string | number>[] = []
    const tally: Record<string, { good: number; goodOk: number; bad: number; badOk: number }> = {}
    for (const e of EXAMPLES) {
      const { p, L, it: item } = buildExample(e)
      const { state, questions } = decisionRequest(p, L, item)
      const probs = await llmFor(settings).decide(state, questions)
      const ok = agrees(e, probs, PASS, FAIL)
      const t = (tally[e.kind] ??= { good: 0, goodOk: 0, bad: 0, badOk: 0 })
      if (e.good) { t.good++; if (ok) t.goodOk++ } else { t.bad++; if (ok) t.badOk++ }
      const worst = summarise(item, probs).checks.reduce((a, b) => (b.p > a.p ? b : a))
      rows.push({ kind: e.kind, id: e.id, expected: e.good ? 'good' : `bad:${(e.flaws ?? ['any']).join(',')}`, worst: `${worst.id} ${Math.round(worst.p * 100)}%`, agrees: ok ? 'yes' : 'NO' })
    }
    console.table(rows)
    console.table(tally)
    // Thresholds are deliberately loose: the model is probabilistic and some Handbook mistakes are subtle. Raise them as the checks improve.
    const sum = Object.values(tally).reduce((a, t) => ({ good: a.good + t.good, goodOk: a.goodOk + t.goodOk, bad: a.bad + t.bad, badOk: a.badOk + t.badOk }), { good: 0, goodOk: 0, bad: 0, badOk: 0 })
    expect(sum.goodOk / sum.good, 'good examples not flagged').toBeGreaterThanOrEqual(0.9)
    expect(sum.badOk / sum.bad, 'bad examples flagged on the expected check').toBeGreaterThanOrEqual(0.7)
  }, 600_000)
})
