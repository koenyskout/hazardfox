/**
 * A column of a trace: a variable (`VarLane`, optionally for named instances) or a condition in words (`TextLane`).
 * Lanes are immutable and interned (one object per key), so `===`, `includes`, `Set` and `Map` work on them. Files hold a lane
 * as an object (`toJSON`: `{variable, at?}` or `{text}`, revived by `Lane.fromJSON`); the `key` string is only for display,
 * React keys and MCP input (`Lane.parse`). Build lanes with `Lane.variable` / `Lane.text`, never by string concatenation.
 */

/** A lane in a file. */
export type LaneJSON = { variable: string; at?: string[] } | { text: string } | { exists: string }

/** Canonical string form of a lane: `<variable>`, `<variable>@t1` / `<variable>@t1|c1`, or `text:<words>`. */
export type LaneKey = string & { readonly __laneKey: true }

const TEXT_PREFIX = 'text:'
const interned = new Map<string, Lane>()
const intern = <L extends Lane>(key: string, make: () => L): L => { let l = interned.get(key); if (!l) interned.set(key, (l = make())); return l as L }

abstract class LaneBase {
  abstract readonly key: LaneKey
  toString(): string { return this.key }
  abstract toJSON(): LaneJSON
}

/** A variable's lane. `at[i]` names the instance of the i-th end of the variable's owner ('' only for an end with a single instance); every many end is named. */
export class VarLane extends LaneBase {
  readonly kind = 'var'
  readonly key: LaneKey
  private constructor(readonly id: string, readonly at: string[]) {
    super()
    this.key = (at.length ? `${id}@${at.join('|')}` : id) as LaneKey
  }
  toJSON(): LaneJSON { return this.at.length ? { variable: this.id, at: [...this.at] } : { variable: this.id } }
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
class TextLane extends LaneBase {
  readonly kind = 'text'
  readonly key: LaneKey
  private constructor(readonly text: string) {
    super()
    this.key = (TEXT_PREFIX + text) as LaneKey
  }
  toJSON(): LaneJSON { return { text: this.text } }
  static make(text: string): TextLane { const t = text.trim(); return intern(TEXT_PREFIX + t, () => new TextLane(t)) }
}

/** Whether an instance of a created entity exists ('true' / 'false'; no value: it does). Internal: replays, the search and postconditions keep it in the state like a lane, but only `new` parameters and `delete` rows change it, and it is never a lane of a trace. */
class ExistsLane extends LaneBase {
  readonly kind = 'exists'
  readonly key: LaneKey
  private constructor(readonly name: string) {
    super()
    this.key = (EXISTS_PREFIX + name) as LaneKey
  }
  toJSON(): LaneJSON { return { exists: this.name } }
  static make(name: string): ExistsLane { return intern(EXISTS_PREFIX + name, () => new ExistsLane(name)) }
}
const EXISTS_PREFIX = 'exists:'

export type Lane = VarLane | TextLane | ExistsLane

export const Lane = {
  variable: VarLane.make,
  text: TextLane.make,
  exists: ExistsLane.make,
  /** The lane of a file's object. */
  fromJSON: (j: LaneJSON): Lane => ('text' in j ? TextLane.make(j.text) : 'exists' in j ? ExistsLane.make(j.exists) : VarLane.make(j.variable, j.at ?? [])),
  /** The lane of a key (MCP input, display keys). */
  parse(key: string): Lane {
    const hit = interned.get(key)
    if (hit) return hit
    if (key.startsWith(TEXT_PREFIX)) return TextLane.make(key.slice(TEXT_PREFIX.length))
    if (key.startsWith(EXISTS_PREFIX)) return ExistsLane.make(key.slice(EXISTS_PREFIX.length))
    const i = key.indexOf('@')
    return i < 0 ? VarLane.make(key) : VarLane.make(key.slice(0, i), key.slice(i + 1).split('|'))
  },
  isVar: (l: Lane): l is VarLane => l.kind === 'var',
  isText: (l: Lane): l is TextLane => l.kind === 'text',
  isExists: (l: Lane): l is ExistsLane => l.kind === 'exists',
}

/** The variable a lane reads ('' for a condition in words). */
export const idOf = (l: Lane): string => (l.kind === 'var' ? l.id : '')
/** The values at one trace step: a lane's value, absent when unknown. Lanes are interned, so lookup is by identity. */
export type State = Map<Lane, string>
/** A state from plain `key → value` entries (tests, MCP). */
export const stateOf = (r: Record<string, string>): State => new Map(Object.entries(r).map(([k, v]) => [Lane.parse(k), v]))
/** The state as plain `key → value` entries (tests). */
export const stateRecord = (s: State): Record<string, string> => Object.fromEntries([...s].map(([l, v]) => [l.key, v]))
/** Sets every lane of `from` in `s` (returns `s`). */
export const setAll = (s: State, from: Iterable<[Lane, string]>): State => { for (const [l, v] of from) s.set(l, v); return s }
