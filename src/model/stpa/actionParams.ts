import { check, tyOfSpec, type TypeCtx } from '../lang/typing'
import { bareEnv, holds } from '../lang/eval'
import { say } from '../lang/text/sentence'
import { usesNames, walk } from '../expr/walk'
import { linking } from '../project/index'
import type { Id } from '../base/ids'
import { describeStates } from '../types/typeSpec'
import type { ControlAction, Param } from './controlStructure'
import type { Uca } from './uca'
import type { Project } from '../project/item'
import type { Variable } from '../domain/variable'


/** The parameter as a variable-like value (named range / enum types applied), to reuse the condition helpers. */
export function paramVar(p: Project, pa: Param): Variable {
  const r = pa.rangeType ? p.rangeTypes?.[pa.rangeType] : undefined, e = pa.enumType ? p.enumTypes?.[pa.enumType] : undefined
  const s = pa.symbolicType ? p.symbolicTypes?.[pa.symbolicType] : undefined
  return { ...pa, ...(r && pa.type === 'range' ? r : {}), ...(e && pa.type === 'enum' ? { states: e.states, ordered: e.ordered } : {}), ...(s && pa.type === 'symbolic' ? s : {}), id: '', kind: 'variable', title: pa.name } as unknown as Variable
}

export const paramOf = (ca: ControlAction | undefined, name: string): Param | undefined => ca?.params.find((x) => x.name === name)

/** What a parameter condition may mention: the control action's parameters, typed like variables. */
export const paramCtx = (p: Project, ca: ControlAction): TypeCtx => ({ p, params: Object.fromEntries(ca.params.filter((x) => x.name).map((x) => [x.name, tyOfSpec(paramVar(p, x))])) })

/** Whether the UCA's parameter condition holds for the argument values of an event (null when a parameter it mentions has no value; true for a UCA without one). */
export function argsHold(p: Project, u: Uca, args: Record<string, string> | undefined): boolean | null {
  const ca = p.items[u.ca]
  if (!u.argsWhen || ca?.kind !== 'ca') return true
  return holds(paramCtx(p, ca), u.argsWhen, bareEnv(() => undefined, { param: (n) => args?.[n] || undefined }))
}

/** The UCAs of a control action whose parameter condition mentions one of the parameters `names`. */
export const usesParams = (p: Project, ca: Id<'ca'>, names: string[]): Uca[] => linking(p, 'uca', 'ca', ca).filter((u) => u.argsWhen && usesNames(u.argsWhen, names))

/** Everything wrong with the parameter condition of a UCA: an unknown parameter, a type error, a value outside the range, anything but parameters. Unfinished parts are not reported (see `argText`). */
function argProblems(p: Project, u: Uca): string[] {
  const ca = p.items[u.ca]
  if (!u.argsWhen || ca?.kind !== 'ca') return []
  let other = false
  walk(u.argsWhen, (x) => { if (x.k === 'var' || x.k === 'name' || x.k === 'event' || x.k === 'call' || x.k === 'quant' || x.k === 'count') other = true })
  if (other) return ['a condition on parameters can mention only the parameters of the control action']
  return check(paramCtx(p, ca), u.argsWhen).filter((d) => d.msg !== 'incomplete').map((d) => d.msg)
}
/** The first problem with the parameter condition of a UCA, or null. */
export const argError = (p: Project, u: Uca): string | null => argProblems(p, u)[0] ?? null

/** "dose (0–10 mg)", "mode {auto, manual}". */
export function paramSummary(p: Project, pa: Param): string {
  const v = paramVar(p, pa)
  return v.type === 'enum' ? `${pa.name} {${v.states.join(', ')}}` : v.type === 'symbolic' ? `${pa.name} (${describeStates(v)})` : v.type === 'boolean' ? `${pa.name} (true/false)` : `${pa.name} (${v.min ?? '…'}–${v.max ?? '…'}${v.unit ? ' ' + v.unit : ''})`
}

/** The parameter condition of the UCA as text (empty when absent or invalid): "dose is greater than 5 mg". */
export function argText(p: Project, u: Uca): string {
  const ca = p.items[u.ca]
  if (!u.argsWhen || ca?.kind !== 'ca' || argProblems(p, u).length || check(paramCtx(p, ca), u.argsWhen).length) return ''
  const units = Object.fromEntries(ca.params.flatMap((x) => { const v = paramVar(p, x); return v.type === 'range' && v.unit ? [[x.name, v.unit]] : [] }))
  return say(p, u.argsWhen, true, units)
}
