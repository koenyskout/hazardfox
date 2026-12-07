import type { ExportOptions } from './tables'
import type { Project } from '../model/project/item'

/** One export format. `build` loads its (heavy) implementation on demand; null = nothing to export. */
export interface Exporter {
  id: string
  label: string
  /** File name suffix after the project name. */
  suffix: string
  mime: string
  /** Shown as a main button. */
  primary?: boolean
  build(p: Project, o: ExportOptions): Promise<Blob | string | null>
}

const svg = (id: string, label: string, suffix: string, pick: 'structureSvg' | 'domainSvg'): Exporter => ({
  id, label, suffix: `${suffix}.svg`, mime: 'image/svg+xml',
  build: async (p) => (await (await import('./structureImage'))[pick](p))?.svg ?? null,
})

/** The formats of the Export view, in button order. A new format is one entry. */
export const EXPORTERS: Exporter[] = [
  { id: 'docx', label: 'Word (.docx)', suffix: '.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', primary: true, build: async (p, o) => (await import('./docx')).buildDocx(p, o) },
  { id: 'xlsx', label: 'Excel (.xlsx)', suffix: '.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', primary: true, build: async (p, o) => (await import('./xlsx')).buildXlsx(p, o) },
  { id: 'html', label: 'Web page (.html)', suffix: '.html', mime: 'text/html', primary: true, build: async (p, o) => (await import('./html')).buildHtml(p, o) },
  svg('svg', 'Control structure (.svg)', '-control-structure', 'structureSvg'),
  svg('svg2', 'Domain model (.svg)', '-domain-model', 'domainSvg'),
]
