import { afterEach, describe, expect, it } from 'vitest'
import { emptyProject } from '../project/create'
import { satisfiable } from './satisfiable'
import { type SmtBackend, setSmtBackend } from './smtBackend'

const stub = (verdict: Awaited<ReturnType<SmtBackend['check']>>, seen: string[] = []): SmtBackend => ({
  available: () => true, warmUp: () => {}, interrupt: () => {},
  check: async (smt) => { seen.push(smt); return verdict },
})

describe('SMT backend', () => {
  afterEach(() => setSmtBackend(null))
  it('checks run on the injected backend, with the lowered problem', async () => {
    const seen: string[] = []
    setSmtBackend(stub({ status: 'unsat' }, seen))
    expect((await satisfiable(emptyProject(), [])).status).toBe('unsat')
    expect(seen).toHaveLength(1)
    expect(typeof seen[0]).toBe('string')
  })
  it('passes an unknown verdict through, and a model without known constants gives an empty witness', async () => {
    setSmtBackend(stub({ status: 'unknown', reason: 'no idea' }))
    expect(await satisfiable(emptyProject(), [])).toEqual({ status: 'unknown', reason: 'no idea' })
    setSmtBackend(stub({ status: 'sat', model: [{ name: 'x', raw: '1', value: '1' }] }))
    const r = await satisfiable(emptyProject(), [])
    expect(r.status === 'sat' && r.witness).toEqual([])
  })
})
