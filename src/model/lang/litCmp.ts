import { compareSymbols, sameSymbol } from '../types/symbolic'
import type { TypeSpec } from '../types/typeSpec'

/** The normal form of a comparison of a variable with constants (`speed > 5`, `door in {open, closed}`): what traces, drafts, diagnosis and refinement understand (see `litOf`). */
export const LIT_OPS = ['=', '≠', 'in', 'not in', '<', '≤', '>', '≥', 'between', 'not between'] as const

export type LitOp = (typeof LIT_OPS)[number]

/** `state` is the compared value, `to` the upper bound of `between`, `set` the states of `in` / `not in`. */
export interface LitCmp { op: LitOp; state: string; to?: string; set?: string[] }

/** Whether `value` satisfies the condition (null when unknown). */
export function satisfies(v: TypeSpec, c: LitCmp, value: string | undefined): boolean | null {
  if (value === undefined || value === '') return null
  if ((c.op === 'in' || c.op === 'not in')) return (c.set ?? []).includes(value) === (c.op === 'in')
  if (v.type === 'symbolic') {
    const k = compareSymbols(value, c.state, !!v.time), same = sameSymbol(value, c.state, !!v.time)
    return c.op === '=' ? same : c.op === '≠' ? !same : !v.ordered ? null : c.op === '<' ? k < 0 : c.op === '≤' ? k <= 0 : c.op === '>' ? k > 0 : c.op === '≥' ? k >= 0 : null
  }
  if (v.type !== 'range') {
    if (c.op === '=') return value === c.state
    if (c.op === '≠') return value !== c.state
    const i = v.states.indexOf(value), j = v.states.indexOf(c.state)
    if (!v.ordered || i < 0 || j < 0) return null
    return c.op === '<' ? i < j : c.op === '≤' ? i <= j : c.op === '>' ? i > j : c.op === '≥' ? i >= j : null
  }
  const x = Number(value), a = Number(c.state), b = Number(c.to)
  if (!Number.isFinite(x)) return null
  switch (c.op) {
    case '=': return x === a
    case '≠': return x !== a
    case '<': return x < a
    case '≤': return x <= a
    case '>': return x > a
    case '≥': return x >= a
    case 'between': return x >= a && x <= b
    case 'not between': return x < a || x > b
  }
  return null
}
