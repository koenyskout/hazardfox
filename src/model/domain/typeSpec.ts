import type { Comparison, ConditionOp, SymbolicType, TypeSpec, Variable } from './types'

const RANGE_OPS: readonly ConditionOp[] = ['=', '≠', '<', '≤', '>', '≥', 'between', 'not between']
const ENUM_OPS: readonly ConditionOp[] = ['=', '≠', 'in', 'not in']
const ORDERED_ENUM_OPS: readonly ConditionOp[] = ['=', '≠', '<', '≤', '>', '≥', 'in', 'not in']
/** Operators as they read in a sentence. */
export const OP_LABELS: Record<ConditionOp, string> = { '=': 'is', '≠': 'is not', in: 'is one of', 'not in': 'is not one of', '<': 'is less than', '≤': 'is at most', '>': 'is greater than', '≥': 'is at least', between: 'is between', 'not between': 'is not between' }
export const isRangeOp = (op: ConditionOp) => op === 'between' || op === 'not between'
export const isSetOp = (op: ConditionOp) => op === 'in' || op === 'not in'

/** Operators that make sense for the variable's type. */
export const opsFor = (v: Variable | undefined): readonly ConditionOp[] => (v?.type === 'range' ? RANGE_OPS : v?.type === 'boolean' ? ['=', '≠'] : v?.type === 'symbolic' ? symbolicOps(v) : v?.ordered ? ORDERED_ENUM_OPS : ENUM_OPS)

/** Symbolic properties made consistent: monotonic / sequential imply ordered. */
export const normSym = (t: Partial<SymbolicType>): SymbolicType => {
  const monotonic = !!t.monotonic, sequential = !!t.sequential, ordered = !!t.ordered || monotonic || sequential, unique = !!t.unique
  return { ordered, unique, monotonic, sequential }
}
export const SYMBOLIC_DEFAULT: SymbolicType = { ordered: false, unique: false, monotonic: false, sequential: false }
export const symProps = (v: Partial<SymbolicType>): SymbolicType => normSym({ ...SYMBOLIC_DEFAULT, ...v })
/** Operators of a symbolic type: = / ≠, plus the order operators when ordered. */
const symbolicOps = (v: Variable): readonly ConditionOp[] => (v.ordered ? ['=', '≠', '<', '≤', '>', '≥'] : ['=', '≠'])
const NATURAL = new Intl.Collator(undefined, { numeric: true })
/** Order of two symbolic constants: natural order of the symbols (t2 < t10). */
export const compareSymbols = (a: string, b: string) => NATURAL.compare(a, b)
const SYM = /^(.*?)(\d+)$/
/** A symbol that sorts after `s` (t3 → t4). */
export const symbolAfter = (s: string) => { const m = SYM.exec(s); return m ? m[1] + (Number(m[2]) + 1) : s + '1' }
/** A symbol that sorts before `s` (t3 → t2; '' when there is none to name). */
export const symbolBefore = (s: string) => { const m = SYM.exec(s); return m && Number(m[2]) > 0 ? m[1] + (Number(m[2]) - 1) : '' }

/** Values a condition on this variable may compare with, or null when free numeric input. */
export const valuesOf = (v: Variable | undefined): string[] | null => (v?.type === 'boolean' ? ['true', 'false'] : v?.type === 'range' || v?.type === 'symbolic' ? null : v?.states ?? [])

const num = (n: number) => String(n)

/** "running | stopped", "true | false" or "0–100 %". */
export function describeStates(v: Variable): string {
  if (v.type === 'boolean') return 'true | false'
  if (v.type === 'symbolic') return `${v.symbolicType || 'symbolic'} (${[v.ordered && 'ordered', v.unique && 'unique', v.monotonic && 'monotonic', v.sequential && 'sequential'].filter(Boolean).join(', ')})`
  if (v.type !== 'range') return v.ordered ? v.states.join(' < ') : v.states.join(' | ')
  const u = v.unit ? ' ' + v.unit : ''
  if (v.min !== null && v.max !== null) return `${num(v.min)}–${num(v.max)}${u}`
  if (v.min !== null) return `≥ ${num(v.min)}${u}`
  if (v.max !== null) return `≤ ${num(v.max)}${u}`
  return v.unit ? `number (${v.unit})` : 'number'
}

/** Step for number inputs and sliders: 1 for integer bounds, else a power of ten giving about 100 steps. */
export function stepOf(v: Variable): number {
  if (v.min === null || v.max === null) return 1
  const span = v.max - v.min
  if (Number.isInteger(v.min) && Number.isInteger(v.max) && span >= 20) return 1
  return 10 ** Math.floor(Math.log10(span / 100 || 1))
}

/** Problem with a comparison's value for the variable's type, or null. */
export function comparisonError(v: Variable, c: Comparison): string | null {
  if (!opsFor(v).includes(c.op)) return `operator ${c.op} does not apply to ${v.type} variables`
  if (v.type === 'symbolic') return c.state.trim() === '' ? 'a symbol is required' : null
  const vals = valuesOf(v)
  if (isSetOp(c.op)) { const bad = (c.set ?? []).find((x) => !vals?.includes(x)); return bad === undefined ? null : `"${bad}" is not one of ${(vals ?? []).join(', ')}` }
  if (vals) return !vals.length || vals.includes(c.state) ? null : `"${c.state}" is not one of ${vals.join(', ')}`
  const bad = [c.state, ...(isRangeOp(c.op) ? [c.to ?? ''] : [])].find((x) => x.trim() === '' || !Number.isFinite(Number(x)))
  if (bad !== undefined) return `"${bad}" is not a number`
  if (isRangeOp(c.op) && Number(c.state) > Number(c.to)) return 'lower bound exceeds upper bound'
  const out = [c.state, ...(isRangeOp(c.op) ? [c.to ?? ''] : [])].find((x) => (v.min !== null && Number(x) < v.min) || (v.max !== null && Number(x) > v.max))
  if (out !== undefined) return `${out} is outside the range ${describeStates(v)}`
  return null
}

/** Whether `value` satisfies the condition (null when unknown). */
export function holds(v: Variable, c: Comparison, value: string | undefined): boolean | null {
  if (value === undefined || value === '') return null
  if (isSetOp(c.op)) return (c.set ?? []).includes(value) === (c.op === 'in')
  if (v.type === 'symbolic') {
    const k = compareSymbols(value, c.state)
    return c.op === '=' ? value === c.state : c.op === '≠' ? value !== c.state : !v.ordered ? null : c.op === '<' ? k < 0 : c.op === '≤' ? k <= 0 : c.op === '>' ? k > 0 : c.op === '≥' ? k >= 0 : null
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

/** A value type with its defaults: an enum without states; `over` overrides. */
export const typeSpec = (over: Partial<TypeSpec> = {}): TypeSpec => ({ type: 'enum', states: [], unit: '', min: null, max: null, rangeType: '', enumType: '', ordered: false, unique: false, monotonic: false, sequential: false, symbolicType: '', ...over })

