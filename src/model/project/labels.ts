import { plainRich } from '../base/richtext'
import { children, flatten, itemsOfKind, TREE_KINDS } from './tree'
import { specOf, type Id, type Kind, type Labels } from '../base/ids'
import type { Project } from './item'

const PREFIX: Record<Exclude<Kind, 'loss' | 'hazard'>, string> = {
  constraint: 'SC',
  requirement: 'R',
  assumption: 'A',
  entity: 'E',
  operation: 'OP',
  definition: 'DEF',
  relationship: 'REL',
  variable: 'V',
  node: 'CS',
  ca: 'CA',
  feedback: 'FB',
  information: 'INF',
  uca: 'UCA',
  scenario: 'LS',
}

/** Derive all display labels from kind + position. Labels are never stored. */
export function computeLabels(p: Project): Labels {
  const prefix = (k: Kind) => specOf(k)?.prefix ?? (PREFIX as Record<string, string>)[k]
  const out: Labels = {}

  for (const kind of TREE_KINDS) {
    const walk = (pid: Id | null, path: string) => {
      children(p, pid, kind).forEach((c, i) => {
        const here = path ? `${path}.${i + 1}` : `${i + 1}`
        out[c.id] = `${prefix(kind)}-${here}`
        walk(c.id, here)
      })
    }
    walk(null, '')
  }

  // Variables: numbered globally by owner – entity tree (world), node tree (beliefs, internal state), feedback (signals).
  let v = 0
  for (const { item: ent } of flatten(p, 'entity')) {
    for (const x of children(p, ent.id, 'variable')) out[x.id] = `V-${++v}`
  }
  for (const r of itemsOfKind(p, 'relationship').sort((a, b) => a.rank - b.rank)) {
    for (const x of children(p, r.id, 'variable')) out[x.id] = `V-${++v}`
  }
  for (const { item: n } of flatten(p, 'node')) {
    for (const x of children(p, n.id, 'variable')) out[x.id] = `V-${++v}`
  }
  for (const f of itemsOfKind(p, 'feedback').sort((a, b) => a.rank - b.rank)) {
    for (const x of children(p, f.id, 'variable')) out[x.id] = `V-${++v}`
  }
  for (const x of itemsOfKind(p, 'variable')) if (!out[x.id]) out[x.id] = `V-${++v}`

  const flat = (kind: 'relationship' | 'operation' | 'definition' | 'ca' | 'feedback' | 'information' | 'assumption') =>
    itemsOfKind(p, kind)
      .sort((a, b) => a.rank - b.rank)
      .filter((x) => !(x.kind === 'relationship' && x.part))
      .forEach((x, i) => (out[x.id] = `${prefix(kind)}-${i + 1}`))
  flat('relationship')
  for (const r of itemsOfKind(p, 'relationship')) if (r.part) out[r.id] = r.title
  flat('operation')
  flat('definition')
  flat('ca')
  flat('feedback')
  flat('information')
  flat('assumption')

  // UCAs numbered globally in control-action order, scenarios under their UCA.
  let n = 0
  const cas = itemsOfKind(p, 'ca').sort((a, b) => a.rank - b.rank)
  for (const ca of cas) {
    for (const u of itemsOfKind(p, 'uca').filter((u) => u.ca === ca.id).sort((a, b) => a.rank - b.rank)) {
      const num = ++n
      out[u.id] = `UCA-${num}`
      itemsOfKind(p, 'scenario')
        .filter((s) => s.scenarioType === 'uca' && s.uca === u.id)
        .sort((a, b) => a.rank - b.rank)
        .forEach((s, i) => (out[s.id] = `LS-${num}.${i + 1}`))
    }
  }
  // Type-2 scenarios (control action not executed properly) are numbered under their control action.
  for (const ca of cas) {
    itemsOfKind(p, 'scenario')
      .filter((s) => s.scenarioType === 'ca' && s.ca === ca.id)
      .sort((a, b) => a.rank - b.rank)
      .forEach((s, i) => (out[s.id] = `LS-${out[ca.id]}.${i + 1}`))
  }
  return out
}

/** Shown in place of a reference to an item that no longer exists. */
export const DELETED = '⟨deleted⟩'

/** Render text, replacing `@[id]` with the live label (or a visible dangling marker). */
export const renderText = (labels: Labels, text: string) => plainRich(text, (id) => labels[id] ?? DELETED)

/** Natural label order (H-2 before H-10). */
export const compareLabels = (a = '', b = '') => a.localeCompare(b, undefined, { numeric: true })
/** Comparator for items (or ids) by their label. */
export const byLabel =
  (labels: Labels) =>
  (a: Id | { id: Id }, b: Id | { id: Id }) =>
    compareLabels(labels[typeof a === 'string' ? a : a.id], labels[typeof b === 'string' ? b : b.id])

