import { Id } from '../base/ids'

export const CMP_OPS = ['=', '≠', '<', '≤', '>', '≥'] as const

export type CmpOp = (typeof CMP_OPS)[number]

export const FNS = ['+', '−', '×', '÷', 'min', 'max', 'abs', 'prev', 'succ', 'pred', 'since', 'heldFor'] as const

export type Fn = (typeof FNS)[number]

const QUANTS = ['some', 'all', 'none'] as const

export type Quant = (typeof QUANTS)[number]

export type EventId = Id<'ca' | 'feedback' | 'operation'>

export type Expr =
  /** A number, state or symbol; its type comes from the context. `unit` marks a duration ("5 s"). */
  | { k: 'const'; v: string; unit?: TimeUnit }
  /** A variable's value; `at[i]` names the instance of the i-th end of its owner ('' = all instances alike). */
  | { k: 'var'; id: Id<'variable'>; at?: string[]; /** the value after the operation (x'), only in postconditions */ next?: boolean }
  | { k: 'name'; name: string }
  | { k: 'param'; name: string }
  | { k: 'app'; fn: Fn; args: Expr[] }
  | { k: 'cmp'; op: CmpOp; l: Expr; r: Expr }
  | { k: 'between'; e: Expr; lo: Expr; hi: Expr }
  | { k: 'in'; e: Expr; set: Expr[] }
  | { k: 'not'; e: Expr }
  | { k: 'and'; of: Expr[] }
  | { k: 'or'; of: Expr[] }
  /** if c then a else b: both branches of one type; the guard may read old or new values. */
  | { k: 'ite'; c: Expr; a: Expr; b: Expr }
  /** case on an enum value: the arm listing the state of `on` gives the result. Every state must be in exactly one arm (validated, so a state added to the enum later is flagged); all results of one type. */
  | { k: 'case'; on: Expr; arms: { vs: string[]; e: Expr }[] }
  /** if a then b (implication): holds unless a holds and b does not. */
  | { k: 'imp'; a: Expr; b: Expr }
  | { k: 'iff'; a: Expr; b: Expr }
  | { k: 'quant'; q: Quant; name: string; entity: Id<'entity'>; body: Expr }
  /** How many instances of a many entity satisfy the body: a number (unit-less). Unknown when a body is unknown or the trace names no instance. */
  | { k: 'count'; name: string; entity: Id<'entity'>; body: Expr }
  /** A call of a named condition (`Definition`): the instance names (in scope) it is applied to, one per parameter. Inlined (`unfold`) wherever the condition is evaluated or solved. */
  | { k: 'call'; def: Id<'definition'>; args: string[] }
  | { k: 'text'; text: string }
  | { k: 'event'; id: EventId }
  | { k: 'hole' }

export const TIME_UNITS = ['ms', 's', 'min', 'h'] as const

export type TimeUnit = (typeof TIME_UNITS)[number]

/** Seconds per time unit. */
export const UNIT_S: Record<TimeUnit, number> = { ms: 0.001, s: 1, min: 60, h: 3600 }

/** A duration bound: "at least" (`≥`) or "less than" (`<`) `amount` of `unit`. */
export interface TimeBound { op: '≥' | '<'; amount: string; unit: TimeUnit }

/** How a declared instance name ranges over the instances of a `many` entity (or links of a many-valued relationship): some of them (default), every one, none. Declarations nest in the order they occur in the context. */
export const QUANTIFIERS = ['some', 'all', 'none'] as const

export type Quantifier = (typeof QUANTIFIERS)[number]

/** How each quantifier reads in a sentence. */
export const QUANT_LABELS: Record<Quantifier, string> = { some: 'some', all: 'every', none: 'no' }

/** For the `default` of a switch over every variant: adding a variant to `Expr` then fails to compile here instead of being silently skipped. */
export const unreachable = (e: never): never => { throw new Error(`unhandled expression ${JSON.stringify(e)}`) }
