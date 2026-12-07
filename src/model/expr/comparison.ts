/** A comparison with a constant: `state` is the compared value, `to` the upper bound of `between`, `set` the states of `in` / `not in`. */
export interface Comparison { op: ConditionOp; state: string; to?: string; set?: string[] }

export const CONDITION_OPS = ['=', '≠', 'in', 'not in', '<', '≤', '>', '≥', 'between', 'not between'] as const

export type ConditionOp = (typeof CONDITION_OPS)[number]
