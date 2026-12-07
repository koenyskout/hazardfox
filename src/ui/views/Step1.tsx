import { useState } from 'react'
import { useLabels, useProject } from '../common/projectHooks'
import { itemsOfKind } from '../../model/project/tree'
import { TreeTable } from '../tables/TreeTable'
import { chips } from './chips'
import { effectiveLosses } from '../../model/stpa/hazards'
import { renderText } from '../../model/project/labels'
import { say } from '../../model/lang/text/sentence'


export function Step1() {
  const [sub, setSub] = useState<Sub>('loss')
  const p = useProject()
  const labels = useLabels()
  return (
    <div className="page full">
      <div className="tabs">
        {(['loss', 'hazard', 'constraint'] as Sub[]).map((k) => (
          <button key={k} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>
            {k === 'loss' ? 'Losses' : k === 'hazard' ? 'Hazards' : 'System constraints'} <i>{itemsOfKind(p, k).length}</i>
          </button>
        ))}
      </div>
      {sub === 'loss' && (
        <TreeTable kind="loss" extraHeader="Hazards" empty="Losses are things of value that stakeholders do not want to lose."
          extra={(l) => chips(itemsOfKind(p, 'hazard').filter((h) => effectiveLosses(p, h.id).includes(l.id)).map((h) => h.id))} />
      )}
      {sub === 'hazard' && (
        <TreeTable kind="hazard" extraHeader="Losses" empty="A hazard is a system state that, in the worst-case environment, can lead to a loss."
          extra={(h) => chips(effectiveLosses(p, h.id))}
          extra2Header="Condition" extra2={(h) => h.when ? <span className="muted">{renderText(labels, say(p, h.when))}</span> : null} />
      )}
      {sub === 'constraint' && (
        <TreeTable kind="constraint" extraHeader="Hazards" extra={(c) => chips(c.hazards)} />
      )}
    </div>
  )
}

export type Sub = 'loss' | 'hazard' | 'constraint'
