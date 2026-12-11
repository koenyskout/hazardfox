import { exampleProject } from './projects/pumpExample'
import { medicationExampleProject } from './projects/domainExample'
import { crossingExampleProject } from './projects/crossingExample'
import { eshopExampleProject } from './projects/eshopExample'
import { alarmExampleProject } from './projects/alarmExample'
import { monitoringExampleProject } from './projects/monitoringExample'
import { boomExampleProject } from './projects/boomExample'
import { handbookExampleProject } from './projects/handbookExamples'
import { publishedExampleProject } from './projects/publishedExamples'
import { FORMALIZED_HAZARD_EXAMPLES, formalizeHazardExample } from './formalize/hazards'
import { formalizeCrewBscu } from './formalize/crewBscu'
import { formalizeAutoholdHtv } from './formalize/autoholdHtv'
import { formalizeAebMsiv } from './formalize/aebMsiv'
import { formalizeTrainVtt } from './formalize/trainVtt'
import { withLifetimes } from './lifetimes'
import { updateItem } from '../project/edit'
import { itemsOfKind } from '../project/tree'
import { varsOf } from '../lang/literals'
import { and, not } from '../expr/build'
import type { Project } from '../project/item'

/** An example of the Example menu by id: the demo projects, and the Handbook / published analyses with their formal layers (domain model, conditions, operations) filled in. */
export const loadExample = (id: string): Project => withLifetimes(id, buildExample(id))

function buildExample(id: string): Project {
  if (id === 'pump') return exampleProject()
  if (id === 'medication') return medicationExampleProject()
  if (id === 'smt-flawed') {
    // train door with a UCA context and a hazard condition that contradict themselves: the solver proves they can never hold
    let p = buildExample('pub-train-door')
    for (const k of ['uca', 'hazard'] as const) {
      const i = itemsOfKind(p, k).find((x) => x.when && varsOf(x.when).length)
      if (i) p = updateItem(p, i.id, { when: and(i.when!, not(i.when!)) })
    }
    return p
  }
  if (id === 'crossing') return crossingExampleProject()
  if (id === 'eshop') return eshopExampleProject()
  if (id === 'alarm') return alarmExampleProject()
  if (id === 'monitoring') return monitoringExampleProject()
  if (id === 'boom') return boomExampleProject()
  if (id.startsWith('pub-')) {
    const p = publishedExampleProject(id)
    if (id === 'pub-aeb' || id === 'pub-thomas-msiv') return formalizeAebMsiv(id, p)
    if (id === 'pub-train-door' || id === 'pub-vtt-am') return formalizeTrainVtt(id, p)
    return p
  }
  const p = handbookExampleProject(id)
  if (id === 'hb-crew' || id === 'hb-bscu') return formalizeCrewBscu(id, p)
  if (id === 'hb-autohold' || id === 'hb-htv') return formalizeAutoholdHtv(id, p)
  if (FORMALIZED_HAZARD_EXAMPLES.includes(id)) return formalizeHazardExample(id, p)
  return p
}

