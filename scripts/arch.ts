// Generates architecture/index.html: a UML-style package diagram, dependency matrix, per-package file diagrams and metrics,
// derived from the import statements in src/ (tests excluded). Deterministic output (no timestamps). Run: npm run arch
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import ELK from 'elkjs/lib/elk.bundled.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = path.join(root, 'src')
const outFile = path.join(root, 'architecture', 'index.html')

// ---------- scan ----------
interface FileInfo { id: string; pkg: string; lines: number; exports: string[]; used: Set<string>; allUsed: boolean }
/** Besides plain imports a file may inherit from or be registered with another: `extends` (class/interface extends an imported type), `augments` (`declare module` extends a registry interface of another file), `registers` (side-effect import that makes a module register itself). These are the points where a dependency is inverted. */
type Rel = 'extends' | 'augments' | 'registers'
interface Dep { from: string; to: string; names: string[]; typeOnly: boolean; rels: Set<Rel> }

const files = new Map<string, FileInfo>()
const walk = (d: string) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
      const id = path.relative(src, p).split(path.sep).join('/')
      const text = fs.readFileSync(p, 'utf8')
      const exports = [...text.matchAll(/^export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:const|let|function\*?|class|type|interface|enum)\s+(\w+)/gm)].map((m) => m[1])
      for (const m of text.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/gm)) for (const n of m[1].split(',')) { const x = n.trim().split(/\s+as\s+/).pop()!.replace(/^type\s+/, ''); if (x) exports.push(x) }
      files.set(id, { id, pkg: path.posix.dirname(id) === '.' ? '(root)' : path.posix.dirname(id), lines: text.split('\n').length, exports: [...new Set(exports)], used: new Set(), allUsed: false })
    }
  }
}
walk(src)

const resolveSpec = (from: string, spec: string) => {
  const t = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec))
  return [t + '.ts', t + '.tsx', t + '/index.ts', t + '/index.tsx'].find((x) => files.has(x))
}
const deps = new Map<string, Dep>()
for (const f of files.values()) {
  const text = fs.readFileSync(path.join(src, f.id), 'utf8')
  const add = (spec: string, clause: string, typeOnly: boolean): Dep | undefined => {
    const to = resolveSpec(f.id, spec)
    if (!to || to === f.id) return undefined
    const names: string[] = []
    const star = /\*/.test(clause) || clause === ''
    const br = clause.match(/\{([^}]*)\}/)
    if (br) for (const n of br[1].split(',')) { const x = n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]; if (x) names.push(x) }
    const def = clause.replace(/\{[^}]*\}/, '').replace(/[,\s]/g, '')
    if (def && !def.startsWith('*')) names.push('default')
    const target = files.get(to)!
    if (star) target.allUsed = true
    names.forEach((n) => target.used.add(n))
    const k = f.id + '>' + to
    const old = deps.get(k)
    if (old) { old.names.push(...names); old.typeOnly = old.typeOnly && typeOnly } else deps.set(k, { from: f.id, to, names, typeOnly, rels: new Set() })
    return deps.get(k)!
  }
  for (const m of text.matchAll(/^\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"](\.{1,2}\/[^'"]*)['"]/gm)) add(m[3], m[2], !!m[1])
  for (const m of text.matchAll(/^\s*import\s+['"](\.{1,2}\/[^'"]*)['"]/gm)) add(m[1], '', false)?.rels.add('registers')
  for (const m of text.matchAll(/declare\s+module\s+['"](\.{1,2}\/[^'"]*)['"]/g)) add(m[1], '', true)?.rels.add('augments')
  for (const m of text.matchAll(/^\s*(?:export\s+)?(?:abstract\s+)?(?:interface|class)\s+\w+(?:<[^{]*?>)?\s+(?:extends|implements)\s+([^{]+)\{/gm)) {
    let c = m[1]
    for (let i = 0; i < 6; i++) c = c.replace(/<[^<>]*>/g, '')
    for (const id of c.match(/[A-Za-z_]\w*/g) ?? []) for (const d of deps.values()) if (d.from === f.id && d.names.includes(id)) d.rels.add('extends')
  }
  for (const m of text.matchAll(/import\(\s*['"](\.{1,2}\/[^'"]*)['"]\s*\)/g)) add(m[1], '*', false)
}
const depList = [...deps.values()]

// ---------- package level ----------
const pkgs = [...new Set([...files.values()].map((f) => f.pkg))].sort()
const groupOf = (p: string) => (p === '(root)' ? 'app' : p.split('/')[0])
const pkgFiles = (p: string) => [...files.values()].filter((f) => f.pkg === p)
interface PEdge { from: string; to: string; n: number; items: string[]; cyclic: boolean; rel: EdgeRel }
const pEdges = new Map<string, PEdge>()
for (const d of depList) {
  const a = files.get(d.from)!.pkg, b = files.get(d.to)!.pkg
  if (a === b) continue
  const e = pEdges.get(a + '>' + b) ?? { from: a, to: b, n: 0, items: [], cyclic: false, rel: 'use' as EdgeRel }
  e.n++; e.items.push(`${path.posix.basename(d.from)} → ${path.posix.basename(d.to)}`)
  pEdges.set(a + '>' + b, e)
}
/** Inheritance and registration edges between packages (drawn on top of the import edges; no cycles analysis). */
const relEdges = (nodeOf: (p: string) => string): PEdge[] => {
  const out = new Map<string, PEdge>()
  for (const d of depList) for (const rel of relsOfDep(d)) {
    const a = nodeOf(files.get(d.from)!.pkg), b = nodeOf(files.get(d.to)!.pkg)
    if (a === b) continue
    const k = rel + a + '>' + b
    const e = out.get(k) ?? { from: a, to: b, n: 0, items: [], cyclic: false, rel }
    e.n++; if (e.items.length < 40) e.items.push(`${path.posix.basename(d.from)} → ${path.posix.basename(d.to)}`)
    out.set(k, e)
  }
  return [...out.values()]
}
// strongly connected components (Tarjan)
const scc = (nodes: string[], out: (n: string) => string[]) => {
  let i = 0
  const idx = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), st: string[] = [], res: string[][] = []
  const go = (v: string) => {
    idx.set(v, i); low.set(v, i); i++; st.push(v); on.add(v)
    for (const w of out(v)) {
      if (!idx.has(w)) { go(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)) } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!))
    }
    if (low.get(v) === idx.get(v)) { const c: string[] = []; let w: string; do { w = st.pop()!; on.delete(w); c.push(w) } while (w !== v); res.push(c.sort()) }
  }
  nodes.forEach((n) => { if (!idx.has(n)) go(n) })
  return res
}
const pkgCycles = scc(pkgs, (p) => [...pEdges.values()].filter((e) => e.from === p).map((e) => e.to)).filter((c) => c.length > 1)
const pkgComp = new Map<string, number>()
pkgCycles.forEach((c, i) => c.forEach((p) => pkgComp.set(p, i)))
for (const e of pEdges.values()) e.cyclic = pkgComp.has(e.from) && pkgComp.get(e.from) === pkgComp.get(e.to)
const fileIds = [...files.keys()]
const fileCycles = scc(fileIds, (f) => depList.filter((d) => d.from === f && !d.typeOnly).map((d) => d.to)).filter((c) => c.length > 1)

