import { it } from 'vitest'
import { boomExampleProject } from './boomExample'
import { itemsOfKind } from '../../project/tree'
import { replay } from '../../simulation/replay'
import { computeLabels } from '../../project/labels'
it('dbg', () => {
  const p = boomExampleProject(); const L = computeLabels(p)
  const s = itemsOfKind(p, 'scenario').find((x) => L[x.id] === 'LS-7.1')!
  const r = replay(p, s.trace!)
  for (let i = 0; i < s.trace!.steps.length; i++) console.log(i, [...r.step(i).state].map(([l, v]) => `${(p.items[(l as any).id] as any)?.layer?.[0] ?? '?'}:${(p.items[(l as any).id] as any)?.title.slice(0,8)}=${v}`).join(' | '))
})
