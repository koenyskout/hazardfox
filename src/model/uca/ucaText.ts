import { renderText } from '../project/labels'
import { argTexts } from '../stpa/actionParams'
import { say } from '../lang/text/sentence'
import type { ControlAction, GuideWord } from '../stpa/controlStructure'
import type { Uca } from '../stpa/uca'
import type { Project } from '../project/item'
import type { Id } from '../base/ids'



const PHRASE: Record<Uca['guide'], string> = {
  'not-provided': 'does not provide',
  provided: 'provides',
  'too-early-late': 'provides too early, too late or out of order',
  'stopped-too-soon': 'stops too soon / applies too long',
}

/** Generated UCA statement: "<Controller> <guide> <CA> when <conditions>". */
export function generateUcaText(p: Project, labels: Record<Id, string>, u: Uca): string {
  if (u.override) return u.override
  const ca = p.items[u.ca]
  const from = ca && ca.kind === 'ca' ? p.items[ca.from] : null
  const bare = (t: string) => t.trim().replace(/^when\s+/i, '')
  const ctx = [say(p, u.when), u.context].map(t => bare(renderText(labels, t))).filter(Boolean).join(' and ')
  const args = argTexts(p, u).join(' and ')
  return `${from?.title || '⟨controller⟩'} ${PHRASE[u.guide]} ${ca?.title || '⟨control action⟩'}${args ? ` (${args})` : ''}${ctx ? (/^(with|without|while|after|before|if|once|because)\b/i.test(ctx) ? ' ' : ' when ') + ctx : ''}`
}

/** Guide words that can apply to a control action: only continuous ones can be stopped too soon / applied too long. */
export const guideApplies = (ca: ControlAction, g: GuideWord) => !(g === 'stopped-too-soon' && ca.duration === 'instantaneous')