// ---------- svg helpers ----------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const CW = 6.6, LH = 15, HEAD = 28
const PAL = ['#e8f0fe', '#e6f4ea', '#fef7e0', '#fce8e6', '#f3e8fd', '#e0f7fa', '#fff3e0', '#eceff1']
const GROUP_COLOR: Record<string, string> = {}
;[...new Set(pkgs.map(groupOf))].forEach((g, i) => (GROUP_COLOR[g] = PAL[i % PAL.length]))

type ElkNode = { id: string; width?: number; height?: number; x?: number; y?: number; children?: ElkNode[]; edges?: ElkEdge[]; layoutOptions?: Record<string, string>; labels?: { text: string }[] }
type ElkEdge = { id: string; sources: string[]; targets: string[]; container?: string; sections?: { startPoint: P; endPoint: P; bendPoints?: P[] }[] }
type P = { x: number; y: number }

const elk = new ELK()
const pathOf = (e: ElkEdge, off: P) => {
  const s = e.sections![0]
  const pts = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p) => ({ x: p.x + off.x, y: p.y + off.y }))
  return pts
}
const abs = (n: ElkNode, off: P, m: Map<string, ElkNode & { ax: number; ay: number }>) => {
  const a = { ...n, ax: off.x + (n.x ?? 0), ay: off.y + (n.y ?? 0) }
  m.set(n.id, a)
  n.children?.forEach((c) => abs(c, { x: a.ax, y: a.ay }, m))
}
const edgePath = (pts: P[]) => 'M' + pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L')
const mid = (pts: P[]) => {
  let best = 0, bi = 0
  for (let i = 0; i < pts.length - 1; i++) { const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y); if (l > best) { best = l; bi = i } }
  return { x: (pts[bi].x + pts[bi + 1].x) / 2, y: (pts[bi].y + pts[bi + 1].y) / 2 }
}

const defs = `<defs>
<marker id="tri" markerUnits="userSpaceOnUse" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="13" markerHeight="13" orient="auto-start-reverse"><path d="M1,1 L11,6 L1,11 Z" fill="#fff" stroke="context-stroke" stroke-width="1.4"/></marker>
<marker id="dot" markerUnits="userSpaceOnUse" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto"><circle cx="5" cy="5" r="3.2" fill="context-stroke"/></marker>
<marker id="ar" markerUnits="userSpaceOnUse" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M1,1 L9,5 L1,9" fill="none" stroke="context-stroke" stroke-width="1.4"/></marker></defs>`

// Edge kinds: plain import (`use`), inheritance (`inh`: extends/augments, hollow triangle) and registration (`reg`: side-effect import, dotted, round end).
type EdgeRel = 'use' | 'inh' | 'reg'
const REL_COL: Record<EdgeRel, string> = { use: '#546e7a', inh: '#1565c0', reg: '#2e7d32' }
const REL_NAME: Record<EdgeRel, string> = { use: 'imports', inh: 'extends / augments', reg: 'registrations' }
const dashOf = (d: { rel: EdgeRel }) => (d.rel === 'inh' ? '' : d.rel === 'reg' ? ' stroke-dasharray="2 3"' : ' stroke-dasharray="6 3"')
const markOf = (d: { rel: EdgeRel }) => (d.rel === 'inh' ? 'tri' : d.rel === 'reg' ? 'dot' : 'ar')
/** Only registrations are drawn as extra edges: inheritance already is an import and would duplicate it (it is listed in the inversion table instead). */
const relsOfDep = (d: Dep): EdgeRel[] => (d.rels.has('registers') ? ['reg'] : [])

