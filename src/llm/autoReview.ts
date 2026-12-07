import { computeLabels } from '../model/project/labels'
import { useStore } from '../state/store'
import type { Issue } from '../model/validation/validate'
import type { Id, Item } from '../model/base/ids'
import type { Project } from '../model/project/item'
import { llmFor, loadLlm } from './ollama'
import { decisionRequest, type ItemReview, REVIEW_KINDS, summarise } from './review'



interface State { enabled: boolean; busy: boolean; error: string }

const KEY = 'hazardfox.autoreview'
let state: State = { enabled: read(), busy: false, error: '' }
const subs = new Set<() => void>()

function read() {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}
function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}

export const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f) }
export const getAuto = () => state
export function setAutoEnabled(enabled: boolean) {
  try { localStorage.setItem(KEY, enabled ? '1' : '0') } catch { /* storage unavailable */ }
  set({ enabled, error: '' })
}

/** Identifies what was checked: the exact prompt state plus the model, so only edited items (or a new model) are re-checked. */
const keyOf = (req: ReturnType<typeof decisionRequest>, model: string) => {
  let h = 0x811c9dc5
  for (const ch of model + '\n' + req.state + JSON.stringify(req.questions)) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193)
  return (h >>> 0).toString(36)
}

/** Remember a result in the project (so it is saved with the file). */
export const saveReview = (id: Id, req: ReturnType<typeof decisionRequest>, probs: Record<string, number>) =>
  useStore.getState().saveReviews({ [id]: { key: keyOf(req, loadLlm().model), p: probs } })

/** Reviews every item with a missing or outdated saved result, one request each; stops when `signal` aborts. */
export async function reviewStale(p: Project, signal: AbortSignal) {
  const L = computeLabels(p)
  const s = loadLlm()
  const todo = Object.values(p.items)
    .filter((it) => REVIEW_KINDS.includes(it.kind))
    .map((it) => ({ it, req: decisionRequest(p, L, it) }))
    .filter((x) => p.reviews?.[x.it.id]?.key !== keyOf(x.req, s.model))
  if (!todo.length) return
  set({ busy: true, error: '' })
  try {
    for (const x of todo) {
      const probs = await llmFor(s).decide(x.req.state, x.req.questions, signal)
      if (signal.aborted) return
      useStore.getState().saveReviews({ [x.it.id]: { key: keyOf(x.req, s.model), p: probs } })
    }
  } catch (e) {
    if (!signal.aborted) set({ error: String((e as Error).message ?? e) })
  } finally {
    if (!signal.aborted) set({ busy: false })
  }
}

/** Saved review of an item if it still matches the current content. */
export const freshReview = (p: Project, L: Record<Id, string>, id: Id): ItemReview | undefined => {
  const it: Item | undefined = p.items[id]
  const c = p.reviews?.[id]
  if (!it || !c || !REVIEW_KINDS.includes(it.kind)) return undefined
  if (c.key !== keyOf(decisionRequest(p, L, it), loadLlm().model)) return undefined
  return summarise(it, c.p)
}

/** Number of reviewable items without a current saved result, and the total. */
export function reviewProgress(p: Project): { done: number; total: number } {
  const L = computeLabels(p)
  const items = Object.values(p.items).filter((it) => REVIEW_KINDS.includes(it.kind))
  return { done: items.filter((it) => freshReview(p, L, it.id)).length, total: items.length }
}

/** Saved AI reviews that are current and not all-pass, with their unmet checks. */
export function aiFindings(p: Project): { item: Id; kind: Item['kind']; review: ItemReview }[] {
  const L = computeLabels(p)
  const out: { item: Id; kind: Item['kind']; review: ItemReview }[] = []
  for (const it of Object.values(p.items)) {
    const review = freshReview(p, L, it.id)
    if (review && review.verdict !== 'pass') out.push({ item: it.id, kind: it.kind, review })
  }
  return out
}

/** The same as validation issues: a failing check is a warning, an unsure one info. */
export function aiIssues(p: Project): Issue[] {
  const L = computeLabels(p)
  return aiFindings(p).map(({ item, review }) => ({
    severity: review.verdict === 'fail' ? 'warning' : 'info',
    item,
    source: 'ai',
    message: `${L[item]} ${p.items[item].title}: ${review.checks.filter((c) => c.verdict !== 'pass').map((c) => `${c.label} (${Math.round(c.p * 100)}%)`).join('; ')}`.replace(/\s+:/, ':'),
  }))
}


