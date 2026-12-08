import type { SymbolicType } from './typeSpec'

/** Symbolic (opaque) values: consistent properties, and the order of the constants. */
/** Symbolic properties made consistent: monotonic / sequential imply ordered. */
export const normSym = (t: Partial<SymbolicType>): SymbolicType => {
  const monotonic = !!t.monotonic, sequential = !!t.sequential, ordered = !!t.ordered || monotonic || sequential, unique = !!t.unique
  return { ordered, unique, monotonic, sequential }
}
export const SYMBOLIC_DEFAULT: SymbolicType = { ordered: false, unique: false, monotonic: false, sequential: false }
export const symProps = (v: Partial<SymbolicType>): SymbolicType => normSym({ ...SYMBOLIC_DEFAULT, ...v })
const NATURAL = new Intl.Collator(undefined, { numeric: true })
/** Order of two symbolic constants: natural order of the symbols (t2 < t10). */
export const compareSymbols = (a: string, b: string) => NATURAL.compare(a, b)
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
export function periodRelation(rel: 'contains' | 'overlaps' | 'before' | 'after', a: string, b: string): boolean | null {
  const span = (x: string) => parsePeriod(x) ?? (x.trim() ? { start: x.trim(), end: x.trim() } : null)
  const x = span(a), y = span(b)
  if (!x || !y) return null
  const lt = (u: string, v: string) => compareSymbols(u, v) < 0, le = (u: string, v: string) => compareSymbols(u, v) <= 0
  switch (rel) {
    case 'contains': return le(x.start, y.start) && le(y.end, x.end)
    case 'overlaps': return le(x.start, y.end) && le(y.start, x.end)
    case 'before': return lt(x.end, y.start)
    case 'after': return lt(y.end, x.start)
  }
}
