import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, Packer, PageNumber, PageOrientation, Paragraph,
  ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
} from 'docx'
import { itemsOfKind } from '../model/tree'
import type { Kind, Project } from '../model/types'
import { structureSvg, svgToPng } from './structureImage'
import { buildTables, SECTIONS, type ExportOptions, type Table as Tbl } from './tables'

// Palette of the app (styles.css): navy --accent-2, orange --accent, status colours
const NAVY = '1F3A5F', ORANGE = 'E8590C', MUTED = '6B7686', LINE = 'E1E5EA', TEXT = '1C2430', CHIP = 'EEF2F7', SOFT = 'FFF1E6'
const STATUS: Record<string, string> = { draft: '6B7686', review: 'B7791F', approved: '2A9D5C' }
const FONT = 'Calibri'
const TOTAL = 9638 // usable width in twips on portrait A4 with 2 cm margins

type Align = (typeof AlignmentType)[keyof typeof AlignmentType]
const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
const hair = { style: BorderStyle.SINGLE, size: 4, color: LINE }

const run = (text: string, o: { bold?: boolean; color?: string; size?: number; italics?: boolean; allCaps?: boolean; spacing?: number } = {}) =>
  new TextRun({ text, font: FONT, color: o.color ?? TEXT, size: o.size ?? 18, bold: o.bold, italics: o.italics, allCaps: o.allCaps, characterSpacing: o.spacing })

const LABEL_W = 1800
const HEADING_COL: Record<string, string> = { 'Unsafe control actions': 'Unsafe control action', 'Loss scenarios': 'Scenario' }
const dot = (st: string) => [run('● ', { color: STATUS[st], size: 14 }), run(st, { color: STATUS[st], bold: true, size: 16 })]

/** Value of one field as runs: flags and ratings coloured, tags as chips, lines joined by breaks. */
function valueRuns(col: string, text: string): TextRun[] {
  return text.split('\n').flatMap((line, k) => {
    const br = k ? { break: 1 } : {}
    if (col === 'Tags') return line.split(', ').flatMap((t, i) => [...(i ? [run('  ')] : []), new TextRun({ text: ` ${t} `, font: FONT, size: 16, color: NAVY, shading: { type: ShadingType.CLEAR, fill: CHIP, color: 'auto' }, ...(i ? {} : br) })])
    if (col === 'Security' || col === 'Adversarial') return [new TextRun({ text: line === 'yes' ? '● yes' : line, font: FONT, size: 18, bold: true, color: 'C92A2A', ...br })]
    if (col === 'Risk') return [new TextRun({ text: line, font: FONT, size: 18, bold: true, color: Number(line) >= 15 ? 'C92A2A' : Number(line) >= 8 ? 'B7791F' : '2A9D5C', ...br })]
    return [new TextRun({ text: line, font: FONT, size: 19, color: TEXT, ...br })]
  })
}

const field = (label: string, value: Paragraph['options'] | TextRun[]) => new Paragraph({
  spacing: { after: 50, line: 264 }, indent: { left: LABEL_W, hanging: LABEL_W }, tabStops: [{ type: 'left', position: LABEL_W }],
  children: [run(label, { color: MUTED, size: 15, allCaps: true, spacing: 10, bold: true }), new TextRun({ text: '\t', font: FONT }), ...(value as TextRun[])],
})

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

const gap = () => new Paragraph({ spacing: { after: 0, line: 160 }, children: [] })

/** Heading line of a record: id in orange, title in navy, status at the right. */
const heading = (id: string, title: string, status: string) => new Paragraph({
  keepNext: true, spacing: { after: 80, line: 264 }, tabStops: [{ type: 'right', position: TOTAL - 360 }],
  children: [...(id ? [run(id + '  ', { bold: true, color: ORANGE, size: 21 })] : []), run(title, { bold: true, color: NAVY, size: 21 }), ...(status ? [new TextRun({ text: title.length > 62 ? '   ' : '\t', font: FONT }), ...dot(status)] : [])],
})

