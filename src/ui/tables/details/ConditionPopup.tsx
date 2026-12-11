import type { ReactNode } from 'react'
import { WhenView, type Verdict } from '../../common/WhenView'
import { ConditionEditor } from '../../condition/ExprEditor'
import { FeasibilityCheck } from '../../condition/Feasibility'
import type { TypeCtx } from '../../../model/lang/typing'
import type { Expr } from '../../../model/expr/ast'
import type { Variable } from '../../../model/domain/variable'
import { useProject } from '../../common/projectHooks'
import { EditPopup } from './detailsShared'



/** The one way a condition is edited in the details panel (hazard, UCA, law, initial condition, definition, precondition): a pill summary and a button that opens `ConditionEditor` in a dialog with the feasibility check in the footer next to Cancel / Done. Change it here and every condition dialog follows. */
export function ConditionPopup({ title, e, onChange, vars, ctx, head, navigate, empty = 'No condition yet', button = 'Edit condition…', note, extra, summaryExtra, verdict }: {
  title: string
  e: Expr | null
  onChange: (e: Expr | null) => void
  vars?: Variable[]
  ctx?: TypeCtx
  head?: ReactNode
  navigate?: Parameters<typeof ConditionEditor>[0]['navigate']
  empty?: string
  button?: string
  /** a hint above the editor */
  note?: ReactNode
  /** more fields below the editor, inside the dialog */
  extra?: ReactNode
  /** more summary below the condition, outside the dialog */
  summaryExtra?: ReactNode
  /** marks each part of the summary as holding or not (a trace step) */
  verdict?: Verdict
}) {
  const p = useProject()
  const view = <>{e ? <WhenView e={e} verdict={verdict} /> : !summaryExtra && <span className="muted">{empty}</span>}{summaryExtra}</>
  return (
    <EditPopup title={title} lines={[]} empty={empty} button={button} view={view} check={e && <FeasibilityCheck e={e} ctx={ctx ?? { p }} />}>
      {note}
      <ConditionEditor e={e} onChange={onChange} vars={vars} ctx={ctx} head={head} navigate={navigate} bar={<></>} />
      {extra}
    </EditPopup>
  )
}


