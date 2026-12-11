import type { Id, Patch } from '../base/ids'
import type { Project } from '../project/item'

/** The fields of a new operation that creates an instance of entity `e`: one new parameter named after the entity, no precondition and no rows yet (the dialog asks for what the instance starts with: its links and attributes). Spontaneous, like the relationship ones; a command is a control action that realizes it. Null when `e` is no entity. */
export function entityOperation(p: Project, e: Id): Patch<'operation'> | null {
  const it = p.items[e]
  if (it?.kind !== 'entity') return null
  const words = it.title.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const name = words.map((w, i) => (i ? w[0].toUpperCase() : w[0].toLowerCase()) + w.slice(1)).join('') || 'x'
  return { title: `Create: ${it.title.trim() || 'instance'}`, spontaneous: true, params: [{ name, entity: it.id, new: true }] }
}
