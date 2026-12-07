/** The solver the feasibility checks run on: SMT-LIB text in, a verdict and (when satisfiable) the model out. The checks know only this interface; `z3Backend.ts` implements it and is the default. */
export type SmtVerdict =
  | { status: 'unsat' }
  | { status: 'unknown'; reason: string }
  /** `model`: one entry per declared constant, `raw` as the solver prints it (usable in assertions), `value` as plain text (`(/ 1.0 2.0)` → 0.5). */
  | { status: 'sat'; model: { name: string; raw: string; value: string }[] }

export interface SmtBackend {
  /** Whether the solver can start here. */
  available(): boolean
  /** Start loading in the background so the first check does not wait. Never throws. */
  warmUp(): void
  /** Abort the check in progress (it then reports `unknown`). */
  interrupt(): void
  /** Check the satisfiability of an SMT-LIB problem. */
  check(smt: string, opts: { timeoutMs: number }): Promise<SmtVerdict>
}

let custom: SmtBackend | null = null
/** Use another solver (tests, other engines); `null` restores the default. */
export const setSmtBackend = (b: SmtBackend | null) => void (custom = b)
export const customBackend = () => custom
