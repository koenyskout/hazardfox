import { exampleProject } from './example'
import { medicationExampleProject } from './domainExample'
import { crossingExampleProject } from './crossingExample'
import { handbookExampleProject } from './handbookExamples'
import { publishedExampleProject } from './publishedExamples'
import { formalizeHazardExample, FORMALIZED_HAZARD_EXAMPLES } from './formalize/hazards'
import { formalizeCrewBscu } from './formalize/crew-bscu'
import { formalizeAutoholdHtv } from './formalize/autohold-htv'
import { formalizeAebMsiv } from './formalize/aeb-msiv'
import { formalizeTrainVtt } from './formalize/train-vtt'
import type { Project } from './types'

/** An example of the Example menu by id: the demo projects, and the Handbook / published analyses with their formal layers (domain model, conditions, operations) filled in. */
export function loadExample(id: string): Project {
  if (id === 'pump') return exampleProject()
  if (id === 'medication') return medicationExampleProject()
  if (id === 'crossing') return crossingExampleProject()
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
