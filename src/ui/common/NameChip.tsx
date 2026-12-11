import { Icon } from '../../render/Icon'
import type { TypeCtx } from '../../model/lang/typing'

/** A name in a condition with its kind: a parameter of the operation (P icon) or an instance name bound by a quantifier. Every place that shows or offers such a name goes through this, so they look the same everywhere. */
export function NameChip({ ctx, name, param }: { ctx: Pick<TypeCtx, 'given'>; name: string; param?: boolean }) {
  const isParam = param ?? !!ctx.given?.includes(name)
  return <span className={'name-chip ' + (isParam ? 'param' : 'instance')} title={isParam ? 'Parameter' : 'Instance name'}><Icon name={isParam ? 'param' : 'instance'} size={12} />{name}</span>
}

/** An `<option>` for a `Select` that shows a name as a `NameChip`; `note` follows it ("order (Order)"). */
export const nameOption = (ctx: Pick<TypeCtx, 'given'>, name: string, note?: string, param?: boolean) =>
  <option key={name} value={name} label={name + (note ? ' ' + note : '')}><NameChip ctx={ctx} name={name} param={param} />{note ? ` (${note})` : ''}</option>
