/**
 * A column of a trace: a variable (`VarLane`, optionally for named instances) or a condition in words (`TextLane`).
 * Lanes are immutable and interned (one object per key), so `===`, `includes` and `Set` work on them. The `key` string is
 * what states and `TraceStep.values` are indexed by, and what is written to the file (`toJSON`); `Lane.parse` is the only
 * place a key is taken apart. Build lanes with `Lane.variable` / `Lane.text`, never by string concatenation.
 */

/** Canonical string form of a lane: `<variable>`, `<variable>@t1` / `<variable>@t1|c1`, or `text:<words>`. */
export type LaneKey = string & { readonly __laneKey: true }

const TEXT_PREFIX = 'text:'
const interned = new Map<string, Lane>()
const intern = <L extends Lane>(key: string, make: () => L): L => { let l = interned.get(key); if (!l) interned.set(key, (l = make())); return l as L }

abstract class LaneBase {
  abstract readonly key: LaneKey
  toString(): string { return this.key }
  toJSON(): string { return this.key }
}

/** A variable's lane. `at[i]` names the instance of the i-th end of the variable's owner ('' = unnamed); no names = all instances alike. */
export class VarLane extends LaneBase {
  readonly kind = 'var'
  readonly key: LaneKey
  private constructor(readonly id: string, readonly at: string[]) {
    super()
    this.key = (at.length ? `${id}@${at.join('|')}` : id) as LaneKey
  }
  /** Interned lane of variable `id` for the instances `at` (trailing unnamed ends are dropped). */
  static make(id: string, at: readonly string[] = []): VarLane {
    let n = at.length
    while (n > 0 && !at[n - 1]) n--
    const names = at.slice(0, n)
    return intern(names.length ? `${id}@${names.join('|')}` : id, () => new VarLane(id, Object.freeze(names) as string[]))
  }
  /** The lane of variable `id` for the same instances as this one. */
  like(id: string): VarLane { return VarLane.make(id, this.at) }
  /** The names actually given (no empty ones). */
  get named(): string[] { return this.at.filter(Boolean) }
}

/** A condition in words: a boolean lane that needs no variable. */
export class TextLane extends LaneBase {
  readonly kind = 'text'
  readonly key: LaneKey
  private constructor(readonly text: string) {
    super()
    this.key = (TEXT_PREFIX + text) as LaneKey
  }
  static make(text: string): TextLane { const t = text.trim(); return intern(TEXT_PREFIX + t, () => new TextLane(t)) }
}

export type Lane = VarLane | TextLane

export const Lane = {
  variable: VarLane.make,
  text: TextLane.make,
  /** The lane of a key (from a state, a file or MCP input). */
  parse(key: string): Lane {
    const hit = interned.get(key)
    if (hit) return hit
    if (key.startsWith(TEXT_PREFIX)) return TextLane.make(key.slice(TEXT_PREFIX.length))
    const i = key.indexOf('@')
    return i < 0 ? VarLane.make(key) : VarLane.make(key.slice(0, i), key.slice(i + 1).split('|'))
  },
  isVar: (l: Lane): l is VarLane => l.kind === 'var',
  isText: (l: Lane): l is TextLane => l.kind === 'text',
}

/** The variable a lane reads ('' for a condition in words). */
export const idOf = (l: Lane): string => (l.kind === 'var' ? l.id : '')
/** The values at one trace step: a lane's value, absent when unknown. Lanes are interned, so lookup is by identity. */
export type State = Map<Lane, string>
/** A state from plain `key → value` entries (tests, files, MCP). */
export const stateOf = (r: Record<string, string>): State => new Map(Object.entries(r).map(([k, v]) => [Lane.parse(k), v]))
/** The state as plain `key → value` entries (for files). */
export const stateRecord = (s: State): Record<string, string> => Object.fromEntries([...s].map(([l, v]) => [l.key, v]))
/** Sets every lane of `from` in `s` (returns `s`). */
export const setAll = (s: State, from: Iterable<[Lane, string]>): State => { for (const [l, v] of from) s.set(l, v); return s }
/** The lanes set in a step's `values` (keyed by `lane.key` in the file). */
export const laneKeys = (r: Record<string, string>): Lane[] => Object.keys(r).map(Lane.parse)
export const laneEntries = (r: Record<string, string>): [Lane, string][] => Object.entries(r).map(([k, v]) => [Lane.parse(k), v])
/** Sets the values of a step (keyed by lane key) in `s`. */
export const setValues = (s: State, values: Record<string, string>): State => setAll(s, laneEntries(values))
