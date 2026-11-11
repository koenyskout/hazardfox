import { describe, expect, it } from 'vitest'
import { loadExample } from '../examples/examples'
import { parseExpr, printExpr } from './text'
import { checkCondition } from '../solver/smtIssues'

describe('relationship written as its sentence', () => {
  const p = loadExample('eshop')
  it('parses like the variable form', () => {
    const a = parseExpr(p, 'no c in Customer: no s in Session: s is used by c = false')
    const b = parseExpr(p, 'no c in Customer: no s in Session: Session is used by Customer@s|c = false')
    expect(a).toEqual(b)
    expect(parseExpr(p, 'some c in Customer: some s in Session: s is used by c')).toEqual(parseExpr(p, 'some c in Customer: some s in Session: Session is used by Customer@s|c = true'))
    expect(printExpr(parseExpr(p, 'some s in Session: some c in Customer: not s is used by c'))).toContain('not')
  })
  it('does not draw a crossed-out instance a real one already shows', async () => {
    const r = await checkCondition(p, parseExpr(p, 'no x in Customer: Session is used by Customer@session|x = true'))
    expect(r.status).toBe('sat')
    if (r.status === 'sat') expect(r.diagram.boxes.some((b) => b.forbidden)).toBe(false)
  }, 60000)
})
