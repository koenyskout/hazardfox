import { produce } from 'immer'
import { isWorld, structOf, type Variable, type WorldVariable } from './variable'
import { type EnumType, type RangeType, type StructField, type StructType, type SymbolicType, typeSpec } from '../types/typeSpec'
import { normSym } from '../types/symbolic'
import { itemsOfKind } from '../project/tree'
import { createItem, deleteItems, Draft, updateItem } from '../project/edit'
import type { Project } from '../project/item'
import { specOf, type Id, type Patch } from '../base/ids'

/** The three kinds of named, reusable types that variables (and parameters) refer to by name. */
interface NamedKind<T> {
  registry: 'rangeTypes' | 'enumTypes' | 'symbolicTypes'
  /** field holding the type name on variables, parameters and struct fields */
  field: 'rangeType' | 'enumType' | 'symbolicType'
  /** a variable following the type takes its definition */
  apply: (v: Variable, t: T) => void
  normalize: (t: T) => T
}

type TypeField = NamedKind<unknown>['field']

/** Where a named type is stored and referred to. */
type Where = Pick<NamedKind<unknown>, 'registry' | 'field'>

type NameHolder = { [F in TypeField]?: string }

const RANGE: NamedKind<RangeType> = { registry: 'rangeTypes', field: 'rangeType', apply: (v, t) => Object.assign(v, t), normalize: (t) => ({ ...t }) }

const ENUM: NamedKind<EnumType> = { registry: 'enumTypes', field: 'enumType', apply: (v, t) => { v.states = [...t.states]; v.ordered = !!t.ordered }, normalize: (t) => ({ states: [...t.states], ordered: !!t.ordered }) }

const SYMBOLIC: NamedKind<SymbolicType> = { registry: 'symbolicTypes', field: 'symbolicType', apply: (v, t) => Object.assign(v, t), normalize: normSym }

const SYM_KEYS = ['ordered', 'unique', 'monotonic', 'sequential', 'time']

/** Everything that names a type: variables, control-action parameters, value parameters of operations and struct fields. */
function* nameHolders(d: Draft): Generator<NameHolder> {
  for (const it of Object.values(d.items)) {
    if (it.kind === 'variable') yield it
    else if (it.kind === 'ca') yield* it.params
    else if (it.kind === 'operation') for (const x of it.params) if (x.data) yield x.data
  }
  for (const t of Object.values(d.structTypes ?? {})) yield* t.fields
}

/** Create or change a named type; variables using it follow. Works on a draft. */
function setNamed<T>(d: Draft, k: NamedKind<T>, name: string, t: T) {
  const def = k.normalize(t)
  ;((d[k.registry] ??= {}) as Record<string, T>)[name] = def
  for (const it of Object.values(d.items)) if (it.kind === 'variable' && it[k.field] === name) k.apply(it, def)
}

/** Rename a type everywhere it is used (no-op when the new name is taken). */
const renameNamed = (k: Where) => (p: Project, from: string, to: string): Project => {
  const reg = p[k.registry] as Record<string, unknown> | undefined
  if (!to || to === from || !reg?.[from] || reg[to]) return p
  return produce(p, (d) => {
    const r = d[k.registry] as Record<string, unknown>
    r[to] = r[from]
    delete r[from]
    for (const h of nameHolders(d)) if (h[k.field] === from) h[k.field] = to
  })
}

/** Remove a type; whatever used it keeps its current definition as its own. */
const deleteNamed = (k: Where) => (p: Project, name: string): Project =>
  produce(p, (d) => {
    delete (d[k.registry] as Record<string, unknown> | undefined)?.[name]
    for (const h of nameHolders(d)) if (h[k.field] === name) h[k.field] = ''
  })

/** The families of named, reusable types a project holds. */
export type TypeFamily = 'range' | 'enum' | 'symbolic' | 'struct'
interface TypeDefs { range: RangeType; enum: EnumType; symbolic: SymbolicType; struct: StructType }

