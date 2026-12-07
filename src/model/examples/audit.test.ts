import { test } from 'vitest'
import { writeFileSync } from 'node:fs'
import { loadExample } from './load'
import { itemsOfKind } from '../project/tree'
import { printExpr } from '../lang/text/print'
import { computeLabels, renderText } from '../project/labels'
import { displayLabels } from '../domain/names'
import { mention } from '../base/mention'
import { computedOf } from '../domain/variable'



/** Opt-in audit (`AUDIT=1 npx vitest run src/model/audit.test.ts`): lists every formal statement that the solver treats as a fact
 *  (computed values, operation preconditions, domain laws, initial conditions) of all examples in `audit-goals.txt`, to review whether
 *  any of them is really a goal (something the design should achieve) and therefore hides findings. */
const IDS = ['pump', 'medication', 'crossing', 'eshop', 'alarm', 'pub-train-door', 'pub-vtt-am', 'pub-aeb', 'pub-thomas-msiv', 'hb-crew', 'hb-bscu', 'hb-autohold', 'hb-htv']
test.runIf(process.env.AUDIT)('audit facts that may be goals', () => {
  let out = ''
  for (const id of IDS) {
    const p = loadExample(id), L = displayLabels(p, computeLabels(p))
    const t = (e: Parameters<typeof printExpr>[0]) => renderText(L, printExpr(e, mention))
    out += `\n## ${id}\n`
    for (const v of itemsOfKind(p, 'variable')) { const c = computedOf(v); if (c) out += `COMPUTED ${v.title}: ${t(c)}\n` }
    for (const o of itemsOfKind(p, 'operation')) if (o.pre) out += `PRE [${o.spontaneous ? 'spontaneous' : 'commanded'}] ${o.title}: ${t(o.pre)}\n`
    for (const a of itemsOfKind(p, 'assumption')) if (a.role !== 'note' && a.when) out += `${a.role.toUpperCase()} ${a.title}: ${t(a.when)}\n`
  }
  writeFileSync('audit-goals.txt', out)
})


