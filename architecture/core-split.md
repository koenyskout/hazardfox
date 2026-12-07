# Proposal: dissolving `model/core`

Basis: the generated diagram (`architecture/index.html`, `npm run arch`) plus a per-symbol consumer analysis of every export of `model/core`.
Status: done (steps 1–6). Differences from the sketch below: domain/stpa/project/query/ops/io are separate layers (item-dependent queries and edits cannot sit below the `Item` union), `unfold` lives in `lang/`, `Offset` and the comparison types are in `domain/`, `variableName`-style naming is `query/names.ts`.

## What is wrong with core today

`model/core` is 18 files / 2,400 lines and is imported by every other package (357 file-level imports in). It is not one module but at least six
unrelated ones that happen to sit under everything:

| Concern found in core | Files / symbols | Why it does not belong with the rest |
| --- | --- | --- |
| Item vocabulary of the **STPA analysis** | `types.ts`: Loss, Hazard, Constraint, Requirement, Uca, Scenario, CsNode, ControlAction, Feedback, Information, guide words, STRIDE, causes, statuses | used by analysis/ui/export, never by the expression language or the solver |
| Item vocabulary of the **domain model** | `types.ts`: Entity, Relationship, Operation, Definition, Variable (+layers), TypeSpec, Range/Enum/Symbolic/Struct types, cardinalities; `relations.ts`; `variables.ts` (type behaviour); `parts.ts`; naming half of `labels.ts` | a second, independent sub-language (formalisation) |
| The **expression language AST** | `types.ts`: Expr, Fn, CmpOp, Quant, time units; `expr.ts` (builders, walk/map/simplify/unfold) | `lang/` holds typing/eval/text of the *same* language, so the language is split across two layers |
| **Trace** data and editing | `lane.ts`; `types.ts`: Trace, TraceStep, TraceEvent; `variables.ts`: `addStep/delStep/setValue/withLanes/withInstances/stepOf`, `holds` | step editing lives in a file named "variables" |
| **App state and I/O** | `store.ts` (zustand), `persist.ts` (File System Access, IndexedDB, DOM download) | not a model at all; `model` is supposed to be pure and UI-free; even `llm/auto.ts` reaches into model for `useStore` |
| Generic **item kernel** | `Id`, `Kind`, `Base`, `Item`, `Project`, `tree.ts`, `labels.ts` (derived labels), `refs.ts` (link registry/cascade), `ops.ts` (tree edits), `create.ts`, `serialize.ts`, `richtext.ts`, `mention.ts` | the only part that is really "core" |

Evidence from the consumer analysis:

* `types.ts` has 113 exports in 11 unrelated clusters. Only `Id` (74 importing files), `Project` (79), `Item` (27), `Kind` (22), `ItemOf`, `Patch`, `Expr` (37) and
  `Variable` (31) are widely shared. The other ~100 exports are used by one to three packages: the enum lists and their `*_LABELS` are used only by
  `ui/tables` and `mcp/schema.ts`; `TIME_UNITS`/`UNIT_S`/`TimeBound` only by `lang`; `Trace*` only by `formal`/`solver`/`ui/formal`; `RangeType`, `StructField`,
  `SymbolicType` by `ui/formal`. 12 exports are never imported at all.
* `types.ts` also contains non-type code: variable accessors (`isWorld`, `aboutOf`, `rulesOf`, …) and a string helper (`count`, `pluralOf`).
* `variables.ts` (159 lines, 29 exports) mixes four topics: comparison operators per type (`opsFor`, `isRangeOp`), symbolic ordering (`normSym`,
  `symbolAfter`, `compareSymbols`), time parsing (`parseTime`, `boundSeconds`, `timeText`) and trace-step editing (`setStep`, `addStep`, …, used only by `ui/formal`).
* `labels.ts` mixes the generic label numbering (`computeLabels`, `byLabel`, `DELETED`) with domain naming (`variableName`, `endName`, `relName`, `readRel`, `readingValid`).
* `ops.ts` (439 lines) mixes generic tree editing (`indent`, `group`, `merge`, …), named-type management (`define/rename/delete` × Range/Enum/Symbolic/Struct,
  `applyStructType`), definition promotion and `setScenarioType`.
* `expr.ts` mixes the AST builders (used by examples/solver/formal) with link handling (`refsOf`, `mapRefs`, `dropRef`) and name renaming.

## Target structure

Lower layers know nothing of higher ones. The new layering replaces the `ALLOWED` table in `architecture.test.ts`.

