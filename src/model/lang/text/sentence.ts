import { quantChain, type Reader } from './print'
import { type CmpOp, type Expr, QUANT_LABELS } from '../../expr/ast'
import { mention } from '../../base/mention'
import type { ItemOf } from '../../base/ids'
import { timeText, type TimeBound } from '../../expr/time'
import type { Project } from '../../project/item'
import { world } from '../scope'


const CMP_LABELS: Record<CmpOp, string> = { '=': 'is', '≠': 'is not', '<': 'is less than', '≤': 'is at most', '>': 'is greater than', '≥': 'is at least' }
/** Units of the parameters a sentence may mention (set while `say` runs for a parameter condition). */
let paramUnits: Record<string, string> = {}
/** Reads a relationship predicate as its sentence with every end in brackets (`[d] generates [m]`; an end without an instance name shows its entity or role); `parseExpr` reads it back. A next-state value stays in the variable form. */
export const bracketReader = (p: Project): Reader => (id, at, next) => {
  const v = p.items[id], r = v?.kind === 'variable' ? p.items[v.parent ?? ''] : null
  return !next && r?.kind === 'relationship' && world.isPredicate(p, v as ItemOf<'variable'>) ? world.readRel(r, r.ends.map((e, i) => `[${at[i] || world.endName(p, e)}]`)) : null
}
const isPred = (p: Project, v: ItemOf<'variable'>) => p.items[v.parent ?? '']?.kind === 'relationship' && !v.title.trim()

/** A variable with the instances it is read at: "speed of t1", "Train t1 approaches Crossing c1" (a relationship's predicate). */
function varText(p: Project, e: Extract<Expr, { k: 'var' }>, bare = true): string {
  const v = p.items[e.id]
  if (v?.kind !== 'variable') return ''
  const at = e.at ?? []
  const par = p.items[v.parent ?? '']
  if (par?.kind === 'relationship' && !v.title.trim() && bare) return world.readRel(par, par.ends.map((x, i) => at[i] || world.endName(p, x)))
  const names = at.filter(Boolean)
  return (e.next ? 'new ' : '') + world.shortName(p, v) + (names.length ? ' of ' + names.join(' and ') : '')
}
function operand(p: Project, e: Expr): string {
  switch (e.k) {
    case 'const': return e.unit ? `${e.v} ${e.unit}` : e.v
    case 'var': return varText(p, e, false)
    case 'ite': return `${say(p, e.c, false)}: ${operand(p, e.a)}, otherwise ${operand(p, e.b)}`
    case 'case': return `depending on ${operand(p, e.on)}: ${e.arms.map((a) => `${a.vs.join(' or ')} gives ${operand(p, a.e)}`).join(', ')}`
    case 'count': { const t = say(p, e.body, true); const ent = (p.items[e.entity]?.title ?? '').trim() || 'instance'; return `the number of ${ent} ${e.name}${t ? ' where ' + t : ''}` }
    case 'name': return e.name
    case 'param': return e.name
    case 'event': return mention(e.id)
    case 'app': return e.args.length === 2 && '+−×÷'.includes(e.fn) ? `${operand(p, e.args[0])} ${e.fn} ${operand(p, e.args[1])}` : `${e.fn}(${e.args.map((x) => operand(p, x)).join(', ')})`
    default: return say(p, e)
  }
}
const unitOf = (p: Project, e: Expr): string => {
  if (e.k === 'param') return paramUnits[e.name] ? ' ' + paramUnits[e.name] : ''
  const v = e.k === 'var' ? p.items[e.id] : null
  return v?.kind === 'variable' && v.type === 'range' && v.unit ? ' ' + v.unit : ''
}
const time = (e: Extract<Expr, { k: 'cmp' }>): string => (e.r.k === 'const' ? timeText({ op: e.op as TimeBound['op'], amount: e.r.v, unit: e.r.unit ?? 's' }) : '')

/** A condition as a sentence ("speed of t1 is 0 and Train t1 approaches Crossing c1"); `@[id]` references stay for rendering with labels. */
export function say(p: Project, e: Expr | null, top = true, units?: Record<string, string>): string {
  if (!e) return ''
  if (units) { const saved = paramUnits; paramUnits = units; try { return say(p, e, top) } finally { paramUnits = saved } }
  if ((e.k === 'and' || e.k === 'or') && e.of.length === 1) return say(p, e.of[0], top)
  switch (e.k) {
    case 'and': { const t = e.of.map((x) => say(p, x, false)).filter(Boolean); return !top && t.length > 1 ? `(${t.join(' and ')})` : t.join(' and ') }
    case 'or': { const t = e.of.map((x) => say(p, x, false)).filter(Boolean); return !top && t.length > 1 ? `(${t.join(' or ')})` : t.join(' or ') }
    case 'iff': { const x = say(p, e.a, false), y = say(p, e.b, false); return x && y ? `${x} exactly when ${y}` : '' }
    case 'imp': { const x = say(p, e.a, false), y = say(p, e.b, false); return x && y ? `if ${x}, then ${y}` : '' }
    case 'not': { const t = say(p, e.e, false); return t ? `not (${t})` : '' }
    case 'quant': {
      const c = quantChain(e)
      const t = say(p, c.body, true)
      const bs = c.binders.map((b, i) => (c.binders[i - 1]?.entity === b.entity ? b.name : `${(p.items[b.entity]?.title ?? '').trim() || 'instance'} ${b.name}`)).join(', ')
      return `${QUANT_LABELS[e.q]} ${c.distinct ? 'different ' : ''}${bs}${t ? ': ' + t : ''}`
    }
    case 'text': return e.text.trim()
    case 'member': return `${(p.items[e.entity]?.title ?? '').trim() || 'instance'} ${e.name} exists${e.next ? ' afterwards' : ''}`
    case 'call': return `${(p.items[e.def]?.title ?? '').trim() || mention(e.def)}${e.args.length ? `(${e.args.join(', ')})` : ''}`
    case 'hole': case 'const': case 'name': case 'param': case 'event': case 'app': return e.k === 'hole' ? '' : operand(p, e)
    case 'var': return varText(p, e)
    case 'ite': case 'case': case 'count': return operand(p, e)
    case 'between': return `${operand(p, e.e)} is between ${operand(p, e.lo)} and ${operand(p, e.hi)}${unitOf(p, e.e)}`
    case 'in': return `${operand(p, e.e)} is one of {${e.set.map((x) => operand(p, x)).join(', ')}}`
    case 'cmp': {
      if (e.l.k === 'app' && e.l.fn === 'heldFor') return `${say(p, e.l.args[0], false)} for ${time(e)}`
      if (e.l.k === 'app' && e.l.fn === 'since') return `${time(e)} after ${operand(p, e.l.args[0])}`
      if (e.l.k === 'var' && e.r.k === 'const' && (e.r.v === 'true' || e.r.v === 'false') && isPred(p, p.items[e.l.id] as ItemOf<'variable'>) && (e.op === '=' || e.op === '≠')) {
        const t = varText(p, e.l)
        return (e.r.v === 'true') === (e.op === '=') ? t : `not (${t})`
      }
      return `${operand(p, e.l)} ${CMP_LABELS[e.op]} ${operand(p, e.r)}${e.r.k === "const" ? unitOf(p, e.l) : ""}`
    }
  }
}