type PlainFamily = Exclude<TypeFamily, 'struct'>
const PLAIN: { [F in PlainFamily]: NamedKind<TypeDefs[F]> } = { range: RANGE, enum: ENUM, symbolic: SYMBOLIC }
const plain = <F extends PlainFamily>(family: F): NamedKind<TypeDefs[F]> => PLAIN[family]
const REGISTRY = { range: 'rangeTypes', enum: 'enumTypes', symbolic: 'symbolicTypes', struct: 'structTypes' } as const

/** The variables that follow the named type `name` of a family. */
export const usersOfType = (p: Project, family: TypeFamily, name: string): Variable[] =>
  itemsOfKind(p, 'variable').filter((v) => (family === 'struct' ? structOf(v)?.type : v[`${family}Type` as TypeField]) === name)

/** The names of the types of a family, in definition order. */
export const typeNames = (p: Project, family: TypeFamily): string[] => Object.keys(p[REGISTRY[family]] ?? {})

/** Create or change a type of `family`; whatever follows it (variables, struct instances) is brought in line. */
export function defineType<F extends TypeFamily>(p: Project, family: F, name: string, def: TypeDefs[F]): Project {
  if (family === 'struct') return syncStructs(produce(p, (d) => { (d.structTypes ??= {})[name] = def as StructType }))
  return produce(p, (d) => setNamed(d, plain(family as PlainFamily), name, def as TypeDefs[PlainFamily]))
}

/** The same on a draft, for hooks that run inside an edit (not for structs, whose instances need `syncStructs` afterwards). */
const setPlainType = <F extends Exclude<TypeFamily, 'struct'>>(d: Draft, family: F, name: string, def: TypeDefs[F]) => setNamed(d, plain(family), name, def)

/** Rename a type everywhere it is used (no-op when the new name is taken). */
export function renameType(p: Project, family: TypeFamily, from: string, to: string): Project {
  if (family !== 'struct') return renameNamed(PLAIN[family])(p, from, to)
  if (!to || to === from || !p.structTypes?.[from] || p.structTypes[to]) return p
  return produce(p, (d) => { d.structTypes![to] = d.structTypes![from]; delete d.structTypes![from]; for (const t of Object.values(d.structTypes!)) for (const f of t.fields) if (f.structType === from) f.structType = to; for (const it of Object.values(d.items)) if (it.kind === 'variable' && isWorld(it) && it.struct?.type === from) it.struct.type = to })
}

/** Remove a type; whatever used it keeps its current definition as its own (struct instances, and instances of types containing it, are unlinked and keep their variables). */
export function removeType(p: Project, family: TypeFamily, name: string): Project {
  if (family !== 'struct') return deleteNamed(PLAIN[family])(p, name)
  const uses = (t: string, seen: string[] = []): boolean => t === name || (!seen.includes(t) && (p.structTypes?.[t]?.fields ?? []).some((f) => !!f.structType && uses(f.structType, [...seen, t])))
  return produce(p, (d) => {
    for (const it of Object.values(d.items)) if (it.kind === 'variable' && isWorld(it) && it.struct && uses(it.struct.type)) delete it.struct
    delete d.structTypes?.[name]
    for (const t of Object.values(d.structTypes ?? {})) for (const f of t.fields) if (f.structType === name) f.structType = ''
  })
}

export const blankField = (): StructField => ({ name: '', ...typeSpec() })

/** Struct types that can be used as a field of `name` without making it contain itself. */
export const nestableStructs = (p: Project, name: string): string[] => {
  const uses = (t: string, seen: string[] = []): boolean => t === name || (!seen.includes(t) && (p.structTypes?.[t]?.fields ?? []).some((f) => !!f.structType && uses(f.structType, [...seen, t])))
  return Object.keys(p.structTypes ?? {}).filter((t) => !uses(t)).sort()
}

/** The plain (non-struct) fields of a struct type, nested ones flattened with dotted paths. */
const structLeaves = (p: Project, type: string, prefix = '', seen: string[] = []): { path: string; f: StructField }[] => {
  const t = p.structTypes?.[type]
  if (!t || seen.includes(type)) return []
  return t.fields.filter((x) => x.name.trim()).flatMap((f) => (f.structType ? structLeaves(p, f.structType, prefix + f.name + '.', [...seen, type]) : [{ path: prefix + f.name, f }]))
}

