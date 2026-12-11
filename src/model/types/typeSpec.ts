/** What a value type is: the type shared by variables, control-action parameters and struct fields, the named types it may follow, and how to list and describe its values. */

/** Values a condition on this variable may compare with, or null when free numeric input. */
export const valuesOf = (v: TypeSpec | undefined): string[] | null => (v?.type === 'boolean' ? ['true', 'false'] : v?.type === 'range' || v?.type === 'symbolic' || v?.type === 'period' || v?.type === 'set' || v?.type === 'instance' ? null : v?.states ?? [])

const num = (n: number) => String(n)

/** "running | stopped", "true | false" or "0–100 %". */
export function describeStates(v: TypeSpec): string {
  if (v.type === 'boolean') return 'true | false'
  if (v.type === 'symbolic') return `${v.symbolicType || 'symbolic'} (${[v.ordered && 'ordered', v.unique && 'unique', v.monotonic && 'monotonic', v.sequential && 'sequential', v.time && 'time'].filter(Boolean).join(', ')})`
  if (v.type === 'period') return `period of ${v.symbolicType || 'timestamps'}`
  if (v.type === 'set') return `set of ${v.enumType || `{${v.states.join(', ')}}`}`
  if (v.type === 'instance') return 'an instance'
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

/** A value type with its defaults: an enum without states; `over` overrides. */
export const typeSpec = (over: Partial<TypeSpec> = {}): TypeSpec => ({ type: 'enum', states: [], unit: '', min: null, max: null, rangeType: '', enumType: '', ordered: false, unique: false, monotonic: false, sequential: false, time: false, symbolicType: '', instanceOf: '', ...over })

/** The value type shared by variables, control-action parameters and struct fields: enum `states`, boolean, range (`min`/`max`/`unit`) or symbolic; optionally following a named range / enum type. */
export interface TypeSpec {
  type: VariableType; states: string[]; unit: string; min: number | null; max: number | null; rangeType: string; enumType: string
  /** symbolic: values are opaque symbolic constants ("t1", "id7"); every symbolic type supports = / ≠, `ordered` also < ≤ > ≥ (natural order of the symbols). enum: `ordered` = the order of `states` ranks the values (s < m < l) */
  ordered: boolean
  /** symbolic, more properties: every new value differs from all earlier ones / never decreases / each change is to the successor (implies ordered) */
  unique: boolean
  monotonic: boolean
  sequential: boolean
  /** symbolic: the values are points in time ("600", "10:05", "2026-12-10T10:05"; implies ordered), so subtracting two gives a duration in seconds */
  time?: boolean
  /** Name of the project's `symbolicTypes` entry that `ordered` / `unique` / … follow ('' = own properties) */
  symbolicType: string
  /** instance (a reference): the entity whose instances are the values (an entity id; '' = not chosen yet) */
  instanceOf?: string
}

/** A reusable numeric type: bounds and unit shared by every variable that uses it. */
export interface RangeType { min: number | null; max: number | null; unit: string }

/** A reusable opaque type (Timestamp: ordered; ID: no properties): properties shared by every symbolic variable that uses it. */
/** A reusable list of states; `ordered`: the list order is the order of the values (first = lowest), so conditions may compare them with < ≤ > ≥. */
export interface EnumType { states: string[]; ordered?: boolean }

export interface SymbolicType { ordered: boolean; unique?: boolean; monotonic?: boolean; sequential?: boolean; time?: boolean }

/** A field of a struct type: a name and a variable type, optionally sharing a named range / enum type. */
export interface StructField extends TypeSpec { name: string; /** name of another struct type this field is an instance of ('' = plain field) */ structType?: string }

/** A reusable composite (e.g. Position: x, y): applying it to an owner creates one world variable per field, titled "<name>.<field>". */
export interface StructType { fields: StructField[] }

export const VARIABLE_TYPES = ['enum', 'boolean', 'range', 'symbolic', 'period', 'set', 'instance'] as const

export type VariableType = (typeof VARIABLE_TYPES)[number]

export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = { enum: 'Enumeration (named states)', boolean: 'Boolean (true / false)', range: 'Numeric range', symbolic: 'Symbolic (opaque values)', period: 'Period (from one timestamp to another)', set: 'Set (of states of an enumeration)', instance: 'Reference (an instance of an entity)' }

/** A range, enum or symbolic type that follows no named type (the checks ask for one). */
export const unnamedType = (x: { type: string; rangeType?: string; enumType?: string; symbolicType?: string }): boolean =>
  (x.type === 'range' && !x.rangeType) || ((x.type === 'enum' || x.type === 'set') && !x.enumType) || ((x.type === 'symbolic' || x.type === 'period') && !x.symbolicType)
