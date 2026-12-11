import { useEffect, useMemo, useState } from 'react'
import { smtIssues } from '../../model/solver/issues'
import { solverAvailable, warmUp } from '../../model/solver/satisfiable'
import { CHECKS } from '../../llm/review'
import { useStore } from '../../state/store'
import { computeLabels, renderText } from '../../model/project/labels'
import { generateUcaText } from '../../model/uca/ucaText'
import { count as plural, type Id, type Kind, kindName } from '../../model/base/ids'
import { aboutOf } from '../../model/domain/variable'
import { type Issue, type RuleId, RULES, SEVERITIES, type Severity } from '../../model/validation/rules'
import { validate } from '../../model/validation/validate'
import { Ref } from '../common/Ref'
import { VIEW_OF } from '../common/viewOfKind'
import { addItem, addItemInDialog, commit, useProject } from '../common/projectHooks'
import { relationshipOperation } from '../../model/operation/relationshipOperation'
import { entityOperation } from '../../model/operation/entityOperation'
import { askConfirm } from '../common/dialogs'
import { addBelief } from '../../model/stpa/processModel'
import { NAMED } from '../common/Picker'
import { updateItem } from '../../model/project/edit'
import { and } from '../../model/expr/build'
import { draftTrace } from '../../model/simulation/traceDraft'
import { Icon, type IconName } from '../../render/Icon'
import { AiStatus, ReviewView, useAiFindings } from './Review'



const SEV_ICON: Record<Severity, IconName> = { error: 'error', warning: 'warn', info: 'info' }
const SevIcon = ({ s, size }: { s: Severity; size?: number }) => <span className={'sev-ico sev-' + s} title={s}><Icon name={SEV_ICON[s]} size={size} /></span>

interface Finding {
  severity: Severity
  /** groups findings of the same kind */
  group: string
  title: string
  why: string
  fix: string
  item: Id
  kind: Kind
  rule?: RuleId
  related?: Id[]
  detail?: string
  draft?: Issue['draft']
  guard?: Issue['guard']
  param?: string
  /** AI check probability */
  p?: number
}
interface Group { key: string; severity: Severity; title: string; why: string; fix: string; ai: boolean; rows: Finding[] }

const pct = (p: number) => Math.round(p * 100)

/** One-click repairs for findings where the missing piece can be created right away. */
const ACTIONS: Partial<Record<RuleId, { label: string; icon?: 'plus' | 'trash'; run: (id: Id, related: Id[], draft?: Issue['draft'], guard?: Issue['guard'], param?: string) => void }>> = {
  'op-param-redundant': { label: 'Remove parameter', icon: 'trash', run: (id, _r, _d, _g, param) => commit((p) => { const o = p.items[id]; return o?.kind === 'operation' && param ? updateItem(p, id, { params: o.params.filter((x) => x.name !== param) }) : p }) },
  'context-unrepresented': { label: 'Add belief', run: (id, [w]) => commit((p) => { const u = p.items[id], ca = u?.kind === 'uca' ? p.items[u.ca] : null; return ca?.kind === 'ca' && w ? addBelief(p, ca.from, w).project : p }) },
  'signal-unused': { label: 'Add belief', run: (id) => commit((p) => { const v = p.items[id], fb = v?.kind === 'variable' && v.parent ? p.items[v.parent] : null; return fb?.kind === 'feedback' && v?.kind === 'variable' && aboutOf(v) ? addBelief(p, fb.to, aboutOf(v)!).project : p }) },
  'trace-no-witness': { label: 'Redraft trace', run: async (id) => { if (await askConfirm('The trace is replaced by a drafted one.', { title: 'Redraft trace?', confirm: 'Replace' })) commit((p) => { const s = p.items[id]; return s?.kind === 'scenario' ? updateItem(p, id, { trace: draftTrace(p, s) }) : p }) } },
  'uca-gap': { label: 'Add draft UCA', run: (_id, _r, d) => { if (!d) return; const n = addItem('uca', { ca: d.ca, guide: 'provided', hazards: d.hazards, when: d.when }); useStore.getState().goto('ucas', n) } },
  'op-hazard': { label: 'Add guard', run: (id, _r, _d, g) => { if (g) commit((p) => { const o = p.items[id]; return o?.kind === 'operation' ? updateItem(p, id, { pre: o.pre ? and(o.pre, g) : g }) : p }) } },
  'rel-never-ended': { label: 'Add operation that ends it', run: (id) => { const o = relationshipOperation(useStore.getState().project, id, false); if (o) addItemInDialog('operation', o) } },
  'entity-never-created': { label: 'Add operation that creates it', run: (id) => { const o = entityOperation(useStore.getState().project, id); if (o) addItemInDialog('operation', o) } },
  'rel-never-made': { label: 'Add operation that makes it', run: (id) => { const o = relationshipOperation(useStore.getState().project, id, true); if (o) addItemInDialog('operation', o) } },
  'hazard-no-constraint': { label: 'Add constraint', run: (id) => { const n = addItem('constraint', { hazards: [id] }); useStore.getState().goto('step1', n) } },
  'uca-no-scenario': { label: 'Add scenario', run: (id) => { const n = addItem('scenario', { scenarioType: 'uca', uca: id }); useStore.getState().goto('scenarios', n) } },
  'ca-no-scenarios': { label: 'Add scenario', run: (id) => { const n = addItem('scenario', { scenarioType: 'ca', ca: id }); useStore.getState().goto('scenarios', n) } },
}