/** Scenario traces: the row group of one scenario as a small timeline. */
function traceCards(t: Tbl): Table[] {
  const groups: string[][][] = []
  for (const r of t.rows) { if (r[0] || !groups.length) groups.push([]); groups[groups.length - 1].push(r) }
  return groups.map((g) => cardCell(MUTED, [
    heading(g[0][0], 'Trace', ''),
    ...g.flatMap((r) => {
      const lines = (x: string, color = MUTED) => x.split('\n').filter(Boolean).map((l) => new Paragraph({ spacing: { after: 20 }, indent: { left: 700 }, children: [run(l, { color, size: 16 })] }))
      return [
        new Paragraph({ spacing: { before: 60, after: 20, line: 252 }, indent: { left: 700, hanging: 700 }, tabStops: [{ type: 'left', position: 700 }], children: [run(r[1], { bold: true, color: ORANGE, size: 18 }), new TextRun({ text: '\t', font: FONT }), run(r[4] || '–', { size: 19 })] }),
        ...lines(r[2], 'B7791F'), ...lines(r[3]),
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
  }).flatMap((c) => [c])
}

const rule = (color: string, size: number) => ({ bottom: { style: BorderStyle.SINGLE, size, color, space: 4 } })

const H1 = (num: number, text: string, first = false) => new Paragraph({
  heading: HeadingLevel.HEADING_1, pageBreakBefore: !first, keepNext: true, spacing: { before: 0, after: 200 }, border: rule(ORANGE, 12),
  children: [run(`${String(num).padStart(2, '0')}  `, { bold: true, color: ORANGE, size: 34 }), run(text, { bold: true, color: NAVY, size: 34 })],
})
const H2 = (text: string) => new Paragraph({
  heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 300, after: 120 },
  children: [run('▌ ', { color: ORANGE, size: 24 }), run(text, { bold: true, color: NAVY, size: 24 })],
})

const KIND_STATS: [Kind, string][] = [['loss', 'Losses'], ['hazard', 'Hazards'], ['constraint', 'Constraints'], ['uca', 'Unsafe control actions'], ['scenario', 'Loss scenarios'], ['requirement', 'Requirements']]

/** Row of stat tiles on the cover page (counts of the main item kinds). */
function stats(p: Project): Table {
  const w = Math.floor(TOTAL / KIND_STATS.length)
  const cell = (n: number, label: string, i: number) => new TableCell({
    width: { size: w, type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, fill: i % 2 ? CHIP : SOFT, color: 'auto' },
    borders: { top: none, bottom: none, right: { style: BorderStyle.SINGLE, size: 24, color: 'FFFFFF' }, left: none },
    margins: { top: 140, bottom: 140, left: 180, right: 120 },
    children: [
      new Paragraph({ children: [run(String(n), { bold: true, size: 48, color: i % 2 ? NAVY : ORANGE })] }),
      new Paragraph({ children: [run(label, { size: 18, color: MUTED })] }),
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
  kids.push(new Paragraph({ spacing: { before: 600, after: 120 }, children: [run('STPA / STPA-Sec analysis', { bold: true, color: ORANGE, size: 24, allCaps: true, spacing: 40 })] }))
  kids.push(new Paragraph({ heading: HeadingLevel.TITLE, spacing: { after: 160 }, children: [run(p.meta.name, { bold: true, color: NAVY, size: 72 })] }))
  kids.push(new Paragraph({ spacing: { after: 360 }, border: rule(ORANGE, 24), children: [run([p.meta.author, date].filter(Boolean).join('  ·  '), { color: MUTED, size: 22 })] }))
  if (o.sections.includes('summary')) {
    kids.push(stats(p), new Paragraph({ spacing: { after: 240 }, children: [] }))
    if (p.meta.description) {
      kids.push(new Paragraph({ spacing: { before: 120, after: 80 }, children: [run('System description', { bold: true, color: NAVY, size: 26 })] }))
      for (const para of p.meta.description.split('\n')) kids.push(new Paragraph({ spacing: { after: 100, line: 276 }, children: [run(para, { size: 21 })] }))
    }
  }
  if (present.length) {
    kids.push(new Paragraph({ spacing: { before: 360, after: 100 }, children: [run('Contents', { bold: true, color: NAVY, size: 26 })] }))
    present.forEach(([, title], i) => kids.push(new Paragraph({ spacing: { after: 50 }, children: [run(`${String(i + 1).padStart(2, '0')}  `, { bold: true, color: ORANGE, size: 21 }), run(title, { size: 21 })] })))
  }

  let n = 0
  for (const [key, title] of present) {
    const ts = tables.filter((t) => t.section === key)
    const img = imgs.get(key)
    kids.push(H1(++n, title, false))
    if (img) {
      const png = await svgToPng(img, 2)
      const k = Math.min(1, 640 / img.width, 880 / img.height)
      kids.push(new Paragraph({ alignment: AlignmentType.CENTER as Align, spacing: { after: 200 }, children: [new ImageRun({ type: 'png', data: png, transformation: { width: Math.round(img.width * k), height: Math.round(img.height * k) }, altText: { title: 'Control structure', description: 'Hierarchical control structure diagram', name: 'control-structure' } })] }))
    }
    for (const t of ts) {
      if (ts.length > 1 || key === 'step1') kids.push(H2(t.name))
      for (const c of cards(t)) kids.push(c, gap())
    }
  }

  const doc = new Document({
    creator: p.meta.author || 'HazardFox',
    title: p.meta.name,
    styles: {
      default: { document: { run: { font: FONT, size: 18, color: TEXT } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 34, bold: true, color: NAVY, font: FONT } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 24, bold: true, color: NAVY, font: FONT } },
      ],
    },
    sections: [{
      properties: { titlePage: true, page: { size: { orientation: PageOrientation.PORTRAIT, width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1000, left: 1134, right: 1134, header: 500, footer: 450 } } },
      headers: {
        first: new Header({ children: [new Paragraph({ children: [] })] }),
        default: new Header({ children: [new Paragraph({ border: rule(LINE, 4), tabStops: [{ type: 'right', position: TOTAL }], children: [run(p.meta.name, { bold: true, color: NAVY, size: 16 }), run('\tSTPA / STPA-Sec analysis', { color: MUTED, size: 16 })] })] }),
      },
      footers: {
        first: new Footer({ children: [new Paragraph({ children: [] })] }),
        default: new Footer({ children: [new Paragraph({ tabStops: [{ type: 'right', position: TOTAL }], children: [run(`Generated by HazardFox · ${date}`, { color: MUTED, size: 15 }), new TextRun({ children: ['\tPage ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], size: 16, color: MUTED, font: FONT })] })] }),
      },
      children: kids,
    }],
  })
  return Packer.toBlob(doc)
}
