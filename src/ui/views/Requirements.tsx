import { TreeTable } from '../tables/TreeTable'
import { chips } from './chips'

export function Requirements() {
  return (
    <div className="page full">
      <TreeTable kind="requirement" extraHeader="Derived from" extra={(r) => chips(r.sources)}
        empty="Requirements and mitigations derived from constraints and loss scenarios." />
    </div>
  )
}
