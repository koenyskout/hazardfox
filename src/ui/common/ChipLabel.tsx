import { relName, shortName, variableName } from '../../model/domain/names'
import type { Item } from '../../model/base/ids'
import { Icon, LayerIcon } from '../../render/Icon'
import { isComputed, useProject } from './projectHooks'



/** Chip content: the item's label; a variable shown by name gets its layer icon and drops the owner (shown on hover). */
export function ChipLabel({ it, label }: { it: Item; label: string }) {
  const p = useProject()
  if (it.kind === 'entity') {
    const [, first, rest] = /^(\S*)([^]*)$/.exec(it.title.trim() || label)!
    return <><span className="nowrap"><span className="layer-ico l-entity" title="Entity"><Icon name="entity" size={12} /></span>{first}</span>{rest}</>
  }
  if (it.kind === 'relationship') {
    const [, first, rest] = /^(\S*)([^]*)$/.exec(relName(p, it))!
    return <><span className="nowrap"><span className="layer-ico l-relationship" title="Relationship"><Icon name="relationship" size={12} /></span>{first}</span>{rest}</>
  }
  if (it.kind === 'definition' || it.kind === 'operation') {
    if (it.kind === 'operation' && it.title.trim()) label = it.title.trim()
    const [, first, rest] = /^(\S*)([^]*)$/.exec(label)!
    return <><span className="nowrap"><span className={`layer-ico l-${it.kind}`} title={it.kind === 'definition' ? 'Definition' : 'Operation'}><Icon name={it.kind} size={12} /></span>{first}</span>{rest}</>
  }
  if (it.kind !== 'variable') return <>{label}</>
  if (label === variableName(p, it)) label = shortName(p, it) || label
  // icon stays on one line with the first word
  const [, first, rest] = /^(\S*)([^]*)$/.exec(label)!
  return <><span className="nowrap"><LayerIcon layer={it.layer} size={12} computed={isComputed(p, it)} />{first}</span>{rest}</>
}