// ---------- package diagram ----------
async function packageDiagram() {
  const groups = [...new Set(pkgs.map(groupOf))]
  const pkgNode = (p: string): ElkNode => {
    const fs_ = pkgFiles(p).map((f) => path.posix.basename(f.id))
    const w = Math.max(p.length + 4, ...fs_.map((n) => n.length + 3)) * CW + 20
    return { id: p, width: Math.max(w, 120), height: HEAD + 8 + fs_.length * LH }
  }
  // transitive reduction (edges inside a cycle are kept): an edge a→b is implied if b is reachable from a another way
  const all = [...pEdges.values()]
  const reach = (from: string, to: string, skip: PEdge) => {
    const seen = new Set<string>([from]), q = [from]
    while (q.length) { const v = q.pop()!; for (const e of all) if (e !== skip && e.from === v && !seen.has(e.to)) { if (e.to === to) return true; seen.add(e.to); q.push(e.to) } }
    return false
  }
  const implied = new Set(all.filter((e) => !e.cyclic && reach(e.from, e.to, e)))
  const shown = [...all.filter((e) => !implied.has(e)), ...relEdges((p) => p)]
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'DOWN', 'elk.spacing.nodeNode': '30', 'elk.layered.spacing.nodeNodeBetweenLayers': '60', 'elk.edgeRouting': 'POLYLINE', 'elk.aspectRatio': '1.8', 'elk.padding': '[top=10,left=10,bottom=10,right=10]' },
    children: pkgs.map(pkgNode),
    edges: shown.map((e, i) => ({ id: 'e' + i, sources: [e.from], targets: [e.to] })),
  }
  const laid = (await elk.layout(graph as never)) as unknown as ElkNode & { width: number; height: number }
  const m = new Map<string, ElkNode & { ax: number; ay: number }>()
  abs(laid, { x: 0, y: 0 }, m)
  const W = laid.width, H = laid.height
  let s = `<svg class="hv" id="pkgsvg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg" font-family="ui-monospace,Menlo,monospace" font-size="11">${defs}`
  const style = (d: PEdge) => {
    const w = Math.min(1 + Math.log2(d.n) * 0.9, 5)
    return { w: d.rel === 'use' ? w : Math.min(w + 0.6, 5), col: d.rel !== 'use' ? REL_COL[d.rel] : d.cyclic ? '#d32f2f' : REL_COL.use }
  }
  const tip = (d: PEdge) => `<title>${esc(d.from)} → ${esc(d.to)} (${d.n} ${REL_NAME[d.rel]})\n${esc(d.items.slice(0, 30).join('\n'))}${d.items.length > 30 ? '\n…' : ''}</title>`
  // implied edges: curved, hidden until a package is hovered
  for (const d of implied) {
    const a = m.get(d.from)!, b = m.get(d.to)!
    const x1 = a.ax + a.width! / 2, y1 = a.ay + a.height!, x2 = b.ax + b.width! / 2, y2 = b.ay
    const { w, col } = style(d)
    s += `<g class="edge implied" data-from="${esc(d.from)}" data-to="${esc(d.to)}">${tip(d)}<path d="M${x1},${y1} C${x1},${y1 + 60} ${x2},${y2 - 60} ${x2},${y2}" fill="none" stroke="${col}" stroke-width="${w.toFixed(1)}" stroke-dasharray="6 3" marker-end="url(#ar)"/></g>`
  }
  laid.edges!.forEach((e) => {
    const d = shown[+e.id.slice(1)]
    const pts = pathOf(e, { x: 0, y: 0 })
    const { w, col } = style(d)
    const mp = mid(pts)
    s += `<g class="edge" data-from="${esc(d.from)}" data-to="${esc(d.to)}">${tip(d)}<path d="${edgePath(pts)}" fill="none" stroke="${col}" stroke-width="${w.toFixed(1)}"${dashOf(d)} marker-end="url(#${markOf(d)})" opacity="0.8"/><path d="${edgePath(pts)}" fill="none" stroke="transparent" stroke-width="10"/>${d.n > 1 ? `<text x="${mp.x}" y="${mp.y - 3}" font-size="10" fill="${col}" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="3">${d.n}</text>` : ''}</g>`
  })
  for (const p of pkgs) {
    const n = m.get(p)!
    const fl = pkgFiles(p)
    const cyc = pkgComp.has(p)
    s += `<g class="pkg" data-id="${esc(p)}"><rect x="${n.ax}" y="${n.ay}" width="${n.width}" height="${n.height}" fill="${GROUP_COLOR[groupOf(p)]}" stroke="${cyc ? '#d32f2f' : '#455a64'}" stroke-width="${cyc ? 2 : 1.2}"/><path d="M${n.ax},${n.ay + HEAD} H${n.ax! + n.width!}" stroke="#455a64"/><text x="${n.ax! + n.width! / 2}" y="${n.ay + 18}" text-anchor="middle" font-weight="700" fill="#263238">${esc(p)}</text>`
    fl.forEach((f, i) => { s += `<text x="${n.ax + 8}" y="${n.ay + HEAD + 15 + i * LH}" fill="#455a64">${esc(path.posix.basename(f.id))}</text>` })
    s += '</g>'
  }
  void groups
  return s + '</svg>'
}

