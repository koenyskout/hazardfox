import { describe, expect, it } from 'vitest'
import { projectBuilder } from '../examples/build'
import { is, some } from '../core/expr'
import { checkCondition } from './smtIssues'

describe('examples use the rule\'s names', () => {
  it('names the instance after its binder, and prefers examples where an if-premise holds', async () => {
    const b = projectBuilder()
    const door = b.add('entity', { title: 'Door', many: true })
    const pos = b.add('variable', { layer: 'domain', parent: door, title: 'position', type: 'enum', states: ['open', 'closed'] })
    const lit = b.add('variable', { layer: 'domain', parent: door, title: 'lit', type: 'boolean' })
    const p = b.project
    const r = await checkCondition(p, some('burglar', door, is(pos, 'open', 'burglar')))
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.diagram.boxes.map((x) => x.head)).toContain('burglar : Door')
    const imp = { k: 'imp', a: is(lit, 'true', 'x'), b: is(pos, 'open', 'x') }
    const q = await checkCondition(p, some('x', door, imp as never))
    expect(q.status).toBe('sat')
    const top = await checkCondition(p, { k: 'imp', a: some('x', door, is(lit, 'true', 'x')), b: some('y', door, is(pos, 'open', 'y')) } as never)
    expect(top.status === 'sat' && top.example.some((e) => e.label.startsWith('lit') && e.value === 'true')).toBe(true)
  })
})