/** The operation parameter a finding is about: its icon and name, and what it is an instance of. */
function ParamTag({ item, param }: { item: Id; param?: string }) {
  const p = useProject()
  const o = p.items[item], x = o?.kind === 'operation' ? o.params.find((q) => q.name === param) : undefined
  if (!param) return null
  return <span className="param-tag"><span className="name-chip param"><Icon name="param" size={13} />{param}</span>{x && p.items[x.entity] && <span className="muted">: {p.items[x.entity].title}</span>}</span>
}

/** A second, dismissing action for rules that can be declared not needed. */
const DISMISS: Partial<Record<RuleId, { label: string; run: (id: Id) => void }>> = {
  'ca-no-scenarios': { label: 'No scenarios needed', run: (id) => commit((p) => updateItem(p, id, { noScenarios: true })) },
}

function FindingRow({ f, showItem = true }: { f: Finding; showItem?: boolean }) {
  const p = useProject()
  const goto = useStore((s) => s.goto)
  const it = p.items[f.item]
  const text = useMemo(() => { if (it.kind !== 'uca') return it.title; const L = computeLabels(p); return renderText(L, generateUcaText(p, L, it)) }, [p, it])
  const action = f.rule && ACTIONS[f.rule]
  const dismiss = f.rule && DISMISS[f.rule]
  return (
    <li className="finding-row">
      {showItem && <><Ref id={f.item} /> {!NAMED.has(it.kind) && <span className="ftitle">{text || <i className="muted">untitled</i>}</span>}</>}
      {f.related && f.related.length > 0 && <span className="reflist">links to {f.related.map((r) => <Ref key={r} id={r} />)}</span>}
      {f.detail && <span className="muted">{f.detail}</span>}
      <ParamTag item={f.item} param={f.param} />
      {f.p !== undefined && (
        <span className="meter" title={`Probability that this mistake is present: ${pct(f.p)}%`}><i style={{ width: `${pct(f.p)}%` }} /></span>
      )}
      {f.p !== undefined && <span className="pct">{pct(f.p)}%</span>}
      <span className="spacer" />
      {action && <button onClick={() => action.run(f.item, f.related ?? [], f.draft, f.guard, f.param)}><Icon name={action.icon ?? 'plus'} size={13} /> {action.label}</button>}
      {dismiss && <button onClick={() => dismiss.run(f.item)}>{dismiss.label}</button>}
      <button onClick={() => goto(VIEW_OF[it.kind], it.id)}>Open</button>
    </li>
  )
}

function Explain({ why, fix }: { why: string; fix: string }) {
  return (
    <dl className="explain">
      <dt>What is wrong</dt><dd>{why}</dd>
      <dt>How to improve</dt><dd>{fix}</dd>
    </dl>
  )
}