// ---------- folder-level overview ----------
// Packages grouped into `nodeOf(pkg)` nodes (optionally nested in a parent box); edges are the file imports between nodes.
async function overview(id: string, nodeOf: (p: string) => string, parentOf: (n: string) => string | null, labelOf: (n: string) => string) {
  const nodes = [...new Set(pkgs.map(nodeOf))].sort()
  const members = (n: string) => pkgs.filter((p) => nodeOf(p) === n)
  const stat = (n: string) => { const fl = members(n).flatMap(pkgFiles); return `${fl.length} files, ${fl.reduce((a, f) => a + f.lines, 0)} lines` }
  const edges = new Map<string, PEdge>()
  for (const d of depList) {
    const a = nodeOf(files.get(d.from)!.pkg), b = nodeOf(files.get(d.to)!.pkg)
    if (a === b) continue
    const e = edges.get(a + '>' + b) ?? { from: a, to: b, n: 0, items: [], cyclic: false, rel: 'use' as EdgeRel }
    e.n++; if (e.items.length < 40) e.items.push(`${path.posix.basename(d.from)} → ${path.posix.basename(d.to)}`)
    edges.set(a + '>' + b, e)
  }
  const all = [...edges.values()]
  const comps = scc(nodes, (n) => all.filter((e) => e.from === n).map((e) => e.to)).filter((c) => c.length > 1)
  const compOf = new Map<string, number>()
  comps.forEach((c, i) => c.forEach((n) => compOf.set(n, i)))
  for (const e of all) e.cyclic = compOf.has(e.from) && compOf.get(e.from) === compOf.get(e.to)
  const reach = (from: string, to: string, skip: PEdge) => {
    const seen = new Set<string>([from]), q = [from]
    while (q.length) { const v = q.pop()!; for (const e of all) if (e !== skip && e.from === v && !seen.has(e.to)) { if (e.to === to) return true; seen.add(e.to); q.push(e.to) } }
    return false
  }
  const implied = new Set(all.filter((e) => !e.cyclic && reach(e.from, e.to, e)))
  const shown = [...all.filter((e) => !implied.has(e)), ...relEdges(nodeOf)]
  const leaf = (n: string): ElkNode => ({ id: n, width: Math.max(labelOf(n).length, stat(n).length) * CW + 28, height: 46 })
  const parents = [...new Set(nodes.map(parentOf).filter(Boolean) as string[])]
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'DOWN', 'elk.hierarchyHandling': 'INCLUDE_CHILDREN', 'elk.spacing.nodeNode': '28', 'elk.layered.spacing.nodeNodeBetweenLayers': '50', 'elk.edgeRouting': 'POLYLINE', 'elk.padding': '[top=10,left=10,bottom=10,right=10]' },
    children: [
      ...nodes.filter((n) => !parentOf(n)).map(leaf),
      ...parents.map((g) => ({ id: 'c:' + g, layoutOptions: { 'elk.padding': '[top=34,left=14,bottom=14,right=14]', 'elk.algorithm': 'layered', 'elk.direction': 'DOWN', 'elk.spacing.nodeNode': '24', 'elk.layered.spacing.nodeNodeBetweenLayers': '40' }, children: nodes.filter((n) => parentOf(n) === g).map(leaf) })),
    ],
    edges: shown.map((e, i) => ({ id: 'e' + i, sources: [e.from], targets: [e.to] })),
  }
  const laid = (await elk.layout(graph as never)) as unknown as ElkNode & { width: number; height: number }
  const m = new Map<string, ElkNode & { ax: number; ay: number }>()
  abs(laid, { x: 0, y: 0 }, m)
  const edgesOut: ElkEdge[] = []
  const collect = (n: ElkNode) => { n.edges?.forEach((e) => edgesOut.push(e)); n.children?.forEach(collect) }
  collect(laid)
  const style = (d: PEdge) => ({ w: Math.min(1 + Math.log2(d.n) * 0.9, 6), col: d.rel !== 'use' ? REL_COL[d.rel] : d.cyclic ? '#d32f2f' : REL_COL.use })
  const tip = (d: PEdge) => `<title>${esc(d.from)} → ${esc(d.to)} (${d.n} ${REL_NAME[d.rel]})\n${esc(d.items.slice(0, 30).join('\n'))}${d.n > 30 ? '\n…' : ''}</title>`
  let s = `<svg class="hv" id="${id}" viewBox="0 0 ${laid.width} ${laid.height}" width="${laid.width}" height="${laid.height}" xmlns="http://www.w3.org/2000/svg" font-family="ui-monospace,Menlo,monospace" font-size="11">${defs}`
  for (const g of parents) {
    const n = m.get('c:' + g)!
    s += `<g><rect x="${n.ax}" y="${n.ay}" width="${n.width}" height="${n.height}" rx="6" fill="${GROUP_COLOR[g] ?? '#eee'}" stroke="#90a4ae" stroke-dasharray="5 3"/><text x="${n.ax + 10}" y="${n.ay + 21}" font-weight="700" font-size="13" fill="#37474f">${esc(g)}/</text></g>`
  }
  for (const d of implied) {
    const a = m.get(d.from)!, b = m.get(d.to)!
    const x1 = a.ax + a.width! / 2, y1 = a.ay + a.height!, x2 = b.ax + b.width! / 2, y2 = b.ay
    const { w, col } = style(d)
    s += `<g class="edge implied" data-from="${esc(d.from)}" data-to="${esc(d.to)}">${tip(d)}<path d="M${x1},${y1} C${x1},${y1 + 50} ${x2},${y2 - 50} ${x2},${y2}" fill="none" stroke="${col}" stroke-width="${w.toFixed(1)}" stroke-dasharray="6 3" marker-end="url(#ar)"/></g>`
  }
  edgesOut.forEach((e) => {
    const d = shown[+e.id.slice(1)]
    const cont = e.container && e.container !== 'root' ? m.get(e.container)! : { ax: 0, ay: 0 }
    const pts = pathOf(e, { x: cont.ax, y: cont.ay })
    const { w, col } = style(d)
    const mp = mid(pts)
    s += `<g class="edge" data-from="${esc(d.from)}" data-to="${esc(d.to)}">${tip(d)}<path d="${edgePath(pts)}" fill="none" stroke="${col}" stroke-width="${w.toFixed(1)}"${dashOf(d)} marker-end="url(#${markOf(d)})" opacity="0.8"/><path d="${edgePath(pts)}" fill="none" stroke="transparent" stroke-width="10"/><text x="${mp.x}" y="${mp.y - 3}" font-size="10" fill="${col}" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="3">${d.n}</text></g>`
  })
  for (const n of nodes) {
    const b = m.get(n)!
    const cyc = compOf.has(n)
    s += `<g class="pkg" data-id="${esc(n)}"><rect x="${b.ax}" y="${b.ay}" width="${b.width}" height="${b.height}" fill="${GROUP_COLOR[groupOf(members(n)[0])] ?? '#eee'}" stroke="${cyc ? '#d32f2f' : '#455a64'}" stroke-width="${cyc ? 2 : 1.2}"/><text x="${b.ax! + b.width! / 2}" y="${b.ay + 20}" text-anchor="middle" font-weight="700" fill="#263238">${esc(labelOf(n))}</text><text x="${b.ax! + b.width! / 2}" y="${b.ay + 36}" text-anchor="middle" fill="#607d8b" font-size="10">${esc(stat(n))}</text></g>`
  }
  return s + '</svg>'
}

