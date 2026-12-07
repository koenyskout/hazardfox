export const TIME_UNITS = ['ms', 's', 'min', 'h'] as const

export type TimeUnit = (typeof TIME_UNITS)[number]

/** Seconds per time unit. */
export const UNIT_S: Record<TimeUnit, number> = { ms: 0.001, s: 1, min: 60, h: 3600 }

/** A duration bound: "at least" (`≥`) or "less than" (`<`) `amount` of `unit`. */
export interface TimeBound { op: '≥' | '<'; amount: string; unit: TimeUnit }

export const isTimeUnit = (unit: string | null | undefined): unit is TimeUnit => !!unit && (TIME_UNITS as readonly string[]).includes(unit)

/** Seconds in one `unit` (1 for a unit that is not a time unit). */
export const secs = (unit: string | null | undefined) => (isTimeUnit(unit) ? UNIT_S[unit] : 1)

/** Seconds of a time bound. */
export const boundSeconds = (t: TimeBound) => Number(t.amount) * UNIT_S[t.unit]

/** A trace step time: "5", "5 s", "200ms", "1.5 min" (a bare number is seconds); null for other labels such as "t1". */
export function parseTime(s: string): number | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(ms|s|min|h)?\s*$/.exec(s)
  return m ? Number(m[1]) * UNIT_S[(m[2] ?? 's') as TimeUnit] : null
}

export const timeText = (t: TimeBound) => `${t.op === '≥' ? 'at least' : 'less than'} ${t.amount} ${t.unit}`
