import { elideAt } from '../../../model/lang/instances'
import { Fragment } from 'react'
import { aboutOf, isWorld, VARIABLE_LAYER_LABELS, VARIABLE_LAYERS, VARIABLE_OWNER, type VariableLayer } from '../../../model/domain/variable'
import { ControllerEditorButton } from '../../formal/VariableMap'
import { Select } from '../../common/Select'
import { printExpr } from '../../../model/lang/text/print'
import { defaultReading, LIFETIMES, LIFETIME_TEXT, readingValid, readRel, type RelEnd } from '../../../model/domain/relationship'
import { endName } from '../../../model/domain/names'
import { renderText } from '../../../model/project/labels'
import { addBelief, addSignal, affectable, beliefsAbout, beliefsOf, setLayer, signalsOf } from '../../../model/stpa/processModel'
import { attributesOf, createdEntity, generalisations, predicateOf, variablesIn, worldVariables } from '../../../model/domain/relations'
import { lifeOps } from '../../../model/operation/postcondition'
import { LIFECYCLES, LIFECYCLE_TEXT } from '../../../model/domain/entity'
import { isLeaf, itemsOfKind } from '../../../model/project/tree'
import { generateUcaText, guideApplies } from '../../../model/uca/ucaText'
import { inheritedOperations, operationsOf, opSignature, realizers } from '../../../model/operation/operations'
import { opCtx } from '../../../model/operation/precondition'
import { type Actuation, ACTUATION_LABELS, ACTUATIONS, DURATION_LABELS, GUIDE_WORD_LABELS, GUIDE_WORDS } from '../../../model/stpa/controlStructure'
import { type Cause, CAUSES, SCENARIO_TYPE_LABELS, SCENARIO_TYPES, type ScenarioType, setScenarioType, STRIDE } from '../../../model/stpa/scenario'
import type { Id, Item, ItemOf, Patch } from '../../../model/base/ids'
import type { Project } from '../../../model/project/item'
import { effectiveLosses, inheritedLosses } from '../../../model/stpa/hazards'
import { promoteBlocker } from '../../../model/domain/promote'
import { updateItem } from '../../../model/project/edit'
import { ApplyStruct, DataTypeSelect, SymbolicPicker } from '../../formal/NamedTypes'
import { mention } from '../../../model/base/mention'
import { addItemInDialog, commit, toggled, useLabels, useProject } from '../../common/projectHooks'
import { Icon, LayerIcon } from '../../../render/Icon'
import { StringList } from '../../common/StringList'
import { ChoicePicker } from '../../common/Picker'
import { Field, RefList, RichText, SingleRef, TextInput } from '../../common/Fields'
import { Ref } from '../../common/Ref'
import { EnumField, LinkField } from './KindField'
import { ConditionPopup } from './ConditionPopup'
import { CardSelect, EditPopup, LAYER_HINTS, Rating, ROLE_LABELS, SetPatch } from './detailsShared'
import { ContextSummary, HazardCondition, UcaRefinement } from './Conditions'
import { ArgsSummary, DefBodySummary, DefParamsSummary, OpParamsSummary, ParamsSummary, PostSummary, PreSummary, PromoteDefinition } from './Params'
import { EnumTypePicker, OwnedVars, RangeFields, RulesSummary, VariableLinks } from './Variables'



/** Leaf hazards, plus any non-leaf ones still linked (so they can be removed). */
const leafHazards = (p: Project, linked: Id[]) => itemsOfKind(p, 'hazard').filter((h) => isLeaf(p, h.id) || linked.includes(h.id))

export function KindFields({ it, set }: { it: Item; set: SetPatch }) {
  switch (it.kind) {
    case 'hazard': return <HazardFields it={it} set={set} />
    case 'constraint': return <ConstraintFields it={it} set={set} />
    case 'requirement': return <RequirementFields it={it} set={set} />
    case 'assumption': return <AssumptionFields it={it} set={set} />
    case 'entity': return <EntityFields it={it} set={set} />
    case 'operation': return <OperationFields it={it} set={set} />
    case 'definition': return <DefinitionFields it={it} set={set} />
    case 'variable': return <VariableFields it={it} set={set} />
    case 'relationship': return <RelationshipFields it={it} set={set} />
    case 'node': return <NodeFields it={it} set={set} />
    case 'ca':
    case 'feedback':
    case 'information': return <LinkFields it={it} set={set} />
    case 'uca': return <UcaFields it={it} set={set} />
    case 'scenario': return <ScenarioFields it={it} set={set} />
    default:
      return null
  }
}

