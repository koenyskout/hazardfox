import {
  AlignmentType, Bookmark, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, InternalHyperlink, Packer, PageNumber, PageOrientation, Paragraph,
  ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
} from 'docx'
import { itemsOfKind } from '../model/tree'
import type { Kind, Project } from '../model/types'
import { structureSvg, svgToPng } from './structureImage'
import { buildTables, SECTIONS, type ExportOptions, type Table as Tbl } from './tables'

// Palette of the app (styles.css): navy --accent-2, orange --accent, status colours.
// All text formatting lives in the named styles below (STYLES); the builders only reference style ids.
const NAVY = '1F3A5F', ORANGE = 'E8590C', MUTED = '6B7686', LINE = 'E1E5EA', TEXT = '1C2430', CHIP = 'EEF2F7', SOFT = 'FFF1E6'
const STATUS: Record<string, string> = { draft: '6B7686', review: 'B7791F', approved: '2A9D5C' }
const FONT = 'Calibri'
const TOTAL = 9638 // usable width in twips on portrait A4 with 2 cm margins
const LABEL_W = 1800, STEP_W = 700

const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
const hair = { style: BorderStyle.SINGLE, size: 4, color: LINE }
const rule = (color: string, size: number) => ({ bottom: { style: BorderStyle.SINGLE, size, color, space: 4 } })

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
type P = { id: string; name: string; basedOn?: string; next?: string; run?: Record<string, unknown>; paragraph?: Record<string, unknown> }
const para = (id: string, name: string, run: P['run'], paragraph: P['paragraph'], extra: Partial<P> = {}): P => ({ id, name, basedOn: 'Normal', quickFormat: true, run, paragraph, ...extra } as P)
const chr = (id: string, name: string, run: Record<string, unknown>) => ({ id, name, basedOn: 'DefaultParagraphFont', quickFormat: true, run })

const heading3Run = { size: 21, bold: true, color: NAVY }
const heading3Par = { keepNext: true, spacing: { after: 80, line: 264 }, tabStops: [{ type: 'right', position: TOTAL - 360 }] }

