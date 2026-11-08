import type { ReactNode } from 'react'
import { DELETED } from '../../model/core/labels'
import { useStore } from '../../model/core/store'
import type { Id } from '../../model/core/types'
import { useLabels, useProject } from './hooks'
import { HoverCard } from './HoverCard'
import { ChipLabel } from './Icon'
import { ItemCard } from '../tables/ItemCard'
import { VIEW_OF } from './viewOf'

/** Shows the item's hover card (title, description, traceability) when hovering the children. */
export function ItemHover({ id, children }: { id: Id; children: ReactNode }) {
  const p = useProject()
  const labels = useLabels()
  const goto = useStore((s) => s.goto)
  const it = p.items[id]
  if (!it) return <>{children}</>
  return <HoverCard card={() => <ItemCard it={it} p={p} labels={labels} go={(t) => goto(VIEW_OF[p.items[t].kind], t)} />}>{children}</HoverCard>
}

/** A chip that links to the target item. */
export function Ref({ id }: { id: Id }) {
  const p = useProject()
  const labels = useLabels()
  const goto = useStore((s) => s.goto)
  const it = p.items[id]
  if (!it) return <span className="chip dead">{DELETED}</span>
  return (
    <ItemHover id={id}>
      <a className={'chip k-' + it.kind} href="#" onClick={(e) => { e.preventDefault(); goto(VIEW_OF[it.kind], id) }}>
        <ChipLabel it={it} label={labels[id]} />
      </a>
    </ItemHover>
  )
}