// ---------- file diagram per package ----------
async function fileDiagram(p: string) {
  const fl = pkgFiles(p)
  const ids = new Set(fl.map((f) => f.id))
  const children: ElkNode[] = []
  const edges: ElkEdge[] = []
  const meta: { from: string; to: string; label: string; typeOnly: boolean; ext: boolean; incoming: boolean; items: string; rel: EdgeRel }[] = []
  for (const f of fl) {
    const shown = f.exports.slice(0, 7)
    const lines = [...shown, ...(f.exports.length > shown.length ? [`… +${f.exports.length - shown.length} more`] : [])]
    const w = Math.max(f.id.length - p.length, ...lines.map((l) => l.length + 3)) * CW + 20
    children.push({ id: f.id, width: w, height: HEAD + 8 + Math.max(lines.length, 1) * LH })
  }
  // one stub for everything outside that is used by this package ("out"), one for everything that uses it ("in")
  const stubPk = { in: new Map<string, number>(), out: new Map<string, number>() }
  const stubKey = (_q: string, incoming: boolean) => (incoming ? 'in' : 'out')
  const aggregated = new Map<string, { from: string; to: string; names: string[]; typeOnly: boolean; n: number; ext: boolean; incoming: boolean; pk: Set<string>; rel: EdgeRel }>()
  for (const d of depList) {
    const fa = ids.has(d.from), fb = ids.has(d.to)
    if (!fa && !fb) continue
    let from = d.from, to = d.to, ext = false, incoming = false, other = ''
    if (fa && !fb) { other = files.get(d.to)!.pkg; to = stubKey(other, false); ext = true }
    else if (!fa && fb) { other = files.get(d.from)!.pkg; from = stubKey(other, true); ext = true; incoming = true }
    for (const rel of ['use' as EdgeRel, ...relsOfDep(d)]) {
      const k = (rel === 'use' ? '' : rel) + from + '>' + to
      const a = aggregated.get(k) ?? { from, to, names: [], typeOnly: true, n: 0, ext, incoming, pk: new Set<string>(), rel }
      a.names.push(...d.names); a.typeOnly = a.typeOnly && d.typeOnly; a.n++
      if (other && rel === 'use') { a.pk.add(other); const mp = incoming ? stubPk.in : stubPk.out; mp.set(other, (mp.get(other) ?? 0) + 1) }
      else if (other) a.pk.add(other)
      aggregated.set(k, a)
    }
  }
  const stubs = new Map<string, number>()
  if (stubPk.in.size) stubs.set('in', stubPk.in.size)
  if (stubPk.out.size) stubs.set('out', stubPk.out.size)
  const stubLines = (k: string) => [k === 'in' ? 'used by:' : 'depends on:', ...[...(k === 'in' ? stubPk.in : stubPk.out)].sort().map(([q, n]) => `${q} (${n})`)]
  for (const [k] of stubs) { const l = stubLines(k); children.push({ id: k, width: (Math.max(...l.map((x) => x.length)) + 2) * CW + 16, height: 12 + l.length * LH }) }
  let i = 0
  for (const a of aggregated.values()) { edges.push({ id: 'e' + i++, sources: [a.from], targets: [a.to] }); meta.push({ from: a.from, to: a.to, label: a.ext ? `${a.n}` : [...new Set(a.names)].slice(0, 6).join(', ') + (new Set(a.names).size > 6 ? ', …' : ''), typeOnly: a.typeOnly, ext: a.ext, incoming: a.incoming, items: [...a.pk].join(', '), rel: a.rel }) }
  const graph: ElkNode = { id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'DOWN', 'elk.spacing.nodeNode': '28', 'elk.layered.spacing.nodeNodeBetweenLayers': '50', 'elk.edgeRouting': 'POLYLINE', 'elk.padding': '[top=10,left=10,bottom=10,right=10]' }, children, edges }
  const laid = (await elk.layout(graph as never)) as unknown as ElkNode & { width: number; height: number }
  const m = new Map<string, ElkNode & { ax: number; ay: number }>()
  abs(laid, { x: 0, y: 0 }, m)
  let s = `<svg viewBox="0 0 ${laid.width} ${laid.height}" width="${laid.width}" height="${laid.height}" xmlns="http://www.w3.org/2000/svg" font-family="ui-monospace,Menlo,monospace" font-size="11">${defs}`
  laid.edges!.forEach((e) => {
    const d = meta[+e.id.slice(1)]
    const pts = pathOf(e, { x: 0, y: 0 })
    const mp = mid(pts)
    const col = d.rel !== 'use' ? REL_COL[d.rel] : d.ext ? '#90a4ae' : REL_COL.use
    const dash = d.rel === 'use' ? ` stroke-dasharray="${d.typeOnly ? '2 3' : '6 3'}"` : dashOf(d)
    s += `<g class="edge"><title>${esc(d.from)} → ${esc(d.to)} (${REL_NAME[d.rel]})\n${esc(d.ext ? d.items : d.label)}</title><path d="${edgePath(pts)}" fill="none" stroke="${col}" stroke-width="${d.rel === 'use' ? 1.3 : 1.8}"${dash} marker-end="url(#${markOf(d)})"/>${d.label ? `<text x="${mp.x}" y="${mp.y - 3}" font-size="9" fill="#78909c" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="3">${esc(d.label.length > 30 ? d.label.slice(0, 28) + '…' : d.label)}</text>` : ''}</g>`
  })
  for (const f of fl) {
    const n = m.get(f.id)!
    const shown = f.exports.slice(0, 7)
    const lines = [...shown, ...(f.exports.length > shown.length ? [`… +${f.exports.length - shown.length} more`] : [])]
    const unused = (x: string) => !f.allUsed && !f.used.has(x)
    s += `<g><rect x="${n.ax}" y="${n.ay}" width="${n.width}" height="${n.height}" fill="#fff" stroke="#455a64" stroke-width="1.2"/><text x="${n.ax! + n.width! / 2}" y="${n.ay + 18}" text-anchor="middle" font-weight="700" fill="#263238">${esc(path.posix.basename(f.id))}</text><path d="M${n.ax},${n.ay + HEAD} H${n.ax! + n.width!}" stroke="#455a64"/>`
    lines.forEach((l, j) => { s += `<text x="${n.ax + 8}" y="${n.ay + HEAD + 15 + j * LH}" fill="${shown.includes(l) && unused(l) ? '#b0bec5' : '#455a64'}">${shown.includes(l) ? '+ ' : ''}${esc(l)}</text>` })
    s += '</g>'
  }
  for (const [k] of stubs) {
    const n = m.get(k)!
    s += `<g><rect x="${n.ax}" y="${n.ay}" width="${n.width}" height="${n.height}" rx="4" fill="#f5f5f5" stroke="#90a4ae" stroke-dasharray="4 2"/>`
    stubLines(k).forEach((l, j) => { s += `<text x="${n.ax + 8}" y="${n.ay + 16 + j * LH}" fill="#546e7a"${j ? '' : ' font-weight="700"'}>${esc(l)}</text>` })
    s += '</g>'
  }
  return s + '</svg>'
}

