import { describe, expect, it } from 'vitest'
import { loadExample } from '../../examples/load'
import { parseExpr } from './parse'
import { formatExpr, printExpr } from './print'
import { bracketReader } from './sentence'
import { highlight } from './highlight'


describe('relationship written as its sentence', () => {
  const p = loadExample('eshop')
  it('parses like the variable form', () => {
    const a = parseExpr(p, 'no c in Customer: no s in Session: s is used by c = false')
    const b = parseExpr(p, 'no c in Customer: no s in Session: Session is used by Customer@s|c = false')
    expect(a).toEqual(b)
    expect(parseExpr(p, 'some c in Customer: some s in Session: s is used by c')).toEqual(parseExpr(p, 'some c in Customer: some s in Session: Session is used by Customer@s|c = true'))
    expect(printExpr(parseExpr(p, 'some s in Session: some c in Customer: not s is used by c'))).toContain('not')
  })
  it('writes and reads the bracket form', () => {
    const src = 'some c in Customer: some s in Session: not [s] is used by [c]'
    const e = parseExpr(p, src)
    expect(e).toEqual(parseExpr(p, 'some c in Customer: some s in Session: not s is used by c'))
    const text = formatExpr(e, (id) => p.items[id]?.title ?? '', bracketReader(p))
    expect(text).toContain('[s] is used by [c]')
    expect(parseExpr(p, text)).toEqual(e)
    expect(highlight(p, '[s] is used by [c]').filter((x) => x.role === 'inst').map((x) => x.text)).toEqual(['[s]', '[c]'])
  })
})