/** Bring every struct instance in line with its type: update, add and remove field variables; instances of a deleted type are unlinked (variables stay). */
function syncStructs(p: Project): Project {
  const inst = new Map<string, Variable[]>()
  for (const it of Object.values(p.items)) if (it.kind === 'variable' && isWorld(it) && it.struct) inst.set(it.struct.id, [...(inst.get(it.struct.id) ?? []), it])
  let q = p
  for (const vars of inst.values()) {
    const { id, type, name } = structOf(vars[0])!
    if (!q.structTypes?.[type]) { q = produce(q, (d) => { for (const v of vars) delete (d.items[v.id] as WorldVariable).struct }); continue }
    const want = structLeaves(q, type)
    const have = new Map(vars.map((v) => [structOf(v)!.path, v]))
    for (const { path, f } of want) {
      const patch: Patch<'variable'> = { title: `${name}.${path}`, type: f.type, states: [...f.states], ordered: f.type === 'enum' && !!f.ordered, min: f.min, max: f.max, unit: f.unit, rangeType: f.type === 'range' && q.rangeTypes?.[f.rangeType] ? f.rangeType : '', enumType: (f.type === 'enum' || f.type === 'set') && q.enumTypes?.[f.enumType] ? f.enumType : '', symbolicType: (f.type === 'symbolic' || f.type === 'period') && q.symbolicTypes?.[f.symbolicType] ? f.symbolicType : '' }
      const v = have.get(path)
      if (v) q = updateItem(q, v.id, patch)
      else q = createItem(q, 'variable', { ...patch, layer: 'domain', parent: vars[0].parent, struct: { id, type, name, path } }).project
    }
    const gone = vars.filter((v) => !want.some((w) => w.path === structOf(v)!.path)).map((v) => v.id)
    if (gone.length) q = deleteItems(q, gone)
  }
  return q
}

/** Apply a struct type to an owner: its field variables stay linked to the type and follow its edits. */
export function applyStructType(p: Project, type: string, name: string, parent: Id): Project {
  const id = crypto.randomUUID()
  let q = p
  for (const { path } of structLeaves(p, type)) q = createItem(q, 'variable', { layer: 'domain', parent, title: `${name}.${path}`, struct: { id, type, name, path } }).project
  return syncStructs(q)
}

// a variable following a named range / enum / symbolic type takes its definition; editing a followed variable edits the type
specOf('variable')!.onUpdate = (d, v, _before, patch) => {
  const t = d.rangeTypes?.[v.rangeType]
  if (v.type !== 'range' || !t) v.rangeType = ''
  else if ('rangeType' in patch) Object.assign(v, t)
  else if ('min' in patch || 'max' in patch || 'unit' in patch) setPlainType(d as Project, 'range', v.rangeType, { min: v.min, max: v.max, unit: v.unit })
  const e = d.enumTypes?.[v.enumType]
  if ((v.type !== 'enum' && v.type !== 'set') || !e) v.enumType = ''
  else if ('enumType' in patch) { v.states = [...e.states]; v.ordered = !!e.ordered }
  else if ('states' in patch || 'ordered' in patch) setPlainType(d as Project, 'enum', v.enumType, { states: v.states, ordered: v.ordered })
  Object.assign(v, normSym(v))
  const s = d.symbolicTypes?.[v.symbolicType]
  if ((v.type !== 'symbolic' && v.type !== 'period') || !s) v.symbolicType = ''
  else if ('symbolicType' in patch) Object.assign(v, s)
  else if (v.type === 'period') { /* follows the timestamp type, never edits it */ Object.assign(v, s) }
  else if (SYM_KEYS.some((k) => k in patch)) setPlainType(d as Project, 'symbolic', v.symbolicType, v)
}

declare module '../base/ids' {
  interface ProjectData {
    /** Named numeric types (min / max / unit) that range variables can share. */
    rangeTypes?: Record<string, RangeType>
    /** Named reusable state lists for enum variables */
    enumTypes?: Record<string, EnumType>
    /** Named opaque types (ordered / unique / …) for symbolic variables */
    symbolicTypes?: Record<string, SymbolicType>
    /** Named composite types that can be applied to entities and relationships */
    structTypes?: Record<string, StructType>
  }
}
