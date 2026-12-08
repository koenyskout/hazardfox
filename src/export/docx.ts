import {
  AlignmentType, Bookmark, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, InternalHyperlink, Packer, PageNumber, PageOrientation, Paragraph,
  ShadingType, Table, TableCell, TableRow, TextDirection, TextRun, VerticalAlign, VerticalMergeType, WidthType,
} from 'docx'
import type { Project } from '../model/project/item'
import { domainSvg, structureSvg, svgToPng } from './structureImage'
import { ICON_NAMES, ICON_RE, iconSvg, stripIcons, TABLE_ICON } from './icons'
import { KW_OPEN } from '../model/lang/text/print'
import { KW_CLOSE } from '../model/lang/text/print'
import { buildTables, chapters, type ExportOptions, type Table as Tbl, type TraceGrid } from './tables'

// Palette of the app (styles.css): navy --accent-2, orange --accent, status colours.
// All formatting lives in the named styles below (STYLES); the builders only reference style ids.
// Records are "cards" made of ordinary paragraphs: a paragraph style gives the coloured bar (left border) and
// the background (shading); Word draws consecutive paragraphs with identical borders as one box.
const NAVY = '1F3A5F', ORANGE = 'E8590C', MUTED = '6B7686', LINE = 'E1E5EA', TEXT = '1C2430', CHIP = 'EEF2F7', SOFT = 'FFF1E6', CARD = 'F9FAFB', NEUTRAL = 'C9D1DB'
const STATUS: Record<string, string> = { draft: '6B7686', review: 'B7791F', approved: '2A9D5C' }
const FONT = 'Calibri'
const TOTAL = 9638 // usable width in twips on portrait A4 with 2 cm margins
const LABEL_W = 1800, STEP_W = 700, PAD = 240, RIGHT = 160

const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
const rule = (color: string, size: number) => ({ bottom: { style: BorderStyle.SINGLE, size, color, space: 4 } })

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
type P = { id: string; name: string; basedOn?: string; next?: string; run?: Record<string, unknown>; paragraph?: Record<string, unknown> }
const para = (id: string, name: string, run: P['run'], paragraph: P['paragraph'], extra: Partial<P> = {}): P => ({ id, name, basedOn: 'Normal', quickFormat: true, run, paragraph, ...extra } as P)
const chr = (id: string, name: string, run: Record<string, unknown>) => ({ id, name, basedOn: 'DefaultParagraphFont', quickFormat: true, run })


const heading3Run = { size: 21, bold: true, color: NAVY }
const heading3Par = { keepNext: true, spacing: { after: 80, line: 264 }, tabStops: [{ type: 'right', position: TOTAL - RIGHT - 200 }] }

/** Card look: coloured bar on the left, light background, padding via invisible top/bottom borders. */
const card = (color: string, left = PAD, hanging = 0) => ({
  border: { top: { style: BorderStyle.SINGLE, size: 4, color: CARD, space: 5 }, bottom: { style: BorderStyle.SINGLE, size: 4, color: CARD, space: 5 }, right: none, left: { style: BorderStyle.SINGLE, size: 24, color, space: 8 } },
  shading: { type: ShadingType.CLEAR, fill: CARD, color: 'auto' },
  indent: { left, right: RIGHT, ...(hanging ? { hanging } : {}) },
})
const BARS: [string, string][] = [['', NEUTRAL], ...Object.entries(STATUS).map(([k, c]) => [cap(k), c] as [string, string])]
const barStyles = (): P[] => BARS.flatMap(([sfx, color]) => [
  para('Heading3' + sfx, 'heading 3' + (sfx ? ' ' + sfx : ''), heading3Run, { ...heading3Par, ...card(color), outlineLevel: 2 }, { next: 'Field' + sfx }),
  para('Field' + sfx, 'Record Field' + (sfx ? ' ' + sfx : ''), { size: 19 }, { spacing: { after: 50, line: 264 }, ...card(color, PAD + LABEL_W, LABEL_W), tabStops: [{ type: 'left', position: PAD + LABEL_W }] }),
])

