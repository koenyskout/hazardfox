


const RANGE_OPS: readonly ConditionOp[] = ['=', '≠', '<', '≤', '>', '≥', 'between', 'not between']
const ENUM_OPS: readonly ConditionOp[] = ['=', '≠', 'in', 'not in']
const ORDERED_ENUM_OPS: readonly ConditionOp[] = ['=', '≠', '<', '≤', '>', '≥', 'in', 'not in']
/** Operators as they read in a sentence. */
export const OP_LABELS: Record<ConditionOp, string> = { '=': 'is', '≠': 'is not', in: 'is one of', 'not in': 'is not one of', '<': 'is less than', '≤': 'is at most', '>': 'is greater than', '≥': 'is at least', between: 'is between', 'not between': 'is not between' }
export const isRangeOp = (op: ConditionOp) => op === 'between' || op === 'not between'
export const isSetOp = (op: ConditionOp) => op === 'in' || op === 'not in'

/** Operators that make sense for the variable's type. */
export const opsFor = (v: TypeSpec | undefined): readonly ConditionOp[] => (v?.type === 'range' ? RANGE_OPS : v?.type === 'boolean' ? ['=', '≠'] : v?.type === 'symbolic' ? symbolicOps(v) : v?.ordered ? ORDERED_ENUM_OPS : ENUM_OPS)

/** Symbolic properties made consistent: monotonic / sequential imply ordered. */
export const normSym = (t: Partial<SymbolicType>): SymbolicType => {
  const monotonic = !!t.monotonic, sequential = !!t.sequential, ordered = !!t.ordered || monotonic || sequential, unique = !!t.unique
  return { ordered, unique, monotonic, sequential }
}
export const SYMBOLIC_DEFAULT: SymbolicType = { ordered: false, unique: false, monotonic: false, sequential: false }
export const symProps = (v: Partial<SymbolicType>): SymbolicType => normSym({ ...SYMBOLIC_DEFAULT, ...v })
/** Operators of a symbolic type: = / ≠, plus the order operators when ordered. */
const symbolicOps = (v: TypeSpec): readonly ConditionOp[] => (v.ordered ? ['=', '≠', '<', '≤', '>', '≥'] : ['=', '≠'])
const NATURAL = new Intl.Collator(undefined, { numeric: true })
/** Order of two symbolic constants: natural order of the symbols (t2 < t10). */
export const compareSymbols = (a: string, b: string) => NATURAL.compare(a, b)
const SYM = /^(.*?)(\d+)$/
/** A symbol that sorts after `s` (t3 → t4). */
export const symbolAfter = (s: string) => { const m = SYM.exec(s); return m ? m[1] + (Number(m[2]) + 1) : s + '1' }
/** A symbol that sorts before `s` (t3 → t2; '' when there is none to name). */
export const symbolBefore = (s: string) => { const m = SYM.exec(s); return m && Number(m[2]) > 0 ? m[1] + (Number(m[2]) - 1) : '' }

/** Values a condition on this variable may compare with, or null when free numeric input. */
export const valuesOf = (v: TypeSpec | undefined): string[] | null => (v?.type === 'boolean' ? ['true', 'false'] : v?.type === 'range' || v?.type === 'symbolic' ? null : v?.states ?? [])

const num = (n: number) => String(n)

/** "running | stopped", "true | false" or "0–100 %". */
export function describeStates(v: TypeSpec): string {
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
export function stepOf(v: TypeSpec): number {
  if (v.min === null || v.max === null) return 1
  const span = v.max - v.min
  if (Number.isInteger(v.min) && Number.isInteger(v.max) && span >= 20) return 1
  return 10 ** Math.floor(Math.log10(span / 100 || 1))
}

/** Problem with a comparison's value for the variable's type, or null. */
export function comparisonError(v: TypeSpec, c: Comparison): string | null {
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
export function holds(v: TypeSpec, c: Comparison, value: string | undefined): boolean | null {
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

/** The value type shared by variables, control-action parameters and struct fields: enum `states`, boolean, range (`min`/`max`/`unit`) or symbolic; optionally following a named range / enum type. */
export interface TypeSpec {
  type: VariableType; states: string[]; unit: string; min: number | null; max: number | null; rangeType: string; enumType: string
  /** symbolic: values are opaque symbolic constants ("t1", "id7"); every symbolic type supports = / ≠, `ordered` also < ≤ > ≥ (natural order of the symbols). enum: `ordered` = the order of `states` ranks the values (s < m < l) */
  ordered: boolean
  /** symbolic, more properties: every new value differs from all earlier ones / never decreases / each change is to the successor (implies ordered) */
  unique: boolean
  monotonic: boolean
  sequential: boolean
  /** Name of the project's `symbolicTypes` entry that `ordered` / `unique` / … follow ('' = own properties) */
  symbolicType: string
}

/** A comparison with a constant: `state` is the compared value, `to` the upper bound of `between`, `set` the states of `in` / `not in`. */
export interface Comparison { op: ConditionOp; state: string; to?: string; set?: string[] }

export const CONDITION_OPS = ['=', '≠', 'in', 'not in', '<', '≤', '>', '≥', 'between', 'not between'] as const

export type ConditionOp = (typeof CONDITION_OPS)[number]

/** A reusable numeric type: bounds and unit shared by every variable that uses it. */
export interface RangeType { min: number | null; max: number | null; unit: string }

/** A reusable opaque type (Timestamp: ordered; ID: no properties): properties shared by every symbolic variable that uses it. */
/** A reusable list of states; `ordered`: the list order is the order of the values (first = lowest), so conditions may compare them with < ≤ > ≥. */
export interface EnumType { states: string[]; ordered: boolean }

export interface SymbolicType { ordered: boolean; unique?: boolean; monotonic?: boolean; sequential?: boolean }

/** A field of a struct type: a name and a variable type, optionally sharing a named range / enum type. */
export interface StructField extends TypeSpec { name: string; /** name of another struct type this field is an instance of ('' = plain field) */ structType?: string }

/** A reusable composite (e.g. Position: x, y): applying it to an owner creates one world variable per field, titled "<name>.<field>". */
export interface StructType { fields: StructField[] }

export const VARIABLE_TYPES = ['enum', 'boolean', 'range', 'symbolic'] as const

export type VariableType = (typeof VARIABLE_TYPES)[number]

export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = { enum: 'Enumeration (named states)', boolean: 'Boolean (true / false)', range: 'Numeric range', symbolic: 'Symbolic (opaque values)' }

declare module '../base/ids' {
  interface ProjectData {
    /** Named numeric types (min / max / unit) that range variables can share. */
    rangeTypes?: Record<string, RangeType>
    /** Named reusable state lists for enum variables */
    enumTypes?: Record<string, EnumType>
    /** Named opaque types (ordered / unique / …) for symbolic variables */
    symbolicTypes?: Record<string, SymbolicType>
    /** Named composite types that can be applied to entities and relationships */
    structTypes?: Record<string, StructType>
  }
}