/** Named styles of the report: the single place that says how things look. */
const STYLES = {
  default: { document: { run: { font: FONT, size: 18, color: TEXT } } },
  paragraphStyles: [
    // structure (navigation pane / outline)
    para('Title', 'Title', { size: 72, bold: true, color: NAVY }, { spacing: { after: 160 } }, { next: 'Subtitle' }),
    para('Subtitle', 'Subtitle', { size: 22, color: MUTED }, { spacing: { after: 360 }, border: rule(ORANGE, 24) }, { next: 'BodyText' }),
    para('Heading1', 'heading 1', { size: 34, bold: true, color: NAVY }, { pageBreakBefore: true, keepNext: true, spacing: { before: 0, after: 200 }, border: rule(ORANGE, 12), outlineLevel: 0 }, { next: 'BodyText' }),
    para('Heading2', 'heading 2', { size: 24, bold: true, color: NAVY }, { keepNext: true, spacing: { before: 300, after: 120 }, outlineLevel: 1 }, { next: 'BodyText' }),
    para('Heading3', 'heading 3', heading3Run, { ...heading3Par, outlineLevel: 2 }, { next: 'Field' }),
    // cover
    para('CoverEyebrow', 'Cover Eyebrow', { size: 24, bold: true, color: ORANGE, allCaps: true, characterSpacing: 40 }, { spacing: { before: 600, after: 120 } }),
    para('CoverHeading', 'Cover Heading', { size: 26, bold: true, color: NAVY }, { keepNext: true, spacing: { before: 360, after: 100 } }, { next: 'BodyText' }),
    para('BodyText', 'Body Text', { size: 21 }, { spacing: { after: 100, line: 276 } }),
    para('TOC1', 'toc 1', { size: 21 }, { spacing: { after: 50 } }),
    para('StatNumber', 'Stat Number', { size: 48, bold: true, color: NAVY }, {}),
    para('StatLabel', 'Stat Label', { size: 18, color: MUTED }, {}),
    para('Figure', 'Figure', {}, { alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
    para('Spacer', 'Spacer', { size: 8 }, { spacing: { after: 0, line: 160 } }),
    // records (cards)
    para('Field', 'Record Field', { size: 19 }, { spacing: { after: 50, line: 264 }, indent: { left: LABEL_W, hanging: LABEL_W }, tabStops: [{ type: 'left', position: LABEL_W }] }),
    para('CardTitle', 'Card Title', heading3Run, heading3Par, { next: 'Field' }),
    para('TraceStep', 'Trace Step', { size: 19 }, { spacing: { before: 60, after: 20, line: 252 }, indent: { left: STEP_W, hanging: STEP_W }, tabStops: [{ type: 'left', position: STEP_W }] }),
    para('TraceDetail', 'Trace Detail', { size: 16, color: MUTED }, { spacing: { after: 20 }, indent: { left: STEP_W } }),
    // page furniture
    para('Header', 'header', { size: 16, color: MUTED }, { border: rule(LINE, 4), tabStops: [{ type: 'right', position: TOTAL }] }),
    para('Footer', 'footer', { size: 15, color: MUTED }, { tabStops: [{ type: 'right', position: TOTAL }] }),
  ],
  characterStyles: [
    chr('Hyperlink', 'Hyperlink', { color: TEXT, underline: { type: 'none' } }),
    chr('SectionNumber', 'Section Number', { bold: true, color: ORANGE }),
    chr('RecordId', 'Record ID', { bold: true, color: ORANGE }),
    chr('FieldLabel', 'Field Label', { size: 15, bold: true, color: MUTED, allCaps: true, characterSpacing: 10 }),
    chr('Accent', 'Accent', { color: ORANGE }),
    chr('Strong', 'Strong', { bold: true }),
    chr('HeaderName', 'Header Name', { bold: true, color: NAVY }),
    chr('Tag', 'Tag', { size: 16, color: NAVY, shading: { type: ShadingType.CLEAR, fill: CHIP, color: 'auto' } }),
    chr('Flag', 'Flag', { bold: true, color: 'C92A2A' }),
    chr('RiskHigh', 'Risk High', { bold: true, color: 'C92A2A' }),
    chr('RiskMedium', 'Risk Medium', { bold: true, color: 'B7791F' }),
    chr('RiskLow', 'Risk Low', { bold: true, color: '2A9D5C' }),
    chr('Warning', 'Warning', { color: 'B7791F' }),
    chr('StepTime', 'Step Time', { bold: true, color: ORANGE }),
    ...Object.entries(STATUS).map(([k, color]) => chr('Status' + cap(k), 'Status ' + cap(k), { size: 16, bold: true, color })),
  ],
}

const ch = (text: string, style?: string, o: { break?: number } = {}) => new TextRun({ text, style, break: o.break })
const dot = (st: string) => ch('● ' + st, 'Status' + cap(st))

/** Value of one field as runs: flags and ratings coloured, tags as chips, lines joined by breaks. */
function valueRuns(col: string, text: string): TextRun[] {
  return text.split('\n').flatMap((line, k) => {
    const br = k ? 1 : 0
    if (col === 'Tags') return line.split(', ').flatMap((t, i) => [...(i ? [ch('  ')] : []), ch(` ${t} `, 'Tag', i ? {} : { break: br })])
    if (col === 'Security' || col === 'Adversarial') return [ch(line === 'yes' ? '● yes' : line, 'Flag', { break: br })]
    if (col === 'Risk') return [ch(line, Number(line) >= 15 ? 'RiskHigh' : Number(line) >= 8 ? 'RiskMedium' : 'RiskLow', { break: br })]
    return [ch(line, undefined, { break: br })]
  })
}

const field = (label: string, value: TextRun[]) => new Paragraph({ style: 'Field', children: [ch(label, 'FieldLabel'), ch('\t'), ...value] })

const cardCell = (color: string, children: Paragraph[]) => new Table({
  width: { size: TOTAL, type: WidthType.DXA }, columnWidths: [TOTAL], layout: TableLayoutType.FIXED,
  borders: { top: none, right: none, insideHorizontal: none, insideVertical: none, left: none, bottom: none },
  rows: [new TableRow({
    cantSplit: children.length < 14,
    children: [new TableCell({
      width: { size: TOTAL, type: WidthType.DXA },
      shading: { type: ShadingType.CLEAR, fill: 'F9FAFB', color: 'auto' },
      borders: { top: none, right: none, bottom: hair, left: { style: BorderStyle.SINGLE, size: 24, color } },
      margins: { top: 110, bottom: 90, left: 200, right: 160 },
      children,
    })],
  })],
})

const gap = () => new Paragraph({ style: 'Spacer', children: [] })

/** Heading of a record: a Heading 3 (navigation pane) with id, title and status at the right. */
const heading = (id: string, title: string, status: string, style = 'Heading3') => new Paragraph({
  style,
  children: [...(id ? [ch(id + '  ', 'RecordId')] : []), ch(title), ...(status ? [ch(title.length > 62 ? '   ' : '\t'), dot(status)] : [])],
})

/** Scenario traces: the row group of one scenario as a small timeline. */
function traceCards(t: Tbl): Table[] {
  const groups: string[][][] = []
  for (const r of t.rows) { if (r[0] || !groups.length) groups.push([]); groups[groups.length - 1].push(r) }
  return groups.map((g) => cardCell(MUTED, [
    heading(g[0][0], 'Trace', '', 'CardTitle'),
    ...g.flatMap((r) => {
      const lines = (x: string, style?: string) => x.split('\n').filter(Boolean).map((l) => new Paragraph({ style: 'TraceDetail', children: [ch(l, style)] }))
      return [
        new Paragraph({ style: 'TraceStep', children: [ch(r[1], 'StepTime'), ch('\t'), ch(r[4] || '–')] }),
        ...lines(r[2], 'Warning'), ...lines(r[3]),
      ]
    }),
  ]))
}

/** Report records instead of table rows: one card per item with its non-empty fields. */
function cards(t: Tbl): Table[] {
  if (t.name === 'Scenario traces') return traceCards(t)
  const hasId = t.columns[0] === 'ID'
  const hc = t.columns.indexOf(HEADING_COL[t.name] ?? '')
  const st = t.columns.indexOf('Status')
  return t.rows.map((r) => {
    const status = STATUS[r[st]] ? r[st] : ''
    const titleIdx = hc >= 0 ? hc : hasId ? 1 : 0
    const idTxt = hasId ? r[0] : ''
    const fields = t.columns.map((c, i) => ({ c, i, v: r[i] ?? '' })).filter(({ i, v }) => v !== '' && i !== titleIdx && !(hasId && i === 0) && i !== st)
    return cardCell(status ? STATUS[status] : 'C9D1DB', [
      heading(idTxt, r[titleIdx], status),
      ...fields.map(({ c, v }) => field(c, valueRuns(c, v))),
    ])
  })
}

const HEADING_COL: Record<string, string> = { 'Unsafe control actions': 'Unsafe control action', 'Loss scenarios': 'Scenario' }
const anchor = (key: string) => `section_${key}`
const num2 = (n: number) => String(n).padStart(2, '0')

const H1 = (key: string, num: number, text: string) => new Paragraph({
  heading: HeadingLevel.HEADING_1, children: [new Bookmark({ id: anchor(key), children: [ch(num2(num) + '  ', 'SectionNumber'), ch(text)] })],
})
const H2 = (text: string) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [ch('▌ ', 'Accent'), ch(text)] })