/** Named styles of the report: the single place that says how things look. */
const STYLES = {
  default: { document: { run: { font: FONT, size: 18, color: TEXT } } },
  paragraphStyles: [
    // structure (navigation pane / outline)
    para('Title', 'Title', { size: 72, bold: true, color: NAVY }, { spacing: { after: 160 } }, { next: 'Subtitle' }),
    para('Subtitle', 'Subtitle', { size: 22, color: MUTED }, { spacing: { after: 360 }, border: rule(ORANGE, 24) }, { next: 'BodyText' }),
    para('Heading1', 'heading 1', { size: 34, bold: true, color: NAVY }, { pageBreakBefore: true, keepNext: true, spacing: { before: 0, after: 200 }, border: rule(ORANGE, 12), outlineLevel: 0 }, { next: 'BodyText' }),
    para('Heading2', 'heading 2', { size: 24, bold: true, color: NAVY }, { keepNext: true, spacing: { before: 300, after: 120 }, outlineLevel: 1 }, { next: 'BodyText' }),
    // cover
    para('CoverEyebrow', 'Cover Eyebrow', { size: 24, bold: true, color: ORANGE, allCaps: true, characterSpacing: 40 }, { spacing: { before: 600, after: 120 } }),
    para('CoverHeading', 'Cover Heading', { size: 26, bold: true, color: NAVY }, { keepNext: true, spacing: { before: 360, after: 100 } }, { next: 'BodyText' }),
    para('BodyText', 'Body Text', { size: 21 }, { spacing: { after: 100, line: 276 } }),
    para('TOC1', 'toc 1', { size: 21 }, { spacing: { after: 50 } }),
    para('TOC2', 'toc 2', { size: 19 }, { spacing: { after: 20 }, indent: { left: 500 } }),
    para('Figure', 'Figure', {}, { alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
    para('Spacer', 'Spacer', { size: 8 }, { spacing: { after: 0, line: 160 } }),
    // records (cards): Heading 3 / Record Field per status colour
    ...barStyles(),
    para('CardTitle', 'Card Title', heading3Run, { ...heading3Par, ...card(NEUTRAL) }, { next: 'TraceStep' }),
    para('MatrixCell', 'Matrix Cell', { size: 15 }, { spacing: { before: 0, after: 0, line: 220 } }),
    para('TraceStep', 'Trace Step', { size: 19 }, { spacing: { before: 60, after: 20, line: 252 }, ...card(NEUTRAL, PAD + STEP_W, STEP_W), tabStops: [{ type: 'left', position: PAD + STEP_W }] }),
    para('TraceDetail', 'Trace Detail', { size: 16, color: MUTED }, { spacing: { after: 20 }, ...card(NEUTRAL, PAD + STEP_W) }),
    // page furniture
    para('Header', 'header', { size: 16, color: MUTED }, { border: rule(LINE, 4), tabStops: [{ type: 'right', position: TOTAL }] }),
    para('Footer', 'footer', { size: 15, color: MUTED }, { tabStops: [{ type: 'right', position: TOTAL }] }),
  ],
  characterStyles: [
    chr('Hyperlink', 'Hyperlink', { color: NAVY, underline: { type: 'single' } }),
    chr('SectionNumber', 'Section Number', { bold: true, color: ORANGE }),
    chr('RecordId', 'Record ID', { bold: true, color: ORANGE }),
    chr('FieldLabel', 'Field Label', { size: 15, bold: true, color: MUTED, allCaps: true, characterSpacing: 10 }),
    chr('MatrixHead', 'Matrix Head', { size: 14, bold: true, color: NAVY }),
    chr('Accent', 'Accent', { color: ORANGE }),
    chr('Strong', 'Strong', { bold: true }),
    chr('HeaderName', 'Header Name', { bold: true, color: NAVY }),
    chr('Tag', 'Tag', { size: 16, color: NAVY, shading: { type: ShadingType.CLEAR, fill: CHIP, color: 'auto' } }),
    chr('Flag', 'Flag', { bold: true, color: 'C92A2A' }),
    chr('RiskHigh', 'Risk High', { bold: true, color: 'C92A2A' }),
    chr('RiskMedium', 'Risk Medium', { bold: true, color: 'B7791F' }),
    chr('RiskLow', 'Risk Low', { bold: true, color: '2A9D5C' }),
    chr('Formal', 'Formal', { font: 'Courier New', size: 16, shading: { type: 'clear', fill: 'E3ECFA', color: 'auto' } }),
    chr('FormalKw', 'Formal Keyword', { font: 'Courier New', size: 16, bold: true, shading: { type: 'clear', fill: 'E3ECFA', color: 'auto' } }),
    chr('Warning', 'Warning', { color: 'B7791F' }),
    chr('StepTime', 'Step Time', { bold: true, color: ORANGE }),
    ...Object.entries(STATUS).map(([k, color]) => chr('Status' + cap(k), 'Status ' + cap(k), { size: 16, bold: true, color })),
  ],
}

type Child = TextRun | InternalHyperlink | ImageRun
const ch = (text: string, style?: string, o: { break?: number } = {}) => new TextRun({ text, style, break: o.break })
const dot = (st: string) => ch('● ' + st, 'Status' + cap(st))

// Cross-references: label (H-1, V-5, OP-2, UCA-3, LS-1.2, ...) or exact title of a record -> bookmark of its heading
const LABEL = /[A-Z]+(?:-[A-Z]+)*-\d+(?:\.\d+)*/g
let known = new Set<string>()
let byTitle = new Map<string, string>()
let alias: Record<string, { to: string; title: string }> = {}
let iconPng = new Map<string, Uint8Array>()
const mark = (label: string) => 'rec_' + (alias[label]?.to ?? label).replace(/[^A-Za-z0-9]/g, '_')
/** A layer icon as a small inline picture. */
const iconRun = (name: string) => iconPng.has(name) ? [new ImageRun({ type: 'png', data: iconPng.get(name)!, transformation: { width: 13, height: 13 }, altText: { title: name, description: name, name } })] : []
/** Text holding icon markers as runs: pictures for the markers, the rest through `rest`. */
function withIcons(text: string, rest: (t: string, first: boolean) => Child[]): Child[] {
  const out: Child[] = []
  let last = 0
  for (const m of text.matchAll(ICON_RE)) {
    if (m.index! > last) out.push(...rest(text.slice(last, m.index), !out.length))
    out.push(...iconRun(m[1]), ch(' '))
    last = m.index! + m[0].length
  }
  if (last < text.length || !out.length) out.push(...rest(text.slice(last), !out.length))
  return out
}
const link = (label: string, text: string, brk = 0): InternalHyperlink => new InternalHyperlink({ anchor: mark(label), children: [ch(text, 'Hyperlink', { break: brk })] })

/** Text with references to known records turned into internal hyperlinks. */
function linked(text: string, brk: number): Child[] {
  const out: Child[] = []
  const exact = byTitle.get(text)
  if (exact) return [link(exact, text, brk)]
  let last = 0, first = true
  const plain = (t: string) => { if (t) { out.push(ch(t, undefined, first ? { break: brk } : {})); first = false } }
  for (const m of text.matchAll(LABEL)) {
    if (!known.has(m[0])) continue
    plain(text.slice(last, m.index))
    out.push(link(m[0], m[0], first ? brk : 0)); first = false
    last = m.index! + m[0].length
  }
  plain(text.slice(last))
  return out.length ? out : [ch('', undefined, { break: brk })]
}

/** Columns holding formal conditions: monospace, indentation kept. */
const FORMAL = new Set(['Formal condition', 'Formal context', 'Precondition', 'Postcondition', 'Computed from', 'Holds when'])

/** A formal line as runs: monospace, keywords (marked by `KW_OPEN`/`KW_CLOSE`) bold. */
const formalRuns = (line: string, br: number): Child[] => line.split(new RegExp(`(${KW_OPEN}[^${KW_CLOSE}]*${KW_CLOSE})`)).filter((t) => t).map((t, i) => t[0] === KW_OPEN ? ch(t.slice(1, -1), 'FormalKw', i ? {} : { break: br }) : ch(t, 'Formal', i ? {} : { break: br }))

/** Value of one field as runs: flags and ratings coloured, tags as chips, references linked, lines joined by breaks. */
function valueRuns(col: string, text: string): Child[] {
  return text.split('\n').flatMap((line, k): Child[] => {
    const br = k ? 1 : 0
    if (col === 'Tags') return line.split(', ').flatMap((t, i) => [...(i ? [ch('  ')] : []), ch(` ${t} `, 'Tag', i ? {} : { break: br })])
    if (col === 'Security' || col === 'Adversarial') return [ch(line === 'yes' ? '● yes' : line, 'Flag', { break: br })]
    if (col === 'Risk') return [ch(line, Number(line) >= 15 ? 'RiskHigh' : Number(line) >= 8 ? 'RiskMedium' : 'RiskLow', { break: br })]
    if (FORMAL.has(col)) return formalRuns(line, br)
    return [...(br ? [ch('', undefined, { break: br })] : []), ...withIcons(line, (t) => linked(t, 0))]
  })
}

const sfxOf = (status: string) => (status ? cap(status) : '')
const field = (label: string, value: Child[], status: string, keep: boolean) => new Paragraph({ style: 'Field' + sfxOf(status), keepNext: keep, keepLines: true, children: [ch(label, 'FieldLabel'), ch('\t'), ...value] })

const gap = () => new Paragraph({ style: 'Spacer', children: [] })

const made = new Set<string>()
/** Heading of a record: a Heading 3 (navigation pane) with id (the link target), title and status at the right. */
const heading = (id: string, title: string, status: string, style = 'Heading3' + sfxOf(status), target = true, icon = '') => new Paragraph({
  style,
  children: [...(icon ? [...iconRun(icon), ch(' ')] : []), ...(id ? [target && known.has(id) && !made.has(id) && made.add(id) ? new Bookmark({ id: mark(id), children: [ch(id + '  ', 'RecordId')] }) : ch(id + '  ', 'RecordId')] : []), ch(title), ...(status ? [ch(title.length > 62 ? '   ' : '\t'), dot(status)] : [])],
})

/** A scenario trace as a table below its card: a column per step, rows for what happens, events, checks, then the state by layer (changed values shaded, belief/world mismatches red). */
function traceTable(g: TraceGrid): Table {
  const first = 2300, w = Math.floor((TOTAL - first) / Math.max(1, g.steps.length))
  const b = { style: BorderStyle.SINGLE, size: 4, color: LINE }, borders = { top: b, bottom: b, left: b, right: b }
  const cell = (lines: { text: string; style?: string }[], width: number, shade?: string, span = 1, head = false) => new TableCell({
    width: { size: width, type: WidthType.DXA }, borders, columnSpan: span, margins: { top: 20, bottom: 20, left: 70, right: 70 },
    shading: shade ? { type: ShadingType.CLEAR, color: 'auto', fill: shade } : undefined,
    children: (lines.length ? lines : [{ text: '' }]).map((l) => new Paragraph({ style: 'MatrixCell', keepNext: true, children: [ch(l.text, l.style ?? (head ? 'MatrixHead' : undefined))] })),
  })
  const row = (label: string, cells: { text: string[]; style?: string; shade?: string }[], head = false) => new TableRow({
    cantSplit: true, tableHeader: head,
    children: [cell([{ text: label, style: 'MatrixHead' }], first, CHIP), ...cells.map((c) => cell(c.text.map((text) => ({ text, style: c.style ?? (text.startsWith('≠') || text.startsWith('✗') ? 'Warning' : undefined) })), w, head ? CHIP : c.shade))],
  })
  const rows = [row('Trace (shaded: changed; red: belief differs from world)', g.steps.map((s) => ({ text: [s.t], style: 'StepTime' })), true)]
  const text = (label: string, f: (s: TraceGrid['steps'][number]) => string[]) => { if (g.steps.some((s) => f(s).length)) rows.push(row(label, g.steps.map((s) => ({ text: f(s) })))) }
  text('What happens', (s) => (s.note ? [s.note] : []))
  text('Events', (s) => s.events)
  text('Checks', (s) => s.flags)
  let last = ''
  for (const r of g.rows) {
    if (r.group !== last) { last = r.group; rows.push(new TableRow({ cantSplit: true, children: [cell([{ text: r.group.toUpperCase(), style: 'MatrixHead' }], TOTAL, CHIP, g.steps.length + 1)] })) }
    rows.push(row(r.name, r.cells.map((c) => ({ text: [c.v], shade: c.changed ? SOFT : undefined, style: c.bad ? 'Warning' : undefined }))))
  }
  return new Table({ width: { size: first + w * g.steps.length, type: WidthType.DXA }, columnWidths: [first, ...g.steps.map(() => w)], rows })
}

/** The one real table of the report: a traceability matrix (rows × columns with a mark), column labels turned upright. */
function matrixTable(t: Tbl): Table {
  const first = 2900, w = Math.max(220, Math.min(420, Math.floor((TOTAL - first) / Math.max(1, t.columns.length - 1))))
  const b = { style: BorderStyle.SINGLE, size: 4, color: LINE }, borders = { top: b, bottom: b, left: b, right: b }
  const cell = (text: string, width: number, o: { head?: boolean; label?: boolean; shade?: string } = {}) => new TableCell({
    width: { size: width, type: WidthType.DXA }, borders, verticalAlign: VerticalAlign.CENTER, margins: { top: 20, bottom: 20, left: 60, right: 60 },
    textDirection: o.head && !o.label ? TextDirection.BOTTOM_TO_TOP_LEFT_TO_RIGHT : undefined,
    shading: o.shade ? { type: ShadingType.CLEAR, color: 'auto', fill: o.shade } : undefined,
    children: [new Paragraph({ style: 'MatrixCell', alignment: o.label ? AlignmentType.LEFT : AlignmentType.CENTER, children: [ch(text, o.head ? 'MatrixHead' : o.label ? undefined : 'Accent')] })],
  })
  const head = new TableRow({ tableHeader: true, cantSplit: true, height: { value: 900, rule: 'atLeast' as never }, children: t.columns.map((c, i) => cell(c, i ? w : first, { head: true, label: !i, shade: CHIP })) })
  const body = t.rows.map((r) => new TableRow({ cantSplit: true, children: r.map((v, i) => cell(v, i ? w : first, { label: !i, shade: i && v ? SOFT : undefined })) }))
  return new Table({ width: { size: first + w * (t.columns.length - 1), type: WidthType.DXA }, columnWidths: [first, ...t.columns.slice(1).map(() => w)], rows: [head, ...body] })
}

/** Plain grid of IDs (loss, hazard, UCA, scenario chains); each cell links to its item. */
function gridTable(t: Tbl): Table {
  const ws = t.widths ?? t.columns.map(() => 1), sum = ws.reduce((x, y) => x + y, 0), cw = ws.map((x) => Math.floor((TOTAL * x) / sum))
  const bd = { style: BorderStyle.SINGLE, size: 4, color: LINE }, borders = { top: bd, bottom: bd, left: bd, right: bd }
  const cell = (text: string, head: boolean, c: number, merge?: 'restart' | 'continue') => new TableCell({
    width: { size: cw[c], type: WidthType.DXA }, borders, margins: { top: 30, bottom: 30, left: 80, right: 80 }, verticalAlign: VerticalAlign.CENTER,
    verticalMerge: merge === 'restart' ? VerticalMergeType.RESTART : merge === 'continue' ? VerticalMergeType.CONTINUE : undefined,
    shading: head ? { type: ShadingType.CLEAR, color: 'auto', fill: CHIP } : undefined,
    children: [new Paragraph({ style: 'MatrixCell', children: head ? [ch(text, 'MatrixHead')] : linked(text, 0) })],
  })
  // a cell repeating the one above (with the same cells to its left) is merged into it, so each loss, hazard and UCA appears once
  const same = (r: number, c: number) => r > 0 && t.rows[r].slice(0, c + 1).every((v, i) => v === t.rows[r - 1][i]) && t.rows[r][c] !== ''
  const head = new TableRow({ tableHeader: true, cantSplit: true, children: t.columns.map((c, ci) => cell(c, true, ci)) })
  const body = t.rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((v, c) => cell(same(ri, c) ? '' : v, false, c, same(ri, c) ? 'continue' : t.rows[ri + 1] && same(ri + 1, c) ? 'restart' : undefined)) }))
  return new Table({ width: { size: cw.reduce((x, y) => x + y, 0), type: WidthType.DXA }, columnWidths: cw, rows: [head, ...body] })
}

