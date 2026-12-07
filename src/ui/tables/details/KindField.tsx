import { Select } from '../../common/Select'
import { Field, RefList, SingleRef } from '../../common/Fields'
import { useProject } from '../../common/projectHooks'
import { type FieldOf, type Id, type Item, type ItemOf, type Kind, type Patch, specOf } from '../../../model/base/ids'
import { getList } from '../../../model/project/refs'
import { itemsOfKind } from '../../../model/project/tree'
import type { SetPatch } from './detailsShared'

/** Fields whose choices come from the kind's spec, so the form, the checks and the agent tools cannot disagree: an enumerated field offers the spec's `enums`, a link field the items of the spec's `targets` (a list link is a list of chips, a single one a picker; a required link cannot be cleared). Anything the spec cannot say (leaf hazards only, world variables only) is passed as `options`. */
interface Common<K extends Kind> { it: ItemOf<K>; f: FieldOf<K>; set: SetPatch; label: string; hint?: string }

const raw = (it: Item, f: string): unknown => (it as unknown as Record<string, unknown>)[f]
const patch = (f: string, v: unknown) => ({ [f]: v }) as Patch
const listOf = (it: Item, key: 'enums' | 'targets' | 'list' | 'required', f: string) => (specOf(it.kind) as unknown as Record<string, Record<string, unknown> | readonly string[] | undefined>)[key]?.[f as never] as never

/** A choice among the values of an enumerated field; `labels` words them for people. */
export function EnumField<K extends Kind>({ it, f, set, label, hint, labels }: Common<K> & { labels?: Record<string, string> }) {
  const values = (listOf(it, 'enums', f) ?? []) as readonly string[]
  return (
    <Field single label={label} hint={hint}>
      <Select value={String(raw(it, f) ?? '')} onChange={(e) => set(patch(f, e.target.value))}>{values.map((v) => <option key={v} value={v}>{labels?.[v] ?? v}</option>)}</Select>
    </Field>
  )
}

/** Links to other items. */
export function LinkField<K extends Kind>({ it, f, set, label, hint, options, none }: Common<K> & { options?: Item[]; none?: string }) {
  const p = useProject()
  const kinds = listOf(it, 'targets', f) as readonly Kind[] | null | undefined
  const choices = options ?? (kinds ? kinds.flatMap((k) => itemsOfKind(p, k)) : Object.values(p.items)).filter((o) => o.id !== it.id)
  if ((specOf(it.kind)?.list as readonly string[] | undefined)?.includes(f)) {
    return <Field label={label} hint={hint}><RefList value={getList(it, f)} options={choices} onChange={(v: Id[]) => set(patch(f, v))} /></Field>
  }
  const required = (specOf(it.kind)?.required as readonly string[] | undefined)?.includes(f)
  return (
    <Field label={label} hint={hint}>
      <SingleRef value={(raw(it, f) as Id | null) || null} options={choices} none={none} onChange={(v) => { if (v || !required) set(patch(f, v)) }} />
    </Field>
  )
}
