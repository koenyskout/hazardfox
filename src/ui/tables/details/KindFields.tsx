import { ControllerEditorButton } from '../../formal/VariableMap'
import { Select } from '../../common/Select'
import { WhenView } from '../../common/WhenView'
import { ConditionEditor } from '../../condition/ExprEditor'
import { elideAt, printExpr } from '../../../model/lang/text'
import { renderText, defaultReading, readingValid, readRel, endName } from '../../../model/core/labels'
import { affectable, attributesOf, generalisations, beliefsAbout, beliefsOf, predicateOf, signalsOf, variablesIn, worldVariables } from '../../../model/core/relations'
import { addBelief, addSignal, setLayer } from '../../../model/formal/formal'
import { VARIABLE_OWNER } from '../../../model/core/tree'
import { guideApplies } from '../../../model/analysis/uca'
import { inheritedOperations, opSignature, operationsOf, opCtx } from '../../../model/formal/operations'
import { type RelEnd, VARIABLE_LAYERS, VARIABLE_LAYER_LABELS, type VariableLayer, CAUSES, ACTUATIONS, ACTUATION_LABELS, type Actuation, DURATIONS, DURATION_LABELS, type Duration, GUIDE_WORD_LABELS, GUIDE_WORDS, NODE_ROLES, REQUIREMENT_TYPES, SCENARIO_TYPE_LABELS, SCENARIO_TYPES, STRIDE, type Cause, type GuideWord, type Id, type Project, type Item, type ItemOf, type NodeRole, type Patch, type RequirementType, type ScenarioType, isWorld, aboutOf, ASSUMPTION_ROLES, type AssumptionRole } from '../../../model/core/types'
import { effectiveLosses, inheritedLosses } from '../../../model/core/derived'
import { updateItem, setScenarioType, promoteBlocker } from '../../../model/core/ops'
import { ApplyStruct, DataTypeSelect, SymbolicPicker } from '../../formal/RangeTypes'
import { generateUcaText } from '../../../model/analysis/uca'
import { itemsOfKind, isLeaf } from '../../../model/core/tree'
import { mention } from '../../../model/core/mention'
import { addItemInDialog, commit, toggled, useLabels, useProject } from '../../common/hooks'
import { Icon, LayerIcon } from '../../../render/Icon'
import { StringList } from '../../common/StringList'
import { Fragment } from 'react'
import { ChoicePicker } from '../../common/Picker'
import { Field, RefList, RichText, SingleRef, TextInput } from '../../common/Fields'
import { Ref } from '../../common/Ref'
import { CardSelect, EditPopup, LAYER_HINTS, ROLE_LABELS, Rating, SetPatch } from './shared'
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
        <RefList value={it.lossLinks} options={itemsOfKind(p, 'loss').filter((l) => !eff.includes(l.id) || it.lossLinks.includes(l.id))} onChange={(v) => set({ lossLinks: v })} />
      </Field>
      <Field label="System / environment state" hint="World variables whose values, in the worst-case environment, make this a hazard.">
        <RefList value={it.variables} options={worldVariables(p)} onChange={(v) => set({ variables: v })} />
      </Field>
      <Field label="Hazardous condition" hint="Conditions on world variables; the hazard is the state in which all of them hold.">
        <HazardCondition it={it} set={set} />
      </Field>
      <label className="check"><input type="checkbox" checked={it.security} onChange={(e) => set({ security: e.target.checked })} /> Security-related (STPA-Sec)</label>
      {!isLeaf(p, it.id) && <p className="hint">This hazard has sub-hazards. Link UCAs and constraints to the sub-hazards instead.</p>}
    </>
  )
}

function ConstraintFields({ it, set }: { it: ItemOf<'constraint'>; set: SetPatch }) {
  const p = useProject()
  return (
    <Field label="Prevents hazards (leaf hazards)">
      <RefList value={it.hazards} options={leafHazards(p, it.hazards)} onChange={(v) => set({ hazards: v })} />
    </Field>
  )
}

