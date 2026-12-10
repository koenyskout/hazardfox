/** Set values: a set of states of an enumeration, written `{a, b}` in the enumeration's order; `{}` is the empty set. */

/** The members of a set value; null for anything that is not `{…}`. */
export function parseSet(raw: string): string[] | null {
  const s = raw.trim()
  if (!s.startsWith('{') || !s.endsWith('}')) return null
  return [...new Set(s.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean))]
}
/** A set value as text, members in the order of `states` (unknown members last). */
export function setText(members: Iterable<string>, states: string[]): string {
  const m = new Set(members)
  return `{${[...states.filter((x) => m.has(x)), ...[...m].filter((x) => !states.includes(x))].join(', ')}}`
}
