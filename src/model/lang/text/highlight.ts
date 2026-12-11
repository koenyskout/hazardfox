import { isTimeUnit } from '../../expr/time'
import { FNS } from '../../expr/ast'
import { namesOf } from './parse'
import type { Id, ItemOf } from '../../base/ids'
import type { Project } from '../../project/item'



/** Syntax colouring and completion for the condition text editor. Tolerant: never throws, whatever the text. */
/** What a piece of condition text is (the editor colours by role). */
export type Role = '' | 'kw' | 'and' | 'or' | 'not' | 'var' | 'ent' | 'ev' | 'fn' | 'num' | 'str' | 'inst' | 'op' | 'err'
export interface Seg { text: string; role: Role }
type NameEntry = [string, Id]
interface Tok { start: number; end: number; t: 'ws' | 'num' | 'str' | 'word' | 'ref' | 'op' | 'bad'; v: string; id?: Id; role: Role }

const WORD = /^[\p{L}_][\p{L}\p{N}_.]*/u
const KEYWORDS = ['and', 'or', 'iff', 'not', 'match', 'with', 'some', 'all', 'no', 'distinct', 'count', 'in', 'between', 'true', 'false', 'delete']
const KW_ROLE: Record<string, Role> = { and: 'and', or: 'or', not: 'not' }
const KIND_ROLE: Record<string, Role> = { variable: 'var', entity: 'ent', ca: 'ev', feedback: 'ev', operation: 'ev' }

const instanceNames = (src: string) => {
  const out = new Set([...src.matchAll(/\bcount\s*\(\s*([\p{L}_][\p{L}\p{N}_]*)\s+in\b/gu)].map((m) => m[1]))
  // binders after some / all / no: `a in X`, `a, b in X`, `a in X, b in Y`
  for (const m of src.matchAll(/\b(?:some|all|no)\s+/g)) {
    let pos = m.index! + m[0].length
    for (;;) {
      const id = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(pos))
      if (!id) break
      out.add(id[0]); pos += id[0].length
      pos += /^\s*/.exec(src.slice(pos))![0].length
      if (src[pos] === ',') { pos += 1 + /^\s*/.exec(src.slice(pos + 1))![0].length; continue }
      if (/^in\b/.test(src.slice(pos))) {
        pos += 2
        while (pos < src.length && !',:\n'.includes(src[pos])) pos++
        if (src[pos] === ',') { pos += 1 + /^\s*/.exec(src.slice(pos + 1))![0].length; continue }
      }
      break
    }
  }
  return out
}