function RequirementFields({ it, set }: { it: ItemOf<'requirement'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <Field label="Type">
        <Select value={it.type} onChange={(e) => set({ type: e.target.value as RequirementType })}>{REQUIREMENT_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>
      </Field>
      <Field label="Derived from">
        <RefList value={it.sources} options={[...itemsOfKind(p, 'constraint'), ...itemsOfKind(p, 'scenario'), ...itemsOfKind(p, 'uca')]} onChange={(v) => set({ sources: v })} />
      </Field>
    </>
  )
}

function AssumptionFields({ it, set }: { it: ItemOf<'assumption'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <Field label="About"><RefList value={it.about} options={Object.values(p.items).filter((o) => o.id !== it.id)} onChange={(v) => set({ about: v })} /></Field>
      <Field single label="Kind" hint="Optional. A note is plain text. A domain law or an initial condition can be made precise, so the solver can use it.">
        <Select value={it.role} onChange={(e) => set({ role: e.target.value as AssumptionRole })}>
          {ASSUMPTION_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </Select>
      </Field>
      {it.role !== 'note' && (
        <Field single label={it.role === 'invariant' ? 'Law (holds in every state)' : 'Initial condition (holds at the start)'}>
          {it.role === 'invariant' && <p className="muted"><b>Only domain laws, never goals.</b> A law is something the world guarantees (physics, contract, a rule that cannot be broken), e.g. ‘a door is never open while the train moves’ only if the world enforces it. A goal such as ‘the door must stay closed’ belongs in a hazard or constraint. A law that is too strong hides real findings: the solver will treat violations as impossible.</p>}
          {it.role === 'initial' && <p className="muted">What is true when the system starts. It is a fact about the start state, not a goal; the solver searches for ways to reach a hazard from it.</p>}
          <EditPopup title={it.role === 'invariant' ? 'Edit domain law' : 'Edit initial condition'} lines={[]} empty="No condition yet" button="Edit condition…" view={<WhenView e={it.when} />}>
            <p className="muted">{it.role === 'invariant' ? 'Only add laws of the domain, not goals the design should achieve.' : 'Describe the state the system starts in.'}</p>
            <ConditionEditor e={it.when} onChange={(when) => set({ when })} vars={worldVariables(p)} />
          </EditPopup>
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
        <Field single label="Relation to parent" hint="Specialisation (is-a): this entity is a kind of its parent and inherits its attributes and operations. Part (part-of): it is a component of its parent.">
          <Select value={it.relation} onChange={(e) => set({ relation: e.target.value as typeof it.relation })}>
            <option value="specialisation">specialisation (is a kind of {p.items[it.parent]?.title.trim() || 'parent'})</option><option value="part">part (is part of {p.items[it.parent]?.title.trim() || 'parent'})</option>
          </Select>
        </Field>
      )}
      <Field single label="Instances" hint="Tick if the system contains several of these (e.g. trains). Conditions on its attributes can then say ‘some’, ‘every’ or ‘no’ instance.">
        <label className="check"><input type="checkbox" checked={it.many} onChange={(e) => set({ many: e.target.checked })} /> several instances</label>
      </Field>
      <Field single label="Attributes" hint="The properties of this entity that can change over time (its world variables).">
        <OwnedVars vars={variablesIn(p, 'domain', it.id)} add="+ new attribute" onNew={() => addItemInDialog('variable', { layer: 'domain', parent: it.id })} />
        {generalisations(p, it.id).length > 0 && <div className="reflist"><span className="muted">inherited:</span>{attributesOf(p, it.id).filter((a) => a.inherited).map((a) => <span key={a.v.id} title={`from ${p.items[a.from]?.title}`}><Ref id={a.v.id} /></span>)}{!attributesOf(p, it.id).some((a) => a.inherited) && <span className="muted">none yet</span>}</div>}
        <ApplyStruct parent={it.id} />
      </Field>
      <Field single label="Operations" hint="Things this entity can do, or that can happen to it. An operation can change world variables, and a control action can carry it out. Optional.">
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
      <Field single label="Spontaneous" hint="Whether it may occur without a command: exogenous events (a person steps into the doorway) and actuator faults. Other operations happen only when a control action realizing them is sent; in a trace, a change that neither a command nor a spontaneous operation explains is reported.">
        <label className="check"><input type="checkbox" checked={it.spontaneous} onChange={(e) => set({ spontaneous: e.target.checked })} /> may occur without a command</label>
      </Field>
      <Field single label="Parameters" hint="What the operation acts on, e.g. gate: Gate. When the operation occurs in a trace, you choose which instance each parameter refers to.">
        <OpParamsSummary p={p} it={it} set={set} />
      </Field>
      <Field single label="Precondition" hint="When the operation is possible at all (any all-of / any-of / not / if condition over the state before it, and the parameters). Not when it is safe. Empty: always possible. In a trace an operation that occurs where this is false is flagged. Optional.">
        <PreSummary it={it} set={set} />
      </Field>
      <Field single label="Postcondition" hint="How the operation changes the world: x' = value for the new value. In a trace the rows apply when the operation (or a control action that carries it out) occurs. Optional.">
        <PostSummary it={it} set={set} />
      </Field>
      <Field single label="Duration" hint="How long it takes, e.g. 3 s. Empty: instantaneous. With numeric step times in a trace, the postcondition applies at the first step at or after start + duration, unless an 'interrupted' event on the operation comes first. Optional.">
        <input placeholder="instantaneous" value={it.duration} onChange={(e) => set({ duration: e.target.value })} />
      </Field>
      {it.duration.trim() && (
        <Field single label="If interrupted" hint="Rows (like the postcondition) that apply instead of it when the operation is interrupted, e.g. the door stays partly open. Empty: the trace says what the state is.">
          <PostSummary it={it} set={set} field="interrupt" />
        </Field>
      )}
      <Field label="Realized by"><div className="reflist">{itemsOfKind(p, 'ca').filter((c) => c.operation === it.id).map((c) => <Ref key={c.id} id={c.id} />)}{!itemsOfKind(p, 'ca').some((c) => c.operation === it.id) && <span className="muted">no control action</span>}</div></Field>
    </>
  )
}

function DefinitionFields({ it, set }: { it: ItemOf<'definition'>; set: SetPatch }) {
  const p = useProject()
  return (
    <>
      <Field single label="Parameters" hint="What the condition is about, e.g. o: Order. Inside the body they are instance names; a use passes names in scope for them.">
        <DefParamsSummary it={it} set={set} />
      </Field>
      <Field single label="Holds when" hint="A true / false condition over the parameters, using the same building blocks as any condition. Wherever it is used, it reads as ‘name(arguments)’ and means exactly this.">
        <DefBodySummary it={it} set={set} />
      </Field>
      <Field single label="Convert to variable" hint="A condition is only shorthand. Make it a variable (computed from this condition) when something should sense or believe it, or when a trace should show it. Every use then reads ‘variable = true’.">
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
        <SingleRef value={it.parent} options={owners} onChange={(v) => v && set({ parent: v })} />
      </Field>
      {(it.layer === 'signal' || it.layer === 'belief') && (
        <Field label="About (world variable)" hint="The actual state this observation or belief refers to.">
          <SingleRef value={it.about} options={world} onChange={(v) => set({ about: v })} />
        </Field>
      )}
      {it.layer === 'domain' && (
        <Field label="Definition" hint="Optional: what this variable means, e.g. how it follows from other variables (type @ to refer to one).">
          <RichText value={it.definition} onChange={(v) => set({ definition: v }, 'definition')} rows={2} />
        </Field>
      )}
      {it.layer === 'domain' && (
        <Field label="Computed from parts" hint="The value follows from more detailed world variables. Rules are checked in order; the first one that holds decides the value.">
          <RulesSummary it={it} set={set} />
        </Field>
      )}
      {isWorld(it) && it.struct && <p className="hint">This is the field <b>{it.struct.path}</b> of the structured type <b>{it.struct.type}</b> (instance {it.struct.name}). To change its type, states or title, edit the type under Domain model → Types.</p>}
      <VariableLinks v={it} />
      <Field label="Type">
        <DataTypeSelect x={it} own="only for this variable" onChange={(patch) => commit((q) => updateItem(q, it.id, patch as Patch<'variable'>))} />
        {it.type === 'enum' && (
          <Field label="States" hint={it.enumType ? undefined : 'The values this variable can take.'}>
            <EnumTypePicker x={it} name={it.title} onChange={(patch) => commit((q) => updateItem(q, it.id, patch))}>
              {!it.enumType && <EditPopup title={`States of ${it.title || 'variable'}`} lines={it.states} empty="No states" button="Edit states…"><StringList value={it.states} onChange={(v) => set({ states: v }, 'states')} placeholder="State" addLabel="Add state" /></EditPopup>}
            </EnumTypePicker>
          </Field>
        )}
        {it.type === 'range' && <RangeFields v={it} />}
        {it.type === 'symbolic' && (
          <Field label="Symbolic type" hint="Values without further meaning, written as symbols such as t1 or id7 in traces. They can always be compared with ‘is’ / ‘is not’; if ordered, also with ‘less than’ / ‘greater than’. Compare with a symbol or with another variable of the same type.">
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
            <div style={{ minWidth: 0 }}><SingleRef value={e.entity || null} options={itemsOfKind(p, 'entity')} onChange={(v) => setEnd(i, { entity: v ?? '' })} /></div>
            <div><CardSelect value={e.card} onChange={(v) => setEnd(i, { card: v })} /></div>
            <span />
            <input value={e.role} placeholder={`Role (default ${p.items[e.entity]?.title.trim() || 'entity'})`} onChange={(ev) => setEnd(i, { role: ev.target.value })} style={{ gridColumn: '2 / 4' }} />
          </Fragment>
        ))}
      </div>
      <Field single label="Reads as" hint="How conditions phrase this relationship; the ends are {1}, {2}, …. Use a verb phrase, e.g. ‘{1} is approaching {2}’. Empty: ‘{1} title {2}’.">
        <input value={it.reading} placeholder={defaultReading(it)} onChange={(ev) => set({ reading: ev.target.value })} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          {it.ends.map((e, i) => <button key={i} type="button" className="chip" onClick={() => set({ reading: `${it.reading}${/\s$/.test(it.reading) || !it.reading ? '' : ' '}{${i + 1}}` })}>{`{${i + 1}}`} {endName(p, e)}</button>)}
        </div>
        <div style={{ color: readingValid(it) || !it.reading.trim() ? 'var(--muted)' : 'var(--warn, #b45309)', marginTop: 4 }}>{readingValid(it) || !it.reading.trim() ? 'Reads: ' : 'Missing an end, default used: '}{readRel(it, it.ends.map((e) => endName(p, e)))}</div>
      </Field>
      <Field single label="Variables" hint="Properties of the link as a whole, e.g. the distance between the two entities. Whether the relationship holds at all is already available as a yes/no variable in contexts, beliefs and traces. If an end has several instances, conditions can say ‘some’, ‘every’ or ‘no’ link.">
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
      <Field label="Role">
        <Select value={it.role} onChange={(e) => set({ role: e.target.value as NodeRole })}>{NODE_ROLES.map((r) => <option key={r}>{r}</option>)}</Select>
      </Field>
      <Field label="Domain entities" hint="The domain entities this element stands for. A physical process may involve several."><RefList value={it.entities} options={itemsOfKind(p, 'entity')} onChange={(v) => set({ entities: v })} /></Field>
      {it.role === 'controller' && (
        <>
          <Field label="Process model (beliefs)" hint="What this controller believes about the world. Beliefs are updated by the signals on its incoming feedback.">
            <OwnedVars vars={beliefsOf(p, it.id)} add="+ belief about…" options={worldVariables(p).filter((v) => !beliefsAbout(p, it.id, v.id).length)} onAdd={(w) => commit((q) => addBelief(q, it.id, w).project)} />
          </Field>
          <Field single label="Variable editor" hint="Edit beliefs, signals and internal state of this controller in one table."><ControllerEditorButton id={it.id} /></Field>
          <Field label="Internal state" hint="The controller’s own state: modes, timers and counters.">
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
  const nodes = itemsOfKind(p, 'node')
  return (
    <>
      <div className="fromto">
        <Field label="From"><SingleRef value={it.from || null} options={nodes} onChange={(v) => set({ from: v ?? '' })} /></Field>
        <Field label="To"><SingleRef value={it.to || null} options={nodes} onChange={(v) => set({ to: v ?? '' })} /></Field>
      </div>
      {it.kind === 'information' && <div className="muted">Other information passed between elements (usually controllers, at any level; also processes or the environment) outside a control / feedback relationship (STPA Handbook, Fig. 2.13). Drawn as a sideways arrow.</div>}
      {it.kind === 'feedback' && (
        <Field label="Sensor" hint="Optional: the sensor that produces this feedback. Shown as a marker on the arrow.">
          <input value={it.sensor} onChange={(e) => set({ sensor: e.target.value }, 'sensor')} />
        </Field>
      )}
      {it.kind === 'ca' && (
        <Field label="Actuator" hint="Optional: the actuator that carries out this control action. Shown as a marker on the arrow.">
          <input value={it.actuator} onChange={(e) => set({ actuator: e.target.value }, 'actuator')} />
        </Field>
      )}
      {(it.kind === 'feedback' || it.kind === 'information') && (
        <Field label="Signals" hint={it.kind === 'feedback' ? 'What this feedback reports, each about a world variable. The receiving controller automatically gets a matching belief.' : 'What this information tells the receiver about a world variable (e.g. a peer reporting a state it observed). The receiving controller gets a matching belief and may use it in its process model.'}>
          <OwnedVars vars={signalsOf(p, it.id)} add="+ reports on…" options={worldVariables(p).filter((v) => !signalsOf(p, it.id).some((x) => aboutOf(x) === v.id))} onAdd={(w) => commit((q) => addSignal(q, it.id, w).project)} />
        </Field>
      )}
      {it.kind === 'ca' && (
        <Field label="Affects (controlled variables)" hint="Variables this action changes: world variables, or the internal state and beliefs of the controller that receives the action.">
          <RefList value={it.affects} options={[...worldVariables(p), ...affectable(p, it.to)]} onChange={(v) => set({ affects: v })} />
        </Field>
      )}
      {it.kind === 'ca' && (
        <Field label="Domain operation">
          <Select value={it.operation ?? ''} onChange={(e) => set({ operation: e.target.value || null })}>
            <option value="">— none —</option>
            {itemsOfKind(p, 'operation').map((o) => <option key={o.id} value={o.id}>{opSignature(p, o)}</option>)}
          </Select>
          {it.operation && p.items[it.operation]?.kind === 'operation' && (p.items[it.operation] as ItemOf<'operation'>).pre && <div className="muted">Pre: {renderText(labels, printExpr(elideAt(p, (p.items[it.operation] as ItemOf<'operation'>).pre!, opCtx(p, p.items[it.operation] as ItemOf<'operation'>).scope), mention))}</div>}
          {it.operation && p.items[it.operation]?.kind === 'operation' && (p.items[it.operation] as ItemOf<'operation'>).post.length > 0 && <div className="muted">Post: {(p.items[it.operation] as ItemOf<'operation'>).post.map((r) => renderText(labels, printExpr(elideAt(p, r, opCtx(p, p.items[it.operation!] as ItemOf<'operation'>).scope), mention))).join('; ')}</div>}
        </Field>
      )}
      {it.kind === 'ca' && (
        <Field label="Duration">
          <Select value={it.duration} onChange={(e) => set({ duration: e.target.value as Duration })}>{DURATIONS.map((d) => <option key={d} value={d}>{DURATION_LABELS[d]}</option>)}</Select>
        </Field>
      )}
      {it.kind === 'ca' && it.operation && (
        <Field label="Actuation" hint="Ideal: sending the action is the operation occurring. Explicit: the action is only the command; the actuator should answer it with the operation, and a trace can show it failing (no effect, a late one), or the operation occurring without a command.">
          <Select value={it.actuation} onChange={(e) => set({ actuation: e.target.value as Actuation })}>{ACTUATIONS.map((d) => <option key={d} value={d}>{ACTUATION_LABELS[d]}</option>)}</Select>
          {it.actuation === 'explicit' && <input className="ev-arg" placeholder="latency, e.g. 200 ms" value={it.latency} onChange={(e) => set({ latency: e.target.value })} title="Longest time from command to effect (optional)" />}
        </Field>
      )}
      {it.kind === 'ca' && <Field label="Parameters" hint="Values the action carries (e.g. a dose); UCAs can refer to them. Optional."><ParamsSummary params={it.params} onChange={(params) => set({ params })} /></Field>}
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
      <Field label="Control action"><SingleRef value={it.ca} options={itemsOfKind(p, 'ca')} onChange={(v) => v && set({ ca: v })} /></Field>
      <Field label="Guide word">
        <Select value={it.guide} onChange={(e) => set({ guide: e.target.value as GuideWord })}>{GUIDE_WORDS.map((g) => <option key={g} value={g}>{GUIDE_WORD_LABELS[g]}</option>)}</Select>
      </Field>
      <Field label="Context">
        <ContextSummary it={it} set={set} />
      </Field>
      {p.items[it.ca]?.kind === 'ca' && (p.items[it.ca] as ItemOf<'ca'>).params.length > 0 && <Field label="Parameters"><ArgsSummary ca={p.items[it.ca] as ItemOf<'ca'>} uca={it} onChange={(args) => set({ args })} /></Field>}
      <Field single label="Statement" hint="Written automatically from the fields above. Type to replace it; clear the text to generate it again.">
        <textarea rows={3} value={it.override || generateUcaText(p, labels, it)} onChange={(e) => set({ override: e.target.value }, 'override')} />
      </Field>
      <Field label="Hazards (leaf)">
        <RefList value={it.hazards} options={leafHazards(p, it.hazards)} onChange={(v) => set({ hazards: v })} />
      </Field>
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
        <Field label="Unsafe control action"><SingleRef value={it.uca} options={itemsOfKind(p, 'uca')} onChange={(v) => set({ uca: v })} /></Field>
      ) : (
        <>
          <Field label="Control action"><SingleRef value={it.ca} options={itemsOfKind(p, 'ca')} onChange={(v) => set({ ca: v })} /></Field>
          <Field label="Hazards (leaf)" hint="The control action is issued but not carried out properly. Which hazards can this lead to?">
            <RefList value={it.hazards} options={leafHazards(p, it.hazards)} onChange={(v) => set({ hazards: v })} />
          </Field>
        </>
      )}
      <Field label="Causal factor">
        <Select value={it.cause} onChange={(e) => set({ cause: e.target.value as Cause | '' })}>
          <option value="">—</option>
          {CAUSES[it.scenarioType].map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
      </Field>
      <Field label="Where in the control structure"><SingleRef value={it.element} options={itemsOfKind(p, 'node')} onChange={(v) => set({ element: v })} none="— not specified —" /></Field>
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
