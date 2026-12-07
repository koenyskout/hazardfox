import { provideScope } from '../lang/scope'
import { endName, shortName, variableName } from './names'
import { readRel } from './relationship'
import { endsOf, isA, isPredicate, manyEntity, predicateOf } from './relations'

// the domain model is what the expression language talks about
provideScope({ isA, manyEntity, endsOf, predicateOf, isPredicate, variableName, shortName, endName, readRel })