export function Validation({ details }: { details?: boolean }) {
  const p = useProject()
  const [smt, setSmt] = useState<{ items: typeof p.items; issues: Issue[] } | { running: true } | { error: string } | null>(null)
  const smtIssuesNow = smt && 'issues' in smt && smt.items === p.items ? smt.issues : []
  const runSmt = () => {
    setSmt({ running: true })
    const items = p.items
    smtIssues(p).then((issues) => setSmt({ items, issues }), (e) => setSmt({ error: String(e?.message ?? e) }))
  }
  useEffect(() => { if (Object.values(p.items).some((i) => (i.kind === 'uca' || i.kind === 'hazard') && i.when)) warmUp() }, [p.items])
  const rules = useMemo(() => [...validate(p), ...smtIssuesNow], [p, smtIssuesNow])
  const ai = useAiFindings()
  const [sev, setSev] = useState<'all' | Severity>('all')
  const [by, setBy] = useState<'rule' | 'element'>('rule')
  const [showDetails, setShowDetails] = useState(!!details)

  const findings = useMemo(() => {
    const out: Finding[] = []
    for (const i of rules) {
      if (!i.item || !p.items[i.item] || !i.rule) continue
      const r = RULES[i.rule]
      out.push({ severity: i.severity, group: i.rule, title: r.title, why: r.why, fix: r.fix, item: i.item, kind: p.items[i.item].kind, rule: i.rule, related: i.related?.filter((x) => p.items[x]), draft: i.draft, guard: i.guard, param: i.param, detail: ['ca-na-conflict', 'op-hazard', 'uca-gap', 'uca-dilemma', 'uca-redundant', 'hazard-refine'].includes(i.rule) ? i.message.split(': ').slice(1).join(': ') : undefined })
    }
    for (const a of ai)
      for (const c of a.review.checks) {
        if (c.verdict === 'pass') continue
        const ch = (CHECKS[a.kind] ?? []).find((x) => x.id === c.id)
        out.push({ severity: c.verdict === 'fail' ? 'warning' : 'info', group: `ai:${a.kind}:${c.id}`, title: `Wording: ${c.label}`, why: ch?.ask ?? c.ask, fix: ch?.fix ?? '', item: a.item, kind: a.kind, p: c.p })
      }
    return out
  }, [rules, ai, p.items])

  const shown = findings.filter((f) => sev === 'all' || f.severity === sev)
  const count = (s: Severity) => findings.filter((f) => f.severity === s).length
  const rank = (s: Severity) => SEVERITIES.indexOf(s)

  const groups = useMemo(() => {
    const m = new Map<string, Group>()
    for (const f of shown) {
      const key = by === 'rule' ? f.group : f.item
      let g = m.get(key)
      if (!g) m.set(key, (g = { key, severity: f.severity, title: f.title, why: f.why, fix: f.fix, ai: f.p !== undefined, rows: [] }))
      if (rank(f.severity) < rank(g.severity)) g.severity = f.severity
      g.rows.push(f)
    }
    return [...m.values()].sort((a, b) => rank(a.severity) - rank(b.severity) || b.rows.length - a.rows.length)
  }, [shown, by]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="page">
      <h2>Validation <small className="muted" title="The badge in the sidebar counts errors and warnings only">{plural(findings.length, 'finding')} · {count('error') + count('warning')} errors and warnings</small></h2>
      <AiStatus />
      <p className="muted">
        <button onClick={runSmt} disabled={!!smt && 'running' in smt}>{smt && 'running' in smt ? 'Checking…' : 'Check conditions'}</button>{' '}
        {!solverAvailable() ? 'This check needs a page reload first. ' : ''}
        {smt && 'issues' in smt ? (smt.items === p.items ? `Result: ${[(n => n ? plural(n, 'condition') + ' can never hold' : 'no condition is contradictory')(smt.issues.filter((i) => i.rule !== 'op-hazard').length), (n => n ? plural(n, 'operation') + ' can lead to a hazard' : '')(smt.issues.filter((i) => i.rule === 'op-hazard').length)].filter(Boolean).join('; ')}.` : 'Result is out of date: the project changed.') : smt && 'error' in smt ? `Check failed: ${smt.error}` : 'Finds hazard or UCA conditions that can never hold, actions that cannot be provided, and operations that can lead to a hazard.'}
      </p>
      <div className="tabs">
        <button className={!showDetails ? 'on' : ''} onClick={() => setShowDetails(false)}>Findings</button>
        <button className={showDetails ? 'on' : ''} onClick={() => setShowDetails(true)}>AI review details &amp; rewrites</button>
      </div>
      {showDetails ? <ReviewView embedded /> : (
        <>
          <div className="sev-tiles">
            {SEVERITIES.map((s) => (
              <button key={s} className={`sev-tile sev-${s}` + (sev === s ? ' on' : '')} onClick={() => setSev(sev === s ? 'all' : s)} title={sev === s ? 'Show all' : `Show only ${s}s`}>
                <SevIcon s={s} size={20} /><b>{count(s)}</b><span>{s === 'info' ? 'hints' : s + 's'}</span>
              </button>
            ))}
            <span className="spacer" />
            <span className="hint">Group by</span>
            <span className="tabs inline">
              <button className={by === 'rule' ? 'on' : ''} onClick={() => setBy('rule')}>Problem</button>
              <button className={by === 'element' ? 'on' : ''} onClick={() => setBy('element')}>Element</button>
            </span>
          </div>
          {groups.length === 0 && <p className="empty">{findings.length ? 'Nothing at this level.' : 'Nothing to report.'}</p>}
          {groups.map((g) => (
            <details key={g.key} className={'finding-group sev-' + g.severity} open={groups.length <= 6 || g.severity !== 'info'}>
              <summary>
                <SevIcon s={g.severity} />
                {by === 'rule' ? <b>{g.title}</b> : <><Ref id={g.key} /> {!NAMED.has(p.items[g.key].kind) && <b>{p.items[g.key].title || (p.items[g.key].kind === 'uca' ? '' : 'untitled')}</b>} <small className="muted">{kindName(p.items[g.key].kind)}</small></>}
                {g.ai && by === 'rule' && <span className="ai-tag" title="From the AI review: a hint, not a verdict">AI</span>}
                <span className="count">{g.rows.length}</span>
              </summary>
              {by === 'rule' ? (
                <>
                  <Explain why={g.why} fix={g.fix} />
                  <ul className="finding-rows">{g.rows.map((f, n) => <FindingRow key={n} f={f} />)}</ul>
                </>
              ) : (
                <ul className="finding-rows">
                  {g.rows.map((f, n) => (
                    <li key={n} className="finding-el">
                      <div className="finding-row">
                        <SevIcon s={f.severity} /><b>{f.title}</b>
                        {f.p !== undefined && <span className="ai-tag" title="From the AI review">AI {pct(f.p)}%</span>}
                        {f.related && f.related.length > 0 && <span className="reflist">links to {f.related.map((r) => <Ref key={r} id={r} />)}</span>}
                        {f.detail && <span className="muted">{f.detail}</span>}
                        <ParamTag item={f.item} param={f.param} />
                        <span className="spacer" />
                        {f.rule && ACTIONS[f.rule] && <button onClick={() => ACTIONS[f.rule!]!.run(f.item, f.related ?? [], f.draft, f.guard, f.param)}><Icon name={ACTIONS[f.rule]!.icon ?? 'plus'} size={13} /> {ACTIONS[f.rule]!.label}</button>}
                        {f.rule && DISMISS[f.rule] && <button onClick={() => DISMISS[f.rule!]!.run(f.item)}>{DISMISS[f.rule]!.label}</button>}
                      </div>
                      <Explain why={f.why} fix={f.fix} />
                    </li>
                  ))}
                  <li><button onClick={() => useStore.getState().goto(VIEW_OF[p.items[g.key].kind], g.key)}>Open element</button></li>
                </ul>
              )}
            </details>
          ))}
        </>
      )}
    </div>
  )
}