function HazardFields({ it, set }: { it: ItemOf<'hazard'>; set: SetPatch }) {
  const p = useProject()
  const inh = inheritedLosses(p, it.id)
  const eff = effectiveLosses(p, it.id)
  return (
    <>
      <Field label="Leads to losses" hint={inh.length ? 'Losses inherited from the parent hazard have a dashed outline; you can switch them off.' : undefined}>
        {inh.length > 0 && (
          <div className="reflist inherited">
            {inh.map((l) => (
              <span key={l} className={'chipwrap' + (it.lossExclude.includes(l) ? ' off' : '')}>
                <Ref id={l} />
                <button className="x" title={it.lossExclude.includes(l) ? 'Inherit again' : 'Exclude'} onClick={() => set({ lossExclude: toggled(it.lossExclude, l) })}>
                  {it.lossExclude.includes(l) ? '↺' : '×'}
                </button>
              </span>
            ))}
          </div>
        )}
        <RefList prompt="Add a loss to this hazard" value={it.lossLinks} options={itemsOfKind(p, 'loss').filter((l) => !eff.includes(l.id) || it.lossLinks.includes(l.id))} onChange={(v) => set({ lossLinks: v })} />
      </Field>
      <LinkField it={it} f="variables" set={set} label="System / environment state" hint="World variables whose values make this a hazard in the worst-case environment." options={worldVariables(p)} />
      <Field label="Hazardous condition" hint="Conditions on world variables; the hazard is the state where they hold.">
        <HazardCondition it={it} set={set} />
      </Field>
      <label className="check"><input type="checkbox" checked={it.security} onChange={(e) => set({ security: e.target.checked })} /> Security-related (STPA-Sec)</label>
      {!isLeaf(p, it.id) && <p className="hint">This hazard has sub-hazards: link UCAs and constraints to those.</p>}
    </>
  )
}

function ConstraintFields({ it, set }: { it: ItemOf<'constraint'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <LinkField it={it} f="hazards" set={set} label="Prevents hazards (leaf hazards)" options={leafHazards(p, it.hazards)} />
      <Field label="Formal constraint" hint="Optional: the condition the system must keep in every state, usually the negation of its hazards. It is a goal, never assumed: the checks say whether it excludes the hazards, which operations can break it, and how it can be violated from the initial state.">
        <ConditionPopup title="Edit formal constraint" e={it.invariant} onChange={(invariant) => set({ invariant })} vars={worldVariables(p)}
          note={<p className="muted">What must always hold, over world variables. A goal for the design, so it is checked, never assumed.</p>} />
      </Field>
    </>
  )
}

function RequirementFields({ it, set }: { it: ItemOf<'requirement'>; set: SetPatch }) {
  return (
    <>
      <EnumField it={it} f="type" set={set} label="Type" />
      <LinkField it={it} f="sources" set={set} label="Derived from" />
    </>
  )
}

function AssumptionFields({ it, set }: { it: ItemOf<'assumption'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <LinkField it={it} f="about" set={set} label="About" />
      <EnumField it={it} f="role" set={set} label="Kind" hint="A note is plain text. A law, an initial condition or an expected property can be stated as a condition, so checks can use it. With prev(…), a law or property is about every two consecutive steps." labels={ROLE_LABELS} />
      {it.role !== 'note' && (
        <Field single label={it.role === 'law' ? 'Law (holds in every state)' : it.role === 'property' ? 'Expected property (checked in every state or step)' : 'Initial condition (holds at the start)'}>
          {it.role === 'law' && <p className="muted"><b>Only laws of the domain, never goals.</b> A law is something the world guarantees, such as physics or a rule that cannot be broken. What the system should achieve belongs in a hazard or constraint. A law that is too strong hides real findings, because violations are then treated as impossible.</p>}
          {it.role === 'initial' && <p className="muted">What is true when the system starts. It describes the start state, not a goal; checks look for ways to reach a hazard from it.</p>}
          {it.role === 'property' && <p className="muted">What the model should guarantee, e.g. that an identifier never changes once given: prev(id) ≠ "" → id = prev(id). It is checked, never assumed: traces and operations that break it are reported.</p>}
          <ConditionPopup title={it.role === 'law' ? 'Edit domain law' : it.role === 'property' ? 'Edit expected property' : 'Edit initial condition'} e={it.when} onChange={(when) => set({ when })} vars={worldVariables(p)}
            note={<p className="muted">{it.role === 'law' ? 'Only add laws of the domain, not goals the design should achieve.' : 'Describe the state the system starts in.'}</p>} />
        </Field>
      )}
    </>
  )
}