const KIND_STATS: [Kind, string][] = [['loss', 'Losses'], ['hazard', 'Hazards'], ['constraint', 'Constraints'], ['uca', 'Unsafe control actions'], ['scenario', 'Loss scenarios'], ['requirement', 'Requirements']]

/** Row of stat tiles on the cover page (counts of the main item kinds). */
function stats(p: Project): Table {
  const w = Math.floor(TOTAL / KIND_STATS.length)
  const cell = (n: number, label: string, i: number) => new TableCell({
    width: { size: w, type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, fill: i % 2 ? CHIP : SOFT, color: 'auto' },
    borders: { top: none, bottom: none, right: { style: BorderStyle.SINGLE, size: 24, color: 'FFFFFF' }, left: none },
    margins: { top: 140, bottom: 140, left: 180, right: 120 },
    children: [
      new Paragraph({ style: 'StatNumber', children: [ch(String(n), i % 2 ? undefined : 'Accent')] }),
      new Paragraph({ style: 'StatLabel', children: [ch(label)] }),
    ],
  })
  return new Table({
    width: { size: w * KIND_STATS.length, type: WidthType.DXA }, columnWidths: KIND_STATS.map(() => w), layout: TableLayoutType.FIXED,
    borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
    rows: [new TableRow({ children: KIND_STATS.map(([k, l], i) => cell(itemsOfKind(p, k).length, l, i)) })],
  })
}

