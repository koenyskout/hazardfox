import { manyEndsOf, sameInstance, worldOf } from '../domain/relations'
import { laneOfVar, requiredAtoms, textLanes } from '../lang/literals'
import { beliefsAbout, feedbackInto, signalsOf } from '../stpa/processModel'
import { aboutOf, type Variable } from '../domain/variable'
import type { Uca } from '../stpa/uca'
import { Lane, type VarLane } from '../trace/lane'
import { computedOf, rulesOf } from '../domain/variable'
import type { Project } from '../project/item'
import type { Trace } from '../trace/types'
import type { Id } from '../base/ids'
import { ownerEnds } from '../lang/typing'

/** The lane keys a trace uses: its lanes and the lanes its steps set. */
const usedLanes = (t: Trace): Lane[] => [...new Set([...t.lanes, ...t.steps.flatMap((st) => [...st.values.keys()])])]
/** The instance names a lane key carries with the entity of the end each one names (the world variable's ends; a signal or belief has those of its world variable); `bad` when it names more instances than there are ends or one of a single-instance end. */
function laneNames(p: Project, lane: Lane): { name: string; entity: Id<'entity'>; end: number }[] | 'bad' | { unnamed: Id<'entity'> } {
  if (lane.kind !== 'var') return []
  const v = p.items[lane.id]
  const w = v?.kind === 'variable' ? (v.layer === 'domain' ? v : worldOf(p, v)) : null
  if (!w) return []
  const ends = manyEndsOf(p, w)
  const out: { name: string; entity: Id<'entity'>; end: number }[] = []
  for (const [i, name] of lane.at.entries()) {
    if (!name) continue
    const e = ends.find((x) => x.end === i)
    if (!e) return 'bad'
    out.push({ name, entity: e.entity, end: i })
  }
  const missing = ends.find((e) => !lane.at[e.end])
  return missing ? { unnamed: missing.entity } : out
}
/** Where a lane names an instance the trace does not declare for the entity at that end of the variable (`bad`: more names than the variable has instance ends, or an instance of a single-instance end; `other`: the name is declared for an unrelated entity; `unnamed`: a lane of a variable about many instances names none at some end). */
export function laneInstanceIssues(p: Project, t: Trace): { lane: Lane; name: string; entity: Id<'entity'>; why: 'undeclared' | 'other' | 'bad' | 'unnamed' }[] {
  const out: ReturnType<typeof laneInstanceIssues> = []
  for (const lane of usedLanes(t)) {
    const ns = laneNames(p, lane)
    if (ns === 'bad') { out.push({ lane, name: (lane as VarLane).at.join('|'), entity: '', why: 'bad' }); continue }
    if ('unnamed' in ns) { out.push({ lane, name: '', entity: ns.unnamed, why: 'unnamed' }); continue }
    for (const { name, entity } of ns) {
      const decl = Object.entries(t.instances ?? {}).filter(([, l]) => l.includes(name)).map(([en]) => en)
      if (decl.some((en) => sameInstance(p, en, entity))) continue
      out.push({ lane, name, entity, why: decl.length ? 'other' : 'undeclared' })
    }
  }
  return out
}
/** `t` declaring every instance its lanes name (under the entity at that end of the variable), so the trace's universe is stated rather than inferred from lane keys. A name already declared for another entity is left to `laneInstanceIssues`. */
export function syncInstances(p: Project, t: Trace): Trace {
  const instances: Record<string, string[]> = { ...(t.instances ?? {}) }
  let changed = false
  for (const issue of laneInstanceIssues(p, t)) {
    if (issue.why !== 'undeclared') continue
    instances[issue.entity] = [...(instances[issue.entity] ?? []), issue.name]
    changed = true
  }
  return changed ? { ...t, instances } : t
}

/** A name for an instance of `entity` when a trace has none yet: its title in lower case and 1 (`train1`). */
export const firstName = (p: Project, entity: Id): string => `${(p.items[entity]?.title ?? 'instance').toLowerCase().replace(/\W+/g, '') || 'instance'}1`
/** The lane of `v` for one instance per many end: the first one `known` gives for that entity, else `firstName`. */
export const instanceLane = (p: Project, v: Variable, known: (entity: Id) => string[] = () => []): VarLane =>
  Lane.variable(v.id, ownerEnds(p, v).map((e) => (e.many ? known(e.entity)[0] ?? firstName(p, e.entity) : '')))

/** Texts of all conditions in words in the project (candidate trace lanes). */
export const textConditions = (p: Project): Lane[] => [...new Set(Object.values(p.items).flatMap((it) =>
  (it.kind === 'uca' || it.kind === 'hazard' ? textLanes(it.when) : it.kind === 'definition' ? textLanes(it.body) : it.kind === 'variable' ? [...rulesOf(it).flatMap((r) => textLanes(r.when)), ...textLanes(computedOf(it))] : []).map(Lane.text)))]

/** Lanes for the instances a UCA's context names that the trace does not have yet: each instance's variable with the signals and beliefs of the UCA's controller about it. `tag` is the instance names. */
export function instanceLaneSuggestions(p: Project, u: Uca, t: Trace): { lane: Lane; v: Variable; tag: string }[] {
  const ca = p.items[u.ca]
  if (ca?.kind !== 'ca') return []
  return requiredAtoms(u.when, {}, p).flatMap((a) => {
    const l = a.lit
    if (l?.kind !== 'value' && l?.kind !== 'var') return []
    const v = p.items[l.id], lane = laneOfVar(l)
    if (v?.kind !== 'variable' || !lane.at.length) return []
    const related = [v, ...feedbackInto(p, ca.from).flatMap((f) => signalsOf(p, f.id)).filter((x) => aboutOf(x) === v.id), ...beliefsAbout(p, ca.from, v.id)]
    return related.map((x) => ({ lane: lane.like(x.id), v: x, tag: lane.named.join(', ') })).filter((x) => !t.lanes.includes(x.lane))
  })
}
