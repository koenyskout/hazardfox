import type { Project } from '../project/item'
import type { Expr } from '../expr/ast'
import { mapChildren, walk } from '../expr/walk'

/** Calls of named conditions replaced by their bodies (parameters by the instance names given; bound names renamed apart from every name in the expression, the arguments and `used`). A call that cannot be inlined (missing or empty definition, wrong arity, recursion) stays. */
export function unfold(p: Project, e: Expr, used: string[] = []): Expr {
  const taken = new Set(used)
  walk(e, (x) => { if (x.k === 'quant' || x.k === 'count') taken.add(x.name); else if (x.k === 'call') x.args.forEach((a) => taken.add(a)) })
  const rename = (x: Expr, m: Record<string, string>): Expr => {
    if (x.k === 'quant' || x.k === 'count') {
      let n = x.name
      for (let i = 2; taken.has(n); i++) n = x.name + i
      taken.add(n)
      return { ...x, name: n, body: rename(x.body, { ...m, [x.name]: n }) }
    }
    const r = mapChildren(x, (c) => rename(c, m))
    if (r.k === 'name' && m[r.name]) return { ...r, name: m[r.name] }
    if (r.k === 'var' && r.at) return { ...r, at: r.at.map((n) => m[n] ?? n) }
    if (r.k === 'call') return { ...r, args: r.args.map((n) => m[n] ?? n) }
    return r
  }
  const go = (x: Expr, depth: number): Expr => {
    if (x.k !== 'call') return mapChildren(x, (c) => go(c, depth))
    const d = p.items[x.def]
    if (d?.kind !== 'definition' || !d.body || depth > 12 || d.params.length !== x.args.length) return x
    return go(rename(d.body, Object.fromEntries(d.params.map((q, i) => [q.name, x.args[i]]))), depth + 1)
  }
  return go(e, 0)
}