function EntityFields({ it, set }: { it: ItemOf<'entity'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      {it.parent && (
        <Field single label="Relation to parent" hint="Specialisation: a kind of its parent, inheriting its attributes and operations. Part: a component of its parent.">
          <Select value={it.relation} onChange={(e) => set({ relation: e.target.value as typeof it.relation })}>
            <option value="specialisation">specialisation (is a kind of {p.items[it.parent]?.title.trim() || 'parent'})</option><option value="part">part (is part of {p.items[it.parent]?.title.trim() || 'parent'})</option>
          </Select>
        </Field>
      )}
      <Field single label="Instances" hint="Tick if the system has several of these. Conditions can then say ‘some’, ‘every’ or ‘no’ instance.">
        <label className="check"><input type="checkbox" checked={it.many} onChange={(e) => set({ many: e.target.checked })} /> several instances</label>
      </Field>
      {it.many && (
        <Field single label="Its instances…" hint="Whether each instance exists all the time, or only from the operation that creates it until one that deletes it.">
          {it.parent && it.relation === 'specialisation' && createdEntity(p, it.parent)
            ? <span className="muted">are created and deleted (as for {p.items[it.parent]?.title.trim() || 'the parent'})</span>
            : <Select value={it.lifecycle} onChange={(e) => set({ lifecycle: e.target.value as typeof it.lifecycle })}>{LIFECYCLES.map((l) => <option key={l} value={l}>{LIFECYCLE_TEXT[l]}</option>)}</Select>}
          {createdEntity(p, it.id) && (() => { const { creates, deletes } = lifeOps(p, it.id); return (
            <div className="reflist"><span className="muted">created by:</span>{creates.map((o) => <Ref key={o} id={o} />)}{!creates.length && <span className="muted">no operation yet</span>}
              {deletes.length > 0 && <><span className="muted">deleted by:</span>{deletes.map((o) => <Ref key={o} id={o} />)}</>}</div>) })()}
        </Field>
      )}
      <Field single label="Attributes" hint="Properties of this entity that can change over time (its world variables).">
        <OwnedVars vars={variablesIn(p, 'domain', it.id)} add="+ new attribute" onNew={() => addItemInDialog('variable', { layer: 'domain', parent: it.id })} />
        {generalisations(p, it.id).length > 0 && <div className="reflist"><span className="muted">inherited:</span>{attributesOf(p, it.id).filter((a) => a.inherited).map((a) => <span key={a.v.id} title={`from ${p.items[a.from]?.title}`}><Ref id={a.v.id} /></span>)}{!attributesOf(p, it.id).some((a) => a.inherited) && <span className="muted">none yet</span>}</div>}
        <ApplyStruct parent={it.id} />
      </Field>
      <Field single label="Operations" hint="What this entity can do, or what can happen to it. An operation changes world variables; a control action can carry it out.">
        <div className="reflist">
          {operationsOf(p, it.id).map((o) => <Ref key={o.id} id={o.id} />)}
          {inheritedOperations(p, it.id).length > 0 && <><span className="muted">inherited:</span>{inheritedOperations(p, it.id).map(({ o, from }) => <span key={o.id} title={`from ${p.items[from]?.title}`}><Ref id={o.id} /></span>)}</>}
          <button className="link" onClick={() => addItemInDialog('operation', { params: [{ name: it.title.trim().split(/\s+/).pop()!.toLowerCase() || 'x', entity: it.id }] })}><Icon name="plus" size={12} /> new operation</button>
        </div>
      </Field>
    </>
  )
}

