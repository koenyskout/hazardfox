import { afterEach, describe, expect, it, vi } from 'vitest'
import { type LlmBackend, setLlmBackend } from './backend'
import { llmFor, loadLlm } from './ollama'

describe('LLM backend', () => {
  afterEach(() => { setLlmBackend(null); vi.unstubAllGlobals() })
  it('an injected backend replaces Ollama', async () => {
    const b: LlmBackend = { models: async () => ['m'], decide: async (_s, q) => Object.fromEntries(Object.keys(q).map((k) => [k, 0.9])), write: async () => 'text' }
    setLlmBackend(b)
    expect(llmFor(loadLlm())).toBe(b)
  })
  it('Ollama asks /v1/systemone and returns P(true) per question', async () => {
    const fetchMock = vi.fn(async (_u: string) => new Response(JSON.stringify({ answers: { a: { noul: 0.25 } } })))
    vi.stubGlobal('fetch', fetchMock)
    const q = { a: { type: 'noul' as const, instructions: 'i', criteria: { true: 't', false: 'f' } } }
    expect(await llmFor(loadLlm()).decide('state', q)).toEqual({ a: 0.25 })
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('http://localhost:11434/v1/systemone')
  })
})