// ---------- inversion points ----------
// Abstractions that other modules extend/augment (the abstraction knows nobody) and the files that register such modules.
const inversion = () => {
  const by = (rel: Rel) => {
    const m = new Map<string, string[]>()
    for (const d of depList) if (d.rels.has(rel)) (m.get(d.to) ?? m.set(d.to, []).get(d.to)!).push(d.from)
    return [...m].sort((a, b) => b[1].length - a[1].length)
  }
  const ext = new Map<string, Set<string>>()
  for (const r of ['extends', 'augments'] as Rel[]) for (const [to, fr] of by(r)) fr.forEach((f) => (ext.get(to) ?? ext.set(to, new Set()).get(to)!).add(f))
  const row = (to: string, fr: string[], knows: string) => `<tr><td class="l"><code>${esc(to)}</code></td><td>${fr.length}</td><td class="l">${esc(fr.map((f) => f.replace(/^model\//, '')).sort().join(', '))}</td><td>${knows}</td></tr>`
  const imports = (to: string) => depList.filter((d) => d.from === to).map((d) => d.to)
  const rows = [...ext].sort((a, b) => b[1].size - a[1].size).map(([to, fr]) => {
    const implementers = [...fr]
    const back = implementers.filter((f) => imports(to).includes(f))
    return row(to, implementers, back.length ? `<span style="color:#d32f2f">${back.length} importer(s) back</span>` : 'nobody')
  }).join('')
  const regBy = new Map<string, string[]>()
  for (const d of depList) if (d.rels.has('registers')) (regBy.get(d.from) ?? regBy.set(d.from, []).get(d.from)!).push(d.to)
  const reg = [...regBy].sort((x, y) => y[1].length - x[1].length).map(([from, to]) => `<tr><td class="l"><code>${esc(from)}</code></td><td>${to.length}</td><td class="l">${esc(to.map((f) => f.replace(/^model\//, '')).sort().join(', '))}</td></tr>`).join('')
  return `<table><tr><th class="l">abstraction (extended / augmented)</th><th>#</th><th class="l">implemented by</th><th>abstraction imports</th></tr>${rows}</table>
<h3>Registration</h3><table><tr><th class="l">registered by</th><th>#</th><th class="l">modules it registers</th></tr>${reg}</table>`
}