function OperationFields({ it, set }: { it: ItemOf<'operation'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <Field single label="Spontaneous" hint="Tick if it can occur without a command, such as an event in the environment or a fault. Other operations happen only when a control action that carries them out is sent.">
        <label className="check"><input type="checkbox" checked={it.spontaneous} onChange={(e) => set({ spontaneous: e.target.checked })} /> may occur without a command</label>
      </Field>
      <Field single label="Parameters" hint="What the operation acts on. When it occurs in a trace, you choose the instance for each parameter.">
        <OpParamsSummary p={p} it={it} set={set} />
      </Field>
      <Field single label="Precondition" hint="When the operation is possible, judged on the state before it. Not when it is safe. Empty: always possible.">
        <PreSummary it={it} set={set} />
      </Field>
      <Field single label="Postcondition" hint="How the operation changes the world: one row per variable, x' = new value. Applied when the operation occurs in a trace.">
        <PostSummary it={it} set={set} />
      </Field>
      <Field single label="Duration" hint="How long it takes, such as 3 s. Empty: instantaneous.">
        <input placeholder="instantaneous" value={it.duration} onChange={(e) => set({ duration: e.target.value })} />
      </Field>
      {it.duration.trim() && (
        <Field single label="If interrupted" hint="Rows applied instead of the postcondition when the operation is interrupted. Empty: the trace decides.">
          <PostSummary it={it} set={set} field="interrupt" />
        </Field>
      )}
      <Field label="Realized by"><div className="reflist">{realizers(p, it.id).map((c) => <Ref key={c.id} id={c.id} />)}{!realizers(p, it.id).length && <span className="muted">no control action, feedback or information</span>}</div></Field>
    </>
  )
}

function DefinitionFields({ it, set }: { it: ItemOf<'definition'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <Field single label="Parameters" hint="What the condition is about. Inside the condition they are instance names; each use supplies instances for them.">
        <DefParamsSummary it={it} set={set} />
      </Field>
      <Field single label="Holds when" hint="A true / false condition over the parameters. Wherever it is used, it appears as the name with its arguments.">
        <DefBodySummary it={it} set={set} />
      </Field>
      <Field single label="Convert to variable" hint="A named condition is only shorthand. Make it a variable when a signal, belief or trace should be about it.">
        {promoteBlocker(p, it.id) ? <div style={{ color: 'var(--muted)' }}>Cannot be converted: {promoteBlocker(p, it.id)}</div> : <PromoteDefinition it={it} />}
      </Field>
    </>
  )
}

function VariableFields({ it, set }: { it: ItemOf<'variable'>; set: SetPatch }) {
  const p = useProject()
  const ownerKind = VARIABLE_OWNER[it.layer][0]
  const owners = ownerKind === 'node' ? itemsOfKind(p, 'node').filter((n) => n.role === 'controller') : ownerKind === 'entity' ? [...itemsOfKind(p, 'entity'), ...itemsOfKind(p, 'relationship')] : ownerKind === 'feedback' ? [...itemsOfKind(p, 'feedback'), ...itemsOfKind(p, 'information')] : itemsOfKind(p, ownerKind)
  const world = worldVariables(p).filter((v) => v.id !== it.id)
  const pickLayer = (l: VariableLayer) => {
    const cur = it.parent ? p.items[it.parent] : null
    const k = VARIABLE_OWNER[l][0]
    const parent = cur && VARIABLE_OWNER[l].includes(cur.kind) ? cur.id : (k === 'node' ? itemsOfKind(p, 'node').find((n) => n.role === 'controller') : itemsOfKind(p, k)[0])?.id ?? null
    commit((q) => setLayer(q, it.id, l, parent))
  }
  return (
    <>
      <Field label="Layer" hint={LAYER_HINTS[it.layer]}>
        <ChoicePicker options={VARIABLE_LAYERS} value={it.layer} onPick={pickLayer} label={(l) => VARIABLE_LAYER_LABELS[l]} icon={(l) => <LayerIcon layer={l} size={16} />} />
      </Field>
      <Field label={ownerKind === 'entity' ? 'Owner (entity or relationship)' : ownerKind === 'feedback' ? 'Carried by feedback or information' : 'Controller'}>
        <SingleRef prompt={ownerKind === 'entity' ? 'Which entity or relationship owns this variable?' : ownerKind === 'feedback' ? 'Which feedback carries this variable?' : 'Which controller holds this variable?'} value={it.parent} options={owners} onChange={(v) => v && set({ parent: v })} />
      </Field>
      {(it.layer === 'signal' || it.layer === 'belief') && (
        <LinkField it={it} f="about" set={set} label="About (world variable)" hint="The actual state this observation or belief refers to." options={world} />
      )}
      {it.layer === 'domain' && (
        <Field label="Definition" hint="What this variable means (type @ to refer to an item).">
          <RichText value={it.definition} onChange={(v) => set({ definition: v }, 'definition')} rows={2} />
        </Field>
      )}
      {it.layer === 'domain' && (
        <Field label="Computed from parts" hint="The value follows from more detailed world variables. The first rule that holds decides.">
          <RulesSummary it={it} set={set} />
        </Field>
      )}
      {isWorld(it) && it.struct && <p className="hint">This is the field <b>{it.struct.path}</b> of the structured type <b>{it.struct.type}</b> (instance {it.struct.name}). To change its type, states or title, edit the type under Domain model → Types.</p>}
      <VariableLinks v={it} />
      <Field label="Type">
        <DataTypeSelect x={it} own="only for this variable" onChange={(patch) => commit((q) => updateItem(q, it.id, patch as Patch<'variable'>))} />
        {(it.type === 'enum' || it.type === 'set') && (
          <Field label={it.type === 'set' ? 'Members from' : 'States'} hint={it.type === 'set' ? 'The value is a set of these states, written {a, b} in traces (empty: {}). Conditions ask whether it contains a state, how many members it has, or compare it with another set; a postcondition may add or remove a member (including / excluding).' : it.enumType ? undefined : 'The values this variable can take.'}>
            <EnumTypePicker x={it} name={it.title} onChange={(patch) => commit((q) => updateItem(q, it.id, patch))}>
              {!it.enumType && <EditPopup title={`States of ${it.title || 'variable'}`} lines={it.states} empty="No states" button="Edit states…"><StringList value={it.states} onChange={(v) => set({ states: v }, 'states')} placeholder="State" addLabel="Add state" /></EditPopup>}
            </EnumTypePicker>
          </Field>
        )}
        {it.type === 'range' && <RangeFields v={it} />}
        {it.type === 'period' && (
          <Field label="Timestamp type" hint="A period runs from one timestamp to another; both ends are values of this ordered symbolic type (written start..end in traces, e.g. t3..t8). Conditions can ask whether a period contains a timestamp or another period, overlaps one, or lies before or after one.">
            <SymbolicPicker x={it} onChange={(patch) => commit((q) => updateItem(q, it.id, patch))} />
          </Field>
        )}
        {it.type === 'symbolic' && (
          <Field label="Symbolic type" hint="Values that are plain symbols, typed freely in traces and conditions. They can be compared with ‘is’ / ‘is not’, and with ‘less than’ / ‘greater than’ if ordered.">
            <SymbolicPicker x={it} onChange={(patch) => commit((q) => updateItem(q, it.id, patch))} />
          </Field>
        )}
      </Field>
    </>
  )
}

