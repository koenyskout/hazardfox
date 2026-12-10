import type { Expr, Fn } from '../../model/expr/ast'
import type { Id, Item } from '../../model/base/ids'
import type { Project } from '../../model/project/item'
import type { TypeCtx } from '../../model/lang/typing'
import type { Variable } from '../../model/domain/variable'
import { useLabels, useProject } from '../common/projectHooks'
import { relName, shortName } from '../../model/domain/names'
import { ChipLabel } from '../common/ChipLabel'
import type { COpt } from '../common/Cascade'
import { isPredicate } from '../../model/domain/relations'
import { walk } from '../../model/expr/walk'



export type Q = Extract<Expr, { k: 'quant' }>

export type Edit = (path: number[], to: Expr) => void

export interface Env { /** adds (or finds) a parameter of the operation that is the instance of `entity` related to the instance `from` by `rel`; returns its name (only inside operations) */ navigate?: (from: string, rel: Id<'relationship'>, entity: Id<'entity'>) => string; /** whether a variable at this path may be switched between its value before and after (postconditions) */ newOk?: (path: number[]) => boolean; p: Project; root: Expr; ctx: TypeCtx; vars: Variable[]; edit: Edit; wrap: (path: number[], q: Q) => void; remove: (path: number[]) => void }

export const ARITY_WORD: Record<Fn, string> = { '+': '+', '−': '−', '×': '×', '÷': '÷', min: 'min', max: 'max', abs: 'abs', prev: 'previous', succ: 'next', pred: 'before', since: 'since', heldFor: 'held for', period: 'period', start: 'start of', end: 'end of', contains: 'contains', overlaps: 'overlaps', before: 'is before', after: 'is after', size: 'size of', including: 'with', excluding: 'without' }

/** A variable as a pill (layer icon, short name); the owner follows when the name does not say it (or other listed variables share the name). */
export function VarPill({ v, vars, owned }: { v: Variable; vars: Variable[]; /** the owner is shown elsewhere (a heading) */ owned?: boolean }) {
  const p = useProject()
  const labels = useLabels()
  const short = shortName(p, v)
  const par = v.parent ? p.items[v.parent] : null
  const owner = !par ? '' : par.kind === 'relationship' ? relName(p, par) : par.title.trim() || labels[par.id]
  const show = !owned && !!owner && owner !== short && (!short.toLowerCase().includes(owner.toLowerCase()) || vars.some((o) => o.id !== v.id && shortName(p, o) === short))
  return <span className="chip k-variable"><ChipLabel it={v} label={labels[v.id]} />{show && <span className="pill-owner"> · {owner}</span>}</span>
}

export const EntityPill = ({ e }: { e: Item }) => <span className="chip k-entity"><ChipLabel it={e} label={e.title} /></span>

/** Variables for the picker, listed under their owner. */
export function varOpts(p: Project, labels: ReturnType<typeof useLabels>, vars: Variable[], all: Variable[], value: (v: Variable) => string): COpt[] {
  const owner = (v: Variable) => (v.parent && p.items[v.parent] ? p.items[v.parent] : null)
  const pred = (v: Variable) => isPredicate(p, v)
  const key = (v: Variable) => pred(v) ? '\0rel' : owner(v)?.id ?? ''
  const order = [...new Set(vars.map(key))]
  return order.flatMap((k) => vars.filter((v) => key(v) === k).map((v): COpt => {
    const o = owner(v)
    return { value: value(v), text: `${labels[v.id]} ${o ? labels[o.id] ?? o.title : ''}`, node: <VarPill v={v} vars={all} owned />, section: pred(v) ? { key: '\0rel', node: <>Relationships</> } : o ? { key: o.id, node: <span className={'chip k-' + o.kind}><ChipLabel it={o} label={labels[o.id]} /></span> } : { key: '', node: <>Other variables</> } }
  }))
}

/** Names used by quantifiers anywhere in the condition. */
const usedNames = (e: Expr): Set<string> => { const s = new Set<string>(); walk(e, (x) => { if (x.k === 'quant') s.add(x.name) }); return s }

export const freshName = (p: Project, root: Expr, entity: Id): string => {
  const base = ((p.items[entity]?.title ?? '').trim()[0] ?? 'x').toLowerCase()
  const used = usedNames(root)
  let n = 1
  while (used.has(base + n)) n++
  return base + n
}