function scan(p: Project, src: string, names: NameEntry[]): Tok[] {
  const out: Tok[] = []
  const inst = instanceNames(src)
  let i = 0
  const push = (t: Tok['t'], n: number, role: Role, id?: Id) => { out.push({ start: i, end: i + n, t, v: src.slice(i, i + n), id, role }); i += n }
  while (i < src.length) {
    const rest = src.slice(i)
    let m: RegExpExecArray | null
    if ((m = /^\s+/.exec(rest))) { push('ws', m[0].length, ''); continue }
    if ((m = /^@\[([^\]]+)\]/.exec(rest))) { push('ref', m[0].length, KIND_ROLE[p.items[m[1]]?.kind ?? ''] ?? 'err', m[1]); continue }
    if ((m = /^\[[^\]\[\n]*\]/.exec(rest))) { push('word', m[0].length, 'inst'); continue }
    const nm = names.find(([n]) => rest.startsWith(n) && !/[\p{L}\p{N}_]/u.test(rest[n.length] ?? ''))
    if (nm) { push('ref', nm[0].length, KIND_ROLE[p.items[nm[1]]?.kind ?? ''] ?? '', nm[1]); continue }
    if ((m = /^\d+(\.\d+)?/.exec(rest))) { push('num', m[0].length, 'num'); continue }
    if ((m = /^"[^"]*"?/.exec(rest))) { push('str', m[0].length, 'str'); continue }
    if ((m = WORD.exec(rest))) {
      const w = m[0]
      const prev = out.filter((x) => x.t !== 'ws').at(-1)
      const role: Role = KW_ROLE[w] ?? (KEYWORDS.includes(w) ? 'kw'
        : (w === 'text' || (FNS as readonly string[]).includes(w)) && /^\s*\(/.test(rest.slice(w.length)) ? 'fn'
        : prev?.t === 'num' && isTimeUnit(w) ? 'num'
        : inst.has(w) ? 'inst' : '')
      push('word', w.length, role); continue
    }
    if ((m = /^(\/\\|\\\/|->|→|∧|∨|<=|>=|!=|[=<>+\-−×÷*/(),{}:;?@|$≠≤≥'])/.exec(rest))) { push('op', m[0].length, m[0] === '/\\' || m[0] === '∧' ? 'and' : m[0] === '\\/' || m[0] === '∨' ? 'or' : 'op'); continue }
    push('bad', 1, 'err')
  }
  return out
}

/** The text split into coloured segments; their texts concatenate to exactly `src`. */
export function highlight(p: Project, src: string, names: NameEntry[] = namesOf(p)): Seg[] {
  return scan(p, src, names).map((t) => ({ text: t.v, role: t.role }))
}

export interface Completion { /** where the replaced text starts */ from: number; text: string; insert: string; kind: 'variable' | 'entity' | 'event' | 'definition' | 'keyword' | 'function' | 'instance' | 'value'; /** move the caret this many characters back after inserting */ back: number }

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_.]/u.test(c)
const KIND_ORDER: Completion['kind'][] = ['value', 'instance', 'variable', 'entity', 'definition', 'event', 'function', 'keyword']

/** Suggestions for the text before the caret. */
export function complete(p: Project, src: string, caret: number, names: NameEntry[] = namesOf(p)): Completion[] {
  const before = src.slice(0, caret)
  const low = before.toLowerCase()
  const out: Completion[] = []
  const prefixOf = (cand: string, min = 1): number => {
    const c = cand.toLowerCase()
    for (let len = Math.min(c.length, before.length); len >= min; len--) {
      if (/\s/.test(before[before.length - len]) || isWordChar(before[before.length - len - 1])) continue
      if (c.startsWith(low.slice(-len))) return len
    }
    return 0
  }
  // after "variable =" / "≠": the values of that variable
  const toks = scan(p, before, names).filter((t) => t.t !== 'ws')
  let opAt = -1
  for (let k = toks.length - 1; k >= 0 && k >= toks.length - 3; k--) if (toks[k].t === 'op' && (toks[k].v === '=' || toks[k].v === '≠' || toks[k].v === '!=')) { opAt = k; break }
  if (opAt > 0) {
    let j = opAt - 1
    while (j >= 0 && (toks[j].t === 'word' || (toks[j].t === 'op' && (toks[j].v === '@' || toks[j].v === '|')))) j--
    const v = j >= 0 && toks[j].t === 'ref' ? p.items[toks[j].id!] : undefined
    if (v?.kind === 'variable') {
      const vv = v as ItemOf<'variable'>
      const states = vv.type === 'boolean' ? ['true', 'false'] : vv.type === 'enum' ? vv.states : []
      const rest = before.slice(toks[opAt].end).replace(/^\s+/, '')
      for (const s of states) if (s.toLowerCase().startsWith(rest.toLowerCase()) && s.toLowerCase() !== rest.toLowerCase()) out.push({ from: caret - rest.length, text: s, insert: s, kind: 'value', back: 0 })
      if (out.length || !rest) return out
    }
  }
  for (const n of instanceNames(src)) { const l = prefixOf(n); if (l && l < n.length) out.push({ from: caret - l, text: n, insert: n, kind: 'instance', back: 0 }) }
  for (const [n, id] of names) {
    const l = prefixOf(n)
    const k = p.items[id]?.kind
    if (l && l < n.length) out.push({ from: caret - l, text: n, insert: n, kind: k === 'variable' ? 'variable' : k === 'entity' ? 'entity' : k === 'definition' ? 'definition' : 'event', back: 0 })
  }
  for (const f of ['text', ...FNS.filter((x) => /^[a-z]/i.test(x))]) {
    const l = prefixOf(f)
    if (l && l < f.length) out.push({ from: caret - l, text: f + '(…)', insert: f === 'text' ? 'text("")' : f + '()', kind: 'function', back: f === 'text' ? 2 : 1 })
  }
  for (const w of KEYWORDS) { const l = prefixOf(w); if (l && l < w.length) out.push({ from: caret - l, text: w, insert: w + ' ', kind: 'keyword', back: 0 }) }
  const seen = new Set<string>()
  return out
    .filter((c) => { const k = c.kind + c.text; if (seen.has(k)) return false; seen.add(k); return true })
    .sort((a, b) => (caret - a.from < caret - b.from ? 1 : caret - a.from > caret - b.from ? -1 : 0) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.text.localeCompare(b.text))
    .slice(0, 10)
}


