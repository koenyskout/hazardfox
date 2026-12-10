import { test } from 'vitest'
import { writeFileSync } from 'node:fs'
import { loadExample } from './load'
import { itemsOfKind } from '../project/tree'
import { changesOf, mentions } from '../operation/effects'
import { predicateOf } from '../domain/relations'
import { validate } from '../validation/validate'
import { operationOfCa } from '../operation/operations'

/** Opt-in prototype (`MAKEBREAK=1 npx vitest run src/model/examples/makeBreak.test.ts`): for each relationship, which operations make and break it; writes `makebreak.txt`. */
const IDS = ['pump', 'medication', 'crossing', 'eshop', 'alarm', 'monitoring', 'pub-train-door', 'pub-vtt-am', 'pub-aeb', 'pub-thomas-msiv', 'hb-crew', 'hb-bscu', 'hb-autohold', 'hb-htv']
test.runIf(process.env.MAKEBREAK)('make / break per relationship', () => {
  let out = ''
  for (const id of IDS) {
    const p = loadExample(id)
    const ch = changesOf(p)
    const ops = itemsOfKind(p, 'operation')
    const realized = new Set(itemsOfKind(p, 'ca').map((c) => operationOfCa(p, c.id)?.id))
    const triggered = (o: { id: string; spontaneous: boolean }) => o.spontaneous || realized.has(o.id as never)
    const inits = itemsOfKind(p, 'assumption').filter((a) => a.role === 'initial')
    out += `\n## ${id}  (${ops.length} operations, ${ops.filter((o) => o.post.length).length} with posts)\n`
    for (const i of validate(p).filter((x) => x.rule?.startsWith('rel-'))) out += `FINDING ${i.severity} ${i.rule}: ${i.message}\n`
    for (const r of itemsOfKind(p, 'relationship')) {
      if (r.part) continue
      const v = predicateOf(p, r.id)
      if (!v) continue
      const cs = ch.get(v.id) ?? []
      const names = (e: 'make' | 'break') => cs.filter((c) => c.effects.has(e)).map((c) => `${c.op.title}${triggered(c.op) ? '' : ' [NOT TRIGGERED]'}`)
      const either = cs.filter((c) => c.effects.has('either')).map((c) => c.op.title)
      const init = inits.some((a) => mentions(a.when, v.id))
      const ends = r.ends.map((e) => `${p.items[e.entity]?.title}(${e.card})`).join(' – ')
      const flags: string[] = []
      if (!names('make').length && !either.length && !init) flags.push('NEVER MADE')
      if (!names('break').length && !either.length) flags.push('NEVER BROKEN')
      if (r.ends.some((e) => ['1', '0..1'].includes(e.card))) {
        for (const c of cs.filter((c) => c.effects.has('make'))) if (!mentions(c.op.pre, v.id) && !c.effects.has('break') && !c.effects.has('either')) flags.push(`REPLACE? ${c.op.title}`)
      }
      out += `${r.title || '(untitled)'} <${r.lifetime}> [${ends}] ${flags.length ? '⚑ ' + flags.join('; ') : ''}\n  make: ${names('make').join(' | ') || '-'}${init ? ' | (initial)' : ''}\n  break: ${names('break').join(' | ') || '-'}${either.length ? `\n  either: ${either.join(' | ')}` : ''}\n`
    }
  }
  writeFileSync('makebreak.txt', out)
})