// ---------- metrics ----------
const fanOut = (f: string) => depList.filter((d) => d.from === f)
const fanIn = (f: string) => depList.filter((d) => d.to === f)
const rows = [...files.values()].map((f) => {
  const out = fanOut(f.id), inn = fanIn(f.id)
  const unused = f.allUsed ? 0 : f.exports.filter((x) => !f.used.has(x)).length
  const outPk = new Set(out.map((d) => files.get(d.to)!.pkg).filter((q) => q !== f.pkg)).size
  const inPk = new Set(inn.map((d) => files.get(d.from)!.pkg).filter((q) => q !== f.pkg)).size
  const cohesion = new Set(inn.map((d) => files.get(d.from)!.pkg)).size
  return { f, out: out.length, inn: inn.length, outPk, inPk, unused, cohesion, instab: out.length + inn.length ? out.length / (out.length + inn.length) : 0 }
})
const pkgRows = pkgs.map((p) => {
  const fl = new Set(pkgFiles(p).map((f) => f.id))
  const internal = depList.filter((d) => fl.has(d.from) && fl.has(d.to)).length
  const outE = depList.filter((d) => fl.has(d.from) && !fl.has(d.to)).length
  const inE = depList.filter((d) => !fl.has(d.from) && fl.has(d.to)).length
  const lines = pkgFiles(p).reduce((a, f) => a + f.lines, 0)
  return { p, n: fl.size, lines, internal, outE, inE, cohesion: internal + outE ? internal / (internal + outE) : 1, instab: outE + inE ? outE / (outE + inE) : 0, out: new Set([...pEdges.values()].filter((e) => e.from === p).map((e) => e.to)).size, inn: new Set([...pEdges.values()].filter((e) => e.to === p).map((e) => e.from)).size }
})

