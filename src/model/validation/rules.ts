import type { Id, Item, Labels } from '../base/ids'
import type { Project } from '../project/item'
import type { Expr } from '../expr/ast'

export const SEVERITIES = ['error', 'warning', 'info'] as const
export type Severity = (typeof SEVERITIES)[number]

/** The finding types: every module that reports findings declares its own (`defineRules` + `declare module` on this interface), as kinds do on `ItemKinds`. */
export interface Rules {}
export type RuleId = keyof Rules

export interface Issue {
  severity: Severity
  item: Id | null
  message: string
  /** Key into RULES: what is wrong and how to improve it */
  rule?: RuleId
  /** Other items the finding is about (e.g. the non-leaf hazard a UCA links to) */
  related?: Id[]
  /** 'ai': from the AI review (probabilistic hint) */
  source?: 'ai'
  /** A UCA that would close the gap (one-click add) */
  draft?: { ca: Id<'ca'>; hazards: Id<'hazard'>[]; when: Expr | null }
  /** A condition to add to an operation's precondition so the finding disappears (verified by the solver) */
  guard?: Expr
  /** The operation parameter the finding is about (name) */
  param?: string
}

export interface Rule { title: string; why: string; fix: string }

/** Explanation of every finding type: what the problem is, why it matters (STPA Handbook) and how to improve. */
export const RULES = {} as Record<RuleId, Rule>
export const defineRules = <T extends Record<string, Rule>>(r: T): T => { Object.assign(RULES, r); return r }

/** What a check gets: the project, its labels and a way to report. */
export interface Ctx {
  p: Project
  L: Labels
  add: (severity: Severity, item: Item | null, rule: RuleId, message: string, related?: Id[], extra?: Pick<Issue, 'param'>) => void
  /** `label title` of an item. */
  nm: (i: Item) => string
  /** Reports links from `it` to non-leaf hazards in `ids`. */
  nonLeaf: (it: Item, ids: Id[]) => void
}
export type Check = (c: Ctx) => void

const CHECKS: Check[] = []
/** Registers a check; each concept's file in this folder registers its own, `validate` runs them all. */
export const defineCheck = (f: Check) => void CHECKS.push(f)
export const checks = (): readonly Check[] => CHECKS
