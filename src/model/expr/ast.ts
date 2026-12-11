import { hasTrait, type Id, type KindsWith } from '../base/ids'
import type { TimeUnit } from './time'

export const CMP_OPS = ['=', '≠', '<', '≤', '>', '≥'] as const

export type CmpOp = (typeof CMP_OPS)[number]

export const FNS = ['+', '−', '×', '÷', 'min', 'max', 'abs', 'prev', 'succ', 'pred', 'since', 'heldFor', 'period', 'start', 'end', 'contains', 'overlaps', 'before', 'after', 'size', 'including', 'excluding'] as const

export type Fn = (typeof FNS)[number]

declare module '../base/ids' { interface Traits { /** can happen in a trace: a control action, feedback, other information or an operation; conditions refer to it (`since`), trace steps record it */ event: true } }
export type EventKind = KindsWith<'event'>
/** The id of an item with the `event` trait. */
export type EventId = Id<EventKind>
export const isEventItem = (i: { kind: string } | undefined | null): boolean => hasTrait(i, 'event')

export type Expr =
  /** A number, state or symbol; its type comes from the context. `unit` marks a duration ("5 s"). */
  | { k: 'const'; v: string; unit?: TimeUnit }
  /** A variable's value; `at[i]` names the instance of the i-th end of its owner (every many end is named; '' only for an end with a single instance). */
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
  | { k: 'quant'; q: Quantifier; name: string; entity: Id<'entity'>; body: Expr }
  /** How many instances of a many entity satisfy the body: a number (unit-less). Unknown when a body is unknown or the trace names no instance. */
  | { k: 'count'; name: string; entity: Id<'entity'>; body: Expr }
  /** Whether the instance bound to `name` exists (now, or with `next` after the operation) as an instance of `entity`: `o in Order`. For a permanent entity it is the instance's sort; for a created one also whether it has been created and not deleted. A postcondition row `not o in Order'` deletes it (`delete o`). */
  | { k: 'member'; name: string; entity: Id<'entity'>; next?: boolean }
  /** A call of a named condition (`Definition`): the instance names (in scope) it is applied to, one per parameter. Inlined (`unfold`) wherever the condition is evaluated or solved. */
  | { k: 'call'; def: Id<'definition'>; args: string[] }
  | { k: 'text'; text: string }
  | { k: 'event'; id: EventId }
  | { k: 'hole' }

/** How a declared instance name ranges over the instances of a `many` entity (or links of a many-valued relationship): some of them (default), every one, none. Declarations nest in the order they occur in the context. */
export const QUANTIFIERS = ['some', 'all', 'none'] as const

export type Quantifier = (typeof QUANTIFIERS)[number]

/** How each quantifier reads in a sentence. */
export const QUANT_LABELS: Record<Quantifier, string> = { some: 'some', all: 'every', none: 'no' }

/** For the `default` of a switch over every variant: adding a variant to `Expr` then fails to compile here instead of being silently skipped. */
export const unreachable = (e: never): never => { throw new Error(`unhandled expression ${JSON.stringify(e)}`) }