function RelationshipFields({ it, set }: { it: ItemOf<'relationship'>; set: SetPatch }) {
  const p = useProject()
  const setEnd = (i: number, patch: Partial<RelEnd>) => set({ ends: it.ends.map((e, j) => (j === i ? { ...e, ...patch } : e)) })
  return (
    <>
      <div className="field" style={{ display: 'grid', gridTemplateColumns: 'auto max-content 1fr', alignItems: 'center', columnGap: 8 }}>
        {it.ends.map((e, i) => (
          <Fragment key={i}>
            {i > 0 && <><span /><span style={{ color: 'var(--muted)', lineHeight: 1, paddingLeft: 12 }}>↓</span><span /></>}
            <span>{i ? 'To' : 'From'}</span>
            <div style={{ minWidth: 0 }}><SingleRef prompt={`Which entity is at the ${i ? 'second' : 'first'} end?`} value={e.entity || null} options={itemsOfKind(p, 'entity')} onChange={(v) => setEnd(i, { entity: v ?? '' })} /></div>
            <div><CardSelect value={e.card} onChange={(v) => setEnd(i, { card: v })} /></div>
            <span />
            <input value={e.role} placeholder={`Role (default ${p.items[e.entity]?.title.trim() || 'entity'})`} onChange={(ev) => setEnd(i, { role: ev.target.value })} style={{ gridColumn: '2 / 4' }} />
          </Fragment>
        ))}
      </div>
      <Field single label="Reads as" hint="How conditions phrase this relationship, with {1}, {2}, … for its ends. Empty: ‘{1} title {2}’.">
        <input value={it.reading} placeholder={defaultReading(it)} onChange={(ev) => set({ reading: ev.target.value })} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          {it.ends.map((e, i) => <button key={i} type="button" className="chip" onClick={() => set({ reading: `${it.reading}${/\s$/.test(it.reading) || !it.reading ? '' : ' '}{${i + 1}}` })}>{`{${i + 1}}`} {endName(p, e)}</button>)}
        </div>
        <div style={{ color: readingValid(it) || !it.reading.trim() ? 'var(--muted)' : 'var(--warn, #b45309)', marginTop: 4 }}>{readingValid(it) || !it.reading.trim() ? 'Reads: ' : 'Missing an end, default used: '}{readRel(it, it.ends.map((e) => endName(p, e)))}</div>
      </Field>
      <Field single label="Over time, it…" hint="Says which operations to expect: one that makes it and one that ends it (can start and end), only one that makes it (a record, such as ‘has seen’), or none (structure). Validation checks it both ways.">
        <Select value={it.lifetime} onChange={(e) => set({ lifetime: e.target.value as typeof it.lifetime })}>
          {LIFETIMES.map((l) => <option key={l} value={l}>{l === 'undecided' ? '(not decided)' : LIFETIME_TEXT[l]}</option>)}
        </Select>
      </Field>
      <Field single label="Variables" hint="Properties of the link itself. Whether the relationship holds is already available as a yes/no variable.">
        <OwnedVars vars={variablesIn(p, 'domain', it.id).filter((v) => v.id !== predicateOf(p, it.id)?.id)} add="+ new variable" onNew={() => addItemInDialog('variable', { layer: 'domain', parent: it.id })} />
        <ApplyStruct parent={it.id} />
      </Field>
    </>
  )
}