/** Word report following the STPA steps; only selected sections, filtered by status/tag. */
export async function buildDocx(p: Project, o: ExportOptions): Promise<Blob> {
  const tables = buildTables(p, o)
  const date = new Date().toISOString().slice(0, 10)
  const kids: (Paragraph | Table)[] = []

  const sections = SECTIONS.filter(([k]) => k !== 'summary' && o.sections.includes(k))
  const imgs = new Map<string, Awaited<ReturnType<typeof structureSvg>>>()
  const present = [] as (readonly [string, string])[]
  for (const [key, title] of sections) {
    const img = key === 'structure' ? await structureSvg(p).catch(() => null) : null
    if (img) imgs.set(key, img)
    if (tables.some((t) => t.section === key) || img) present.push([key, title])
  }

  // cover
  kids.push(new Paragraph({ style: 'CoverEyebrow', children: [ch('STPA / STPA-Sec analysis')] }))
  kids.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [ch(p.meta.name)] }))
  kids.push(new Paragraph({ style: 'Subtitle', children: [ch([p.meta.author, date].filter(Boolean).join('  ·  '))] }))
  if (o.sections.includes('summary')) {
    kids.push(stats(p), gap())
    if (p.meta.description) {
      kids.push(new Paragraph({ style: 'CoverHeading', children: [ch('System description')] }))
      for (const para of p.meta.description.split('\n')) kids.push(new Paragraph({ style: 'BodyText', children: [ch(para)] }))
    }
  }
  if (present.length) {
    kids.push(new Paragraph({ style: 'CoverHeading', children: [ch('Contents')] }))
    present.forEach(([key, title], i) => kids.push(new Paragraph({ style: 'TOC1', children: [new InternalHyperlink({ anchor: anchor(key), children: [ch(num2(i + 1) + '  ', 'SectionNumber'), ch(title)] })] })))
  }

  let n = 0
  for (const [key, title] of present) {
    const ts = tables.filter((t) => t.section === key)
    const img = imgs.get(key)
    kids.push(H1(key, ++n, title))
    if (img) {
      const png = await svgToPng(img, 2)
      const k = Math.min(1, 640 / img.width, 880 / img.height)
      kids.push(new Paragraph({ style: 'Figure', children: [new ImageRun({ type: 'png', data: png, transformation: { width: Math.round(img.width * k), height: Math.round(img.height * k) }, altText: { title: 'Control structure', description: 'Hierarchical control structure diagram', name: 'control-structure' } })] }))
    }
    for (const t of ts) {
      if (ts.length > 1 || key === 'step1') kids.push(H2(t.name))
      for (const c of cards(t)) kids.push(c, gap())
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
