import { commit, useProject } from '../common/projectHooks'
import { updateMeta } from '../../model/project/edit'
import { Field, TextInput } from '../common/Fields'

export function Overview() {
  const p = useProject()
  const set = (patch: Partial<typeof p.meta>) => commit((q) => updateMeta(q, patch), 'meta')
  return (
    <div className="page">
      <h2>Analysis</h2>
      <div className="card form">
        <Field single label="Name"><TextInput value={p.meta.name} onChange={(v) => set({ name: v })} /></Field>
        <Field single label="Author"><TextInput value={p.meta.author} onChange={(v) => set({ author: v })} /></Field>
        <Field single label="Description / system under analysis">
          <textarea rows={4} value={p.meta.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={p.meta.strideEnabled} onChange={(e) => set({ strideEnabled: e.target.checked })} />
          STPA-Sec: tag scenarios with STRIDE categories
        </label>
      </div>
    </div>
  )
}