function NodeFields({ it, set }: { it: ItemOf<'node'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <EnumField it={it} f="role" set={set} label="Role" />
      <LinkField it={it} f="entities" set={set} label="Domain entities" hint="The domain entities this element stands for." />
      {it.role === 'controller' && (
        <>
          <Field label="Process model (beliefs)" hint="What this controller believes about the world, updated by signals on its incoming feedback.">
            <OwnedVars vars={beliefsOf(p, it.id)} add="+ belief about…" prompt="Which world variable does this controller hold a belief about?" options={worldVariables(p).filter((v) => !beliefsAbout(p, it.id, v.id).length)} onAdd={(w) => commit((q) => addBelief(q, it.id, w).project)} />
          </Field>
          <Field single label="Variable editor" hint="Edit this controller’s beliefs, signals and internal state together."><ControllerEditorButton id={it.id} /></Field>
          <Field label="Internal state" hint="The controller’s own state, such as modes, timers and counters.">
            <OwnedVars vars={variablesIn(p, 'internal', it.id)} add="+ new internal variable" onNew={() => addItemInDialog('variable', { layer: 'internal', parent: it.id })} />
          </Field>
        </>
      )}
      {it.nudge && <button onClick={() => set({ nudge: null })}>Reset manual position</button>}
    </>
  )
}