// ---------- html ----------
const matrix = () => {
  let s = '<table class="dsm"><tr><th></th>' + pkgs.map((_, i) => `<th class="c">${i + 1}</th>`).join('') + '</tr>'
  pkgs.forEach((a, i) => {
    s += `<tr><th class="r">${i + 1} ${esc(a)}</th>`
    pkgs.forEach((b, j) => {
      const e = pEdges.get(a + '>' + b)
      s += i === j ? '<td class="diag"></td>' : e ? `<td class="${e.cyclic ? 'cy' : 'on'}" title="${esc(a)} → ${esc(b)}: ${e.n}">${e.n}</td>` : '<td></td>'
    })
    s += '</tr>'
  })
  return s + '</table><p class="note">Row depends on column. Red = in a dependency cycle between packages.</p>'
}
const pct = (x: number) => (x * 100).toFixed(0) + '%'
const main = async () => {
  const pkgSvg = await packageDiagram()
  const top = await overview('ovtop', groupOf, () => null, (n) => (n === 'app' ? 'App, main' : n + '/'))
  const nested = await overview('ovnested', (p) => (p === '(root)' ? 'app' : ['model', 'ui'].includes(p.split('/')[0]) ? p.split('/').slice(0, 2).join('/') : p.split('/')[0]), (n) => (n.includes('/') ? n.split('/')[0] : null), (n) => (n.includes('/') ? n.split('/')[1] : n === 'app' ? 'App, main' : n + '/'))
  const details: string[] = []
  for (const p of pkgs) details.push(`<details><summary><b>${esc(p)}</b> <span class="dim">${pkgFiles(p).length} files, ${pkgFiles(p).reduce((a, f) => a + f.lines, 0)} lines</span></summary><div class="scroll">${await fileDiagram(p)}</div></details>`)
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>HazardFox architecture</title><style>
body{font:14px system-ui,sans-serif;margin:24px;color:#263238;background:#fafafa}h1{margin:0 0 4px}h2{margin-top:36px;border-bottom:1px solid #cfd8dc;padding-bottom:4px}
.dim{color:#78909c;font-weight:400}.scroll{overflow:auto;background:#fff;border:1px solid #cfd8dc;padding:8px;margin:6px 0}
table{border-collapse:collapse;font-size:12px}td,th{border:1px solid #e0e0e0;padding:2px 6px;text-align:right}th{background:#eceff1}th.r{text-align:left;font-family:ui-monospace,Menlo,monospace;white-space:nowrap}
.dsm td{width:20px;text-align:center}.dsm td.on{background:#cfd8dc}.dsm td.cy{background:#ef9a9a}.dsm td.diag{background:#546e7a}.dsm th.c{padding:2px 4px}
td.l,th.l{text-align:left;font-family:ui-monospace,Menlo,monospace}.warn{color:#c62828}.note{color:#78909c;font-size:12px}details{margin:4px 0}summary{cursor:pointer;padding:3px 0}
.edge:hover path{stroke:#1565c0;opacity:1}.edge.implied{display:none}svg.hl .edge.implied.on{display:inline}.pkg{cursor:default}svg.hl .edge{opacity:.12}svg.hl .edge.on{opacity:1}svg.hl .edge.on path{stroke:#1565c0}
.legend span{margin-right:18px}svg{max-width:100%;height:auto}
</style></head><body>
<h1>HazardFox architecture</h1>
<p class="dim">Generated from the imports in <code>src/</code> by <code>npm run arch</code> (tests excluded). ${files.size} files in ${pkgs.length} packages, ${depList.length} file-level and ${pEdges.size} package-level dependencies. Arrows point from the importing to the imported package (importer above). Do not edit by hand.</p>
<p class="legend"><span style="color:#2e7d32">┈● registers (side-effect import that makes a module register itself)</span></p>
<p class="legend"><span>━ ┅ dependency (label = number of file imports; hover for the list)</span><span style="color:#d32f2f">━ package cycle</span><span>hover a package to highlight its dependencies, including transitively implied ones (hidden otherwise)</span><span>colour = layer</span></p>
<h2>Overview: top-level folders</h2><p class="note">Each top-level folder of <code>src/</code> as one box; arrows are file imports summed up.</p><div class="scroll">${top}</div>
<h2>Overview: model/ and ui/ as packages</h2><p class="note"><code>model/</code> and <code>ui/</code> are packages containing their sub-folders; everything else collapsed.</p><div class="scroll">${nested}</div>
<h2>Inversion points</h2><p class="note">Where a dependency is inverted (extends / augments, listed here instead of drawn as arrows, since each is also an import): the abstraction (kernel) declares an interface and does not import the modules that extend it. Column <i>abstraction imports</i> must read “nobody”; a red entry would be a cycle at the type level.</p>${inversion()}
<h2>Package diagram</h2><div class="scroll">${pkgSvg}</div>
${pkgCycles.length ? `<p class="warn"><b>Package cycles:</b> ${pkgCycles.map((c) => c.join(' ⇄ ')).join('; ')}</p>` : '<p>No cycles between packages.</p>'}
${fileCycles.length ? `<p class="warn"><b>File-level import cycles (value imports):</b> ${fileCycles.map((c) => c.join(' ⇄ ')).join('; ')}</p>` : '<p>No file-level import cycles.</p>'}
<h2>Package dependency matrix</h2>${matrix()}
<h2>Package metrics</h2><table><tr><th class="l">package</th><th>files</th><th>lines</th><th title="file imports inside the package">internal</th><th title="file imports leaving the package">out</th><th title="file imports arriving from other packages">in</th><th title="internal / (internal + out): higher = more self-contained">cohesion</th><th title="out / (in + out): 1 = depends on others, 0 = depended upon">instability</th><th title="distinct packages depended on">pkgs out</th><th title="distinct packages depending on this">pkgs in</th></tr>
${pkgRows.map((r) => `<tr><td class="l">${esc(r.p)}</td><td>${r.n}</td><td>${r.lines}</td><td>${r.internal}</td><td>${r.outE}</td><td>${r.inE}</td><td>${pct(r.cohesion)}</td><td>${pct(r.instab)}</td><td>${r.out}</td><td>${r.inn}</td></tr>`).join('')}</table>
<h2>File diagrams</h2><p class="note">UML-style: file = class box listing its exports (grey = exported but never imported elsewhere). Dashed stub boxes are other packages (← users, → dependencies); dotted arrows are type-only imports.</p>
${details.join('\n')}
<h2>File metrics</h2><p class="note">Sorted by size. <b>consumers</b> = distinct packages importing the file (incl. its own); a large file with many unrelated consumers and many exports is a candidate to split. <b>unused</b> = exports no file imports.</p>
<table><tr><th class="l">file</th><th>lines</th><th>exports</th><th>unused</th><th>in</th><th>out</th><th>pkgs out</th><th>consumer pkgs</th><th>instability</th></tr>
${rows.sort((a, b) => b.f.lines - a.f.lines).map((r) => `<tr><td class="l">${esc(r.f.id)}</td><td>${r.f.lines}</td><td>${r.f.exports.length}</td><td>${r.unused || ''}</td><td>${r.inn}</td><td>${r.out}</td><td>${r.outPk}</td><td>${r.cohesion}</td><td>${pct(r.instab)}</td></tr>`).join('')}</table>
<script>
document.querySelectorAll('svg.hv').forEach(svg=>{
svg.querySelectorAll('.pkg').forEach(n=>{n.addEventListener('mouseenter',()=>{const id=n.dataset.id;svg.classList.add('hl');svg.querySelectorAll('.edge').forEach(e=>e.classList.toggle('on',e.dataset.from===id||e.dataset.to===id))});n.addEventListener('mouseleave',()=>{svg.classList.remove('hl');svg.querySelectorAll('.edge.on').forEach(e=>e.classList.remove('on'))})})});
</script></body></html>`
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.writeFileSync(outFile, html)
  console.log(`architecture/index.html: ${files.size} files, ${pkgs.length} packages, ${depList.length} deps, ${pkgCycles.length} package cycles, ${fileCycles.length} file cycles`)
}
main()
