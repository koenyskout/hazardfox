import type { SymbolicType } from './typeSpec'

/** Symbolic (opaque) values: consistent properties, and the order of the constants. */
/** Symbolic properties made consistent: monotonic / sequential / time imply ordered. */
export const normSym = (t: Partial<SymbolicType>): SymbolicType => {
  const monotonic = !!t.monotonic, sequential = !!t.sequential, time = !!t.time, ordered = !!t.ordered || monotonic || sequential || time, unique = !!t.unique
  return { ordered, unique, monotonic, sequential, time }
}
export const SYMBOLIC_DEFAULT: SymbolicType = { ordered: false, unique: false, monotonic: false, sequential: false, time: false }
export const symProps = (v: Partial<SymbolicType>): SymbolicType => normSym({ ...SYMBOLIC_DEFAULT, ...v })
const NATURAL = new Intl.Collator(undefined, { numeric: true })
/** Order of two symbolic constants. In a time type (`time`), values are points in time, compared as seconds (`parseInstant`: 10:05 is after 600); otherwise symbols are names in natural order (t2 < t10), and two different names are never equal in it (01 before 1). */
export const compareSymbols = (a: string, b: string, time = false) => {
  const x = time ? parseInstant(a) : null, y = time ? parseInstant(b) : null
  return x !== null && y !== null ? x - y : NATURAL.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)
}
/** Equality of two symbolic constants: the same name, or in a time type the same point in time (600 = 10 min). */
export const sameSymbol = (a: string, b: string, time = false) => a === b || (time && compareSymbols(a, b, true) === 0)
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/
const DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/
/** A value of a time type in seconds: a number with an optional time unit ("600", "10 min"), a clock time ("10:05", "10:05:30", seconds since midnight) or an ISO date / date-time (seconds since 1970, UTC unless a zone is given); null for other symbols ("t3"). */
export function parseInstant(raw: string): number | null {
  const s = raw.trim()
  const n = /^(-?\d+(?:\.\d+)?)\s*(ms|s|min|h)?$/.exec(s)
  if (n) return Number(n[1]) * { ms: 0.001, s: 1, min: 60, h: 3600 }[n[2] ?? 's']!
  const c = CLOCK.exec(s)
  if (c) return Number(c[1]) * 3600 + Number(c[2]) * 60 + Number(c[3] ?? 0)
  if (!DATE.test(s)) return null
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/.test(s) && s.length > 10
  const ms = Date.parse((s.length === 10 ? s + 'T00:00' : s.replace(' ', 'T')) + (zoned ? '' : 'Z'))
  return Number.isFinite(ms) ? ms / 1000 : null
}
const SYM = /^(.*?)(\d+)$/
/** A symbol that sorts after `s` (t3 → t4). */
export const symbolAfter = (s: string) => { const m = SYM.exec(s); return m ? m[1] + (Number(m[2]) + 1) : s + '1' }
/** A symbol that sorts before `s` (t3 → t2; '' when there is none to name). */
export const symbolBefore = (s: string) => { const m = SYM.exec(s); return m && Number(m[2]) > 0 ? m[1] + (Number(m[2]) - 1) : '' }

/** A period value is written `start..end` (two timestamps of one ordered symbolic type, e.g. `t3..t8`). */
export const periodText = (start: string, end: string) => `${start}..${end}`
/** The ends of a period value; null for anything that is not `start..end`. */
export function parsePeriod(raw: string): { start: string; end: string } | null {
  const i = raw.indexOf('..')
  const start = i < 0 ? '' : raw.slice(0, i).trim(), end = i < 0 ? '' : raw.slice(i + 2).trim()
  return start && end ? { start, end } : null
}
/** The relation between two intervals or points (a timestamp is the period from itself to itself); ends are inclusive: periods that only touch overlap. null when a side is no period or timestamp. */
export function periodRelation(rel: 'contains' | 'overlaps' | 'before' | 'after', a: string, b: string, time = false): boolean | null {
  const span = (x: string) => parsePeriod(x) ?? (x.trim() ? { start: x.trim(), end: x.trim() } : null)
  const x = span(a), y = span(b)
  if (!x || !y) return null
  const lt = (u: string, v: string) => compareSymbols(u, v, time) < 0, le = (u: string, v: string) => compareSymbols(u, v, time) <= 0
  switch (rel) {
    case 'contains': return le(x.start, y.start) && le(y.end, x.end)
    case 'overlaps': return le(x.start, y.end) && le(y.start, x.end)
    case 'before': return lt(x.end, y.start)
    case 'after': return lt(y.end, x.start)
  }
}