```
model/
  base/     ids.ts       Id, Kind literals, Labels, KIND_NAMES/PLURALS, count/pluralOf
            text.ts      richtext.ts, mention.ts (free-text syntax, @[id])
  expr/     ast.ts       Expr, Fn, CmpOp, Quant, EventId, time units, TimeBound
            build.ts     the builders (and, eq, is, val, variable, …)
            walk.ts      children, mapChildren, walk, simplify, replaceAt, renameName, usesNames, unfold
  trace/    lane.ts      Lane, State, stateOf, …
            types.ts     Trace, TraceStep, TraceEvent, TRACE_EVENTS, labels
            edit.ts      stepOf, setStep, addStep, delStep, delLane, setValue, withLanes, withInstances
  domain/   types.ts     Entity, Relationship, RelEnd, Operation, Definition, params, CARDINALITIES, ENTITY_RELATIONS
            variable.ts  Variable union + layers + accessors, TypeSpec, Rule, Range/Enum/Symbolic/Struct types
            typeSpec.ts  opsFor, isRangeOp, isSetOp, comparisonError, normSym, symProps, symbolAfter/Before, compareSymbols, describeStates, valuesOf, holds
            names.ts     variableName, endName, relName, shortName, readRel, readingValid, defaultReading
            queries.ts   relations.ts (variablesIn, worldVariables, attributesOf, isA, beliefsOf, signalsOf, …), manyEntity/endsOf/isMany, structPath, clusterStructs
  stpa/     types.ts     Loss, Hazard, Constraint, Requirement, Assumption, CsNode, ControlAction, Feedback, Information, Uca, Scenario(+Cause tables), enums
            queries.ts   derived.ts (effectiveLosses, scenarioHazards, hazardTrace, …), params.ts, ucaOf/ucaItem/scenarioTarget
  project/    item.ts      Item union, ItemOf, Patch, Project, SavedReview
            tree.ts  labels.ts  refs.ts (registry, cascade, rewrite)  create.ts
            ops/tree.ts      moveItem, reorder, shift, indent, outdent, group, split, merge, deleteItems
            ops/edit.ts      createItem, updateItem, updateMeta, setScenarioType
            ops/types.ts     define/rename/delete* types, struct types, parts.ts (syncParts), blankField, nestableStructs
            ops/definition.ts promoteDefinition, canPromoteDefinition, promoteBlocker
            serialize.ts
state/      store.ts (zustand), persist.ts (File System Access, autosave)   ← new top-level layer: imports model, used by ui/llm/root
```

Allowed imports: `base` < `expr` < `trace`, `domain`, `stpa` (siblings, no imports between them) < `project` < existing `lang` < `formal`/`diagram` < …
`Kind` becomes a literal list in `base/ids.ts`; `project/item.ts` asserts at compile time that the `Item` union has exactly those kinds, which removes the
current `Id` ↔ `Item` type cycle. `domain` and `stpa` only reference each other through `Id<'…'>`, so they stay independent (a hazard never needs the
variable type, only its id).

Expected effects: `expr/` can be used by the solver and the example builders without pulling in the whole STPA vocabulary; `stpa/` can be
read without domain-model or trace noise; the ~20 files with one consumer package sit next to their consumer's concept; `state/` disappears from the pure model.
`lang/` could then also be renamed to continue `expr/` (typing, eval, text) — a second step, not required here.

## Other findings from the diagram (outside core)

* Package cycles (`model/examples ⇄ formalize ⇄ projects`, `ui/diagram ⇄ ui/formal`): fixed (`build.ts` → `examples/builder/`, `structView` → `ui/common`); `architecture.test.ts` now rejects any folder cycle.
* `ui/tables/details` depends on 96 file imports out and nobody in (it is the hub of the editor UI; fine as an application layer, but 1,100 lines in 7 files of mostly `KindFields.tsx` (466) deserves a per-kind split).
* Largest single files: `ui/condition/ExprEditor.tsx` 637, `model/formal/traces.ts` 604 (28 exports, 7 consumer packages, 6 unused), `model/diagram/structure.ts` 561 (layout + nudging + ELK), `model/lang/text.ts` 448, `model/solver/smtIssues.ts` 405. Each candidate for a read-through before splitting.
* Unused exports: `traces.ts` 6, `llm/handbook.ts` 4 (test-only, expected), `expr.ts` 3, `route.ts` 3, `build.ts` 3. Cheap cleanup.

## How to migrate safely

1. Extend `scripts/arch.ts`/a small codemod (it already resolves imports) to *move a symbol set between files and rewrite all importers*; no facades or re-exports (project rule).
2. One step per commit, each green on `npm run typecheck`, `npm test`, and with a regenerated diagram:
   1. `state/` (store, persist) out of the model — smallest, removes the purity violation;
   2. `base/` (ids, kinds, text) and `expr/` (ast, build, walk);
   3. `trace/` (lane, types, edit);
   4. `domain/` and `stpa/` (split `types.ts`, `variables.ts`, `labels.ts`, `relations.ts`, `derived.ts`, `params.ts`);
   5. `project/` (what remains of core, split `ops.ts`), delete `model/core`;
   6. update `architecture.test.ts` layering and the CLAUDE.md architecture section.
3. Package cycles fixed (see above). Big files read and split along the seams they already had (one commit each):
   * `formal/traces.ts` 609 → `traces` (state, clock, instances, settle, schedule), `traceChecks` (post/rule/symbol/law/actuation issues), `diagnosis` (context, witness, mismatches, diagnose), `draft` (draftTrace);
   * `diagram/structure.ts` 564 → `geometry` (types, rectangles, wrapping), `route`, `placement` (labels, devices), `overrides` (user nudges), `style`, `structure` (ELK layout only);
   * `lang/text.ts` 448 → `parse` (tokens, parser) and `text` (printer, elide/infer instance names);
   * `solver/smtIssues.ts` 400 → `feasibility` (checkCondition, checkOperation) and `smtIssues`;
   * `ui/condition/ExprEditor.tsx` 637 → `ExprEditor`, `ExprEnv` (env type, pills, option lists), `ExprRows` (rows, leaves, operands).
   Unused exports: only `ucaOf` (documented accessor, kept) and the compile-time `KINDS_MATCH` are never referenced; the rest are exported types.