/** Report records as paragraphs: one card per item (Heading 3 + its non-empty fields), coloured by status. */
function cards(t: Tbl): (Paragraph | Table)[][] {
  const hasId = t.columns[0] === 'ID'
  const hc = t.columns.indexOf(HEADING_COL[t.name] ?? '')
  const st = t.columns.indexOf('Status')
  return t.rows.map((r) => {
    const status = STATUS[r[st]] ? r[st] : ''
    const titleIdx = hc >= 0 ? hc : hasId ? 1 : 0
    const idTxt = hasId ? r[0] : ''
    const fields = t.columns.map((c, i) => ({ c, i, v: r[i] ?? '' })).filter(({ i, v }) => v !== '' && i !== titleIdx && !(hasId && i === 0) && i !== st)
    const lay = /^\uE000([a-z-]+)\uE001/.exec(r[titleIdx] ?? '')?.[1] ?? ''
    return [heading(idTxt, stripIcons(r[titleIdx]), status, 'Heading3' + sfxOf(status), true, lay), ...fields.map(({ c, v }, k) => field(c, valueRuns(c, v), status, k < fields.length - 1 && fields.length < 14)), ...(t.traces?.[r[0]] ? [gap(), traceTable(t.traces[r[0]])] : [])]
  })
}

const HEADING_COL: Record<string, string> = { 'Unsafe control actions': 'Unsafe control action', 'Loss scenarios': 'Scenario' }
const anchor = (key: string) => `section_${key}`
const num2 = (n: number) => String(n).padStart(2, '0')