function LinkFields({ it, set }: { it: ItemOf<'ca' | 'feedback' | 'information'>; set: SetPatch }) {
  const p = useProject()
  const labels = useLabels()
  return (
    <>
      <div className="fromto">
        <LinkField it={it} f="from" set={set} label="From" />
        <LinkField it={it} f="to" set={set} label="To" />
      </div>
      {it.kind === 'information' && <div className="muted">Information passed between elements, usually controllers, outside control and feedback. Drawn as a sideways arrow.</div>}
      {it.kind === 'feedback' && (
        <Field label="Sensor" hint="The sensor that produces this feedback, shown on the arrow.">
          <input value={it.sensor} onChange={(e) => set({ sensor: e.target.value }, 'sensor')} />
        </Field>
      )}
      {it.kind === 'ca' && (
        <Field label="Actuator" hint="The actuator that carries out this control action, shown on the arrow.">
          <input value={it.actuator} onChange={(e) => set({ actuator: e.target.value }, 'actuator')} />
        </Field>
      )}
      {(it.kind === 'feedback' || it.kind === 'information') && (
        <Field label="Signals" hint={it.kind === 'feedback' ? 'What this feedback reports, each about a world variable. The receiving controller automatically gets a matching belief.' : 'What this information tells the receiver about a world variable. The receiving controller automatically gets a matching belief.'}>
          <OwnedVars vars={signalsOf(p, it.id)} add="+ reports on…" prompt="Which world variable does this feedback report on?" options={worldVariables(p).filter((v) => !signalsOf(p, it.id).some((x) => aboutOf(x) === v.id))} onAdd={(w) => commit((q) => addSignal(q, it.id, w).project)} />
        </Field>
      )}
      {it.kind === 'ca' && (
        <LinkField it={it} f="affects" set={set} label="Affects (controlled variables)" hint="Variables this action changes: world variables, or the beliefs and internal state of the receiving controller." options={[...worldVariables(p), ...affectable(p, it.to)]} />
      )}
      {(it.kind === 'feedback' || it.kind === 'information') && (
        <Field label="Operation" hint="Optional: the operation this arrow is (sensing or reporting). Its rows set the signals, or a controller's beliefs or internal state; a trace event on the arrow is that operation occurring, and the search for ways to a hazard can take it.">
          <Select value={it.operation ?? ''} onChange={(e) => set({ operation: (e.target.value || null) as Id<'operation'> | null })}>
            <option value="">— none —</option>
            {itemsOfKind(p, 'operation').map((o) => <option key={o.id} value={o.id}>{opSignature(p, o)}</option>)}
          </Select>
        </Field>
      )}
      {it.kind === 'ca' && (
        <Field label="Improper execution" hint="Besides why a UCA happens, STPA asks why this action may not be executed properly (actuator, delay, controlled process). Declare that no such scenarios are needed to silence the validation finding.">
          <label><input type="checkbox" checked={it.noScenarios} onChange={(e) => set({ noScenarios: e.target.checked })} /> No scenarios needed</label>
          {it.noScenarios && <input placeholder="Reason" value={it.noScenariosReason} onChange={(e) => set({ noScenariosReason: e.target.value }, 'noScenariosReason')} />}
        </Field>
      )}
      {it.kind === 'ca' && (
        <Field label="Control algorithm" hint="Optional: when the controller sends this action, as a condition over its beliefs and internal variables (what it knows). The search for ways to a hazard then sends it only where this holds, and a trace that sends it elsewhere is flagged.">
          <ConditionPopup title="Edit control algorithm" e={it.algorithm} onChange={(algorithm) => set({ algorithm })} vars={affectable(p, it.from)}
            note={<p className="muted">Only what the controller knows: its beliefs and internal variables. A wrong belief that makes this true at the wrong time is a causal scenario.</p>} />
        </Field>
      )}
      {it.kind === 'ca' && (
        <Field label="Domain operation">
          <Select value={it.operation ?? ''} onChange={(e) => set({ operation: e.target.value || null })}>
            <option value="">— none —</option>
            {itemsOfKind(p, 'operation').map((o) => <option key={o.id} value={o.id}>{opSignature(p, o)}</option>)}
          </Select>
          {it.operation && p.items[it.operation]?.kind === 'operation' && (p.items[it.operation] as ItemOf<'operation'>).pre && <div className="muted">Pre: {renderText(labels, printExpr(elideAt(p, (p.items[it.operation] as ItemOf<'operation'>).pre!, opCtx(p, p.items[it.operation] as ItemOf<'operation'>).bindings), mention))}</div>}
          {it.operation && p.items[it.operation]?.kind === 'operation' && (p.items[it.operation] as ItemOf<'operation'>).post.length > 0 && <div className="muted">Post: {(p.items[it.operation] as ItemOf<'operation'>).post.map((r) => renderText(labels, printExpr(elideAt(p, r, opCtx(p, p.items[it.operation!] as ItemOf<'operation'>).bindings), mention))).join('; ')}</div>}
        </Field>
      )}
      {it.kind === 'ca' && (
        <EnumField it={it} f="duration" set={set} label="Duration" labels={DURATION_LABELS} />
      )}
      {it.kind === 'ca' && it.operation && (
        <Field label="Actuation" hint="Ideal: sending the action is the operation occurring. Explicit: the action is only a command, and the actuator should respond with the operation; a trace can show it failing to.">
          <Select value={it.actuation} onChange={(e) => set({ actuation: e.target.value as Actuation })}>{ACTUATIONS.map((d) => <option key={d} value={d}>{ACTUATION_LABELS[d]}</option>)}</Select>
          {it.actuation === 'explicit' && <input className="ev-arg" placeholder="latency, e.g. 200 ms" value={it.latency} onChange={(e) => set({ latency: e.target.value })} title="Longest time from command to effect" />}
        </Field>
      )}
      {it.kind === 'ca' && <Field label="Parameters" hint="Values the action carries. UCAs can refer to them."><ParamsSummary params={it.params} ca={it.id} onChange={(params) => set({ params })} /></Field>}
      {it.kind === 'ca' && (
        <Field label="Guide words not applicable">
          {GUIDE_WORDS.filter((g) => guideApplies(it, g)).map((g) => {
            const n = it.notApplicable.find((x) => x.guide === g)
            const upd = (next: typeof it.notApplicable) => set({ notApplicable: next })
            return (
              <div key={g} className="na-row">
                <label><input type="checkbox" checked={!!n} onChange={(e) => upd(e.target.checked ? [...it.notApplicable, { guide: g, reason: '' }] : it.notApplicable.filter((x) => x.guide !== g))} /> {GUIDE_WORD_LABELS[g]}</label>
                {n && <input placeholder="Reason" value={n.reason} onChange={(e) => upd(it.notApplicable.map((x) => (x.guide === g ? { ...x, reason: e.target.value } : x)))} />}
              </div>
            )
          })}
        </Field>
      )}
      {(it.bend || it.labelShift) && <button onClick={() => set({ bend: null, labelShift: null })}>Reset manual routing</button>}
    </>
  )
}

