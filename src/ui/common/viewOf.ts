import type { View } from '../../model/core/store'
import type { Kind } from '../../model/core/types'

/** The view that shows items of a kind. */
export const VIEW_OF: Record<Kind, View> = {
  loss: 'step1',
  hazard: 'step1',
  constraint: 'step1',
  requirement: 'requirements',
  assumption: 'overview',
  entity: 'domain',
  operation: 'domain',
  definition: 'domain',
  relationship: 'domain',
  variable: 'domain',
  node: 'structure',
  ca: 'structure',
  feedback: 'structure',
  information: 'structure',
  uca: 'ucas',
  scenario: 'scenarios',
}