const H1 = (key: string, num: number, text: string) => new Paragraph({
  heading: HeadingLevel.HEADING_1, children: [new Bookmark({ id: anchor(key), children: [ch(num2(num) + '  ', 'SectionNumber'), ch(text)] })],
})
const H2 = (text: string, icon?: string, key = '') => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [ch('▌ ', 'Accent'), ...(icon ? [...iconRun(icon), ch(' ')] : []), key ? new Bookmark({ id: anchor(key), children: [ch(text)] }) : ch(text)] })
const subKey = (key: string, name: string) => `${key}_${name.replace(/[^A-Za-z0-9]+/g, '_')}`
const hasSubs = (key: string, ts: Tbl[]) => ts.length > 1 || key === 'step1'


/** Word report following the STPA steps; only selected sections, filtered by status/tag. */
export async function buildDocx(p: Project, o: ExportOptions): Promise<Blob> {
  const tables = buildTables(p, o, true)
  made.clear()
  alias = Object.assign({}, ...tables.map((t) => t.alias ?? {}))
  iconPng = new Map()
  if (typeof document !== 'undefined') {
    const png = (n: string) => svgToPng({ svg: iconSvg(n, 14), width: 14, height: 14 }, 4).catch(() => new Uint8Array())
    // an environment that cannot rasterise (tests) never answers: give up quickly, icons are decoration
    const all = await Promise.race([Promise.all(ICON_NAMES.map(png)), new Promise<null>((r) => setTimeout(() => r(null), 1500))])
    if (all) ICON_NAMES.forEach((n, i) => all[i].length && iconPng.set(n, all[i]))
  }
  known = new Set([...tables.filter((t) => t.columns[0] === 'ID' && !t.sheetOnly).flatMap((t) => t.rows.map((r) => r[0]).filter(Boolean)), ...Object.keys(alias)])
  const titles = new Map<string, string[]>()
  for (const t of tables) if (t.columns[0] === 'ID' && !t.sheetOnly) for (const r of t.rows) if (r[0] && r[1]) titles.set(stripIcons(r[1]), [...(titles.get(stripIcons(r[1])) ?? []), r[0]])
  byTitle = new Map([...titles].filter(([, ids]) => ids.length === 1).map(([k, ids]) => [k, ids[0]]))
  const date = new Date().toISOString().slice(0, 10)
  const kids: (Paragraph | Table)[] = []

  const imgs = new Map<string, Awaited<ReturnType<typeof structureSvg>>>()
  const present = [] as (readonly [string, string])[]
  const chaps = new Map<string, Tbl[]>()
  for (const { key, title, img: want, tables: ts } of chapters(tables, o)) {
    const img = want === 'structure' ? await structureSvg(p).catch(() => null) : want === 'domain' ? await domainSvg(p).catch(() => null) : null
    if (img) imgs.set(key, img)
    chaps.set(key, ts)
    if (ts.length || img) present.push([key, title])
  }

  // cover
  kids.push(new Paragraph({ style: 'CoverEyebrow', children: [ch('STPA / STPA-Sec analysis')] }))
  kids.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [ch(p.meta.name)] }))
  kids.push(new Paragraph({ style: 'Subtitle', children: [ch([p.meta.author, date].filter(Boolean).join('  ·  '))] }))
  if (o.sections.includes('summary')) {
    if (p.meta.description) {
      kids.push(new Paragraph({ style: 'CoverHeading', children: [ch('System description')] }))
      for (const para of p.meta.description.split('\n')) kids.push(new Paragraph({ style: 'BodyText', children: [ch(para)] }))
    }
    kids.push(gap())
  }
  if (present.length) {
    kids.push(new Paragraph({ style: 'CoverHeading', children: [ch('Contents')] }))
    present.forEach(([key, title], i) => {
      kids.push(new Paragraph({ style: 'TOC1', children: [new InternalHyperlink({ anchor: anchor(key), children: [ch(num2(i + 1) + '  ', 'SectionNumber'), ch(title, 'Hyperlink')] })] }))
      const ts = chaps.get(key) ?? []
      if (hasSubs(key, ts)) for (const t of ts) kids.push(new Paragraph({ style: 'TOC2', children: [new InternalHyperlink({ anchor: anchor(subKey(key, t.name)), children: [ch(t.name, 'Hyperlink')] })] }))
    })
  }

  let n = 0
  for (const [key, title] of present) {
    const ts = chaps.get(key) ?? []
    const img = imgs.get(key)
    kids.push(H1(key, ++n, title))
    if (img) {
      const png = await svgToPng(img, 2)
      const k = Math.min(1, 640 / img.width, 880 / img.height)
      kids.push(new Paragraph({ style: 'Figure', children: [new ImageRun({ type: 'png', data: png, transformation: { width: Math.round(img.width * k), height: Math.round(img.height * k) }, altText: key === 'domain' ? { title: 'Domain model', description: 'Class diagram of entities, attributes, operations and relationships', name: 'domain-model' } : { title: 'Control structure', description: 'Hierarchical control structure diagram', name: 'control-structure' } })] }))
    }
    for (const t of ts) {
      if (hasSubs(key, ts)) kids.push(H2(t.name, t.section === 'domain' ? TABLE_ICON[t.name] : undefined, subKey(key, t.name)))
      if (t.matrix) { kids.push(matrixTable(t), gap()); continue }
      if (t.grid) { kids.push(gridTable(t), gap()); continue }
      for (const c of cards(t)) kids.push(...c, gap())
    }
  }

  const doc = new Document({
    creator: p.meta.author || 'HazardFox',
    title: p.meta.name,
    description: `STPA / STPA-Sec analysis of ${p.meta.name}`,
    subject: 'STPA / STPA-Sec analysis',
    keywords: 'STPA, STPA-Sec, hazard analysis, safety, security',
    styles: STYLES as never,
    sections: [{
      properties: { titlePage: true, page: { size: { orientation: PageOrientation.PORTRAIT, width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1000, left: 1134, right: 1134, header: 500, footer: 450 } } },
      headers: {
        first: new Header({ children: [new Paragraph({ style: 'Spacer', children: [] })] }),
        default: new Header({ children: [new Paragraph({ style: 'Header', children: [ch(p.meta.name, 'HeaderName'), ch('\tSTPA / STPA-Sec analysis')] })] }),
      },
      footers: {
        first: new Footer({ children: [new Paragraph({ style: 'Spacer', children: [] })] }),
        default: new Footer({ children: [new Paragraph({ style: 'Footer', children: [ch(`Generated by HazardFox · ${date}`), new TextRun({ children: ['\tPage ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES] })] })] }),
      },
      children: kids,
    }],
  })
  return Packer.toBlob(doc)
}