function UcaFields({ it, set }: { it: ItemOf<'uca'>; set: SetPatch }) {
  const p = useProject()
  const labels = useLabels()
  return (
    <>
      <LinkField it={it} f="ca" set={set} label="Control action" />
      <EnumField it={it} f="guide" set={set} label="Guide word" labels={GUIDE_WORD_LABELS} />
      <Field label="Context">
        <ContextSummary it={it} set={set} />
      </Field>
      {p.items[it.ca]?.kind === 'ca' && (p.items[it.ca] as ItemOf<'ca'>).params.length > 0 && <Field label="Parameters"><ArgsSummary ca={p.items[it.ca] as ItemOf<'ca'>} uca={it} set={set} /></Field>}
      <Field single label="Statement" hint="Generated from the fields above. Type to replace it; clear it to generate it again.">
        <textarea rows={3} value={it.override || generateUcaText(p, labels, it)} onChange={(e) => set({ override: e.target.value }, 'override')} />
      </Field>
      <LinkField it={it} f="hazards" set={set} label="Hazards (leaf)" options={leafHazards(p, it.hazards)} />
      <UcaRefinement it={it} set={set} />
      <Field label="Controller constraint"><RichText value={it.constraint} onChange={(v) => set({ constraint: v }, 'constraint')} rows={2} /></Field>
    </>
  )
}

function ScenarioFields({ it, set }: { it: ItemOf<'scenario'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <Field label="Kind of scenario">
        <Select value={it.scenarioType} onChange={(e) => {
          const t = e.target.value as ScenarioType
          commit((q) => setScenarioType(q, it.id, t, t === 'uca' ? itemsOfKind(p, 'uca')[0]?.id ?? null : itemsOfKind(p, 'ca')[0]?.id ?? null))
        }}>
          {SCENARIO_TYPES.map((t) => <option key={t} value={t}>{SCENARIO_TYPE_LABELS[t]}</option>)}
        </Select>
      </Field>
      {it.scenarioType === 'uca' ? (
        <LinkField it={it} f="uca" set={set} label="Unsafe control action" />
      ) : (
        <>
          <LinkField it={it} f="ca" set={set} label="Control action" />
          <LinkField it={it} f="hazards" set={set} label="Hazards (leaf)" hint="The control action is issued but not carried out properly. Which hazards can that lead to?" options={leafHazards(p, it.hazards)} />
        </>
      )}
      <Field label="Causal factor">
        <Select value={it.cause} onChange={(e) => set({ cause: e.target.value as Cause | '' })}>
          <option value="">—</option>
          {CAUSES[it.scenarioType].map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
      </Field>
      <LinkField it={it} f="element" set={set} label="Where in the control structure" none="— not specified —" />
      <Field single label="Title"><TextInput multiline value={it.title} onChange={(v) => set({ title: v }, 'title')} /></Field>
      <label className="check"><input type="checkbox" checked={it.adversarial} onChange={(e) => set({ adversarial: e.target.checked })} /> Adversarial (STPA-Sec)</label>
      {p.meta.strideEnabled && (
        <Field label="STRIDE">
          <div className="stride">
            {STRIDE.map((s) => (
              <label key={s} className="check"><input type="checkbox" checked={it.stride.includes(s)} onChange={() => set({ stride: toggled(it.stride, s) })} /> {s}</label>
            ))}
          </div>
        </Field>
      )}
      <Field label="Threat description"><RichText value={it.threat} onChange={(v) => set({ threat: v }, 'threat')} rows={2} /></Field>
      <div className="two">
        <Field label="Severity (1–5)"><Rating v={it.severity} on={(v) => set({ severity: v })} /></Field>
        <Field label="Likelihood (1–5)"><Rating v={it.likelihood} on={(v) => set({ likelihood: v })} /></Field>
      </div>
    </>
  )
}


