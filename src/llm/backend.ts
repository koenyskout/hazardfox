export interface DecisionQuestion {
  type: 'noul'
  instructions: string
  criteria: { true: string; false: string }
}

/** What the review needs from a language model: a decision model (P(true) per yes/no question) and a writer. */
export interface LlmBackend {
  /** Installed models that can answer decision questions. */
  models(signal?: AbortSignal): Promise<string[]>
  decide(state: string, questions: Record<string, DecisionQuestion>, signal?: AbortSignal): Promise<Record<string, number>>
  /** Drafts text from a regular (generative) model. */
  write(system: string, user: string, signal?: AbortSignal): Promise<string>
}

let custom: LlmBackend | null = null
/** Replaces the Ollama backend (tests, other providers); null restores it. */
export const setLlmBackend = (b: LlmBackend | null) => void (custom = b)
export const customLlm = () => custom
