import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { layoutDomain, nudgeDomain } from '../model/diagram/domainLayout'
import { computeLabels } from '../model/project/labels'
import { displayLabels } from '../model/domain/names'
import { applyOverrides } from '../model/diagram/overrides'
import { layoutStructure } from '../model/diagram/structureLayout'
import type { Project } from '../model/project/item'
import { DomainSvg } from '../render/DomainSvg'
import { StructureSvg } from '../render/StructureSvg'



export interface StructureImage { svg: string; width: number; height: number }

export async function structureSvg(p: Project): Promise<StructureImage | null> {
  if (!Object.values(p.items).some((i) => i.kind === 'node')) return null
  const d = applyOverrides(p, await layoutStructure(p))
  const svg = renderToStaticMarkup(createElement(StructureSvg, { p, d }))
  return { svg, width: d.width, height: d.height }
}

/** Turns an SVG into PNG bytes (Word and Excel embed images as PNG). The browser one is `canvasRasterizer`; tests and Node provide their own. */
export interface Rasterizer { png(img: StructureImage, scale: number): Promise<Uint8Array> }
let rasterizer: Rasterizer | null = null
export const provideRasterizer = (r: Rasterizer | null) => void (rasterizer = r)
export async function svgToPng(img: StructureImage, scale = 2): Promise<Uint8Array> {
  if (!rasterizer) throw new Error('No rasterizer provided')
  return rasterizer.png(img, scale)
}

/** The domain-model class diagram (entities, attributes, operations, relationships) as SVG. */
export async function domainSvg(p: Project): Promise<StructureImage | null> {
  if (!Object.values(p.items).some((i) => i.kind === 'entity')) return null
  const layout = nudgeDomain(await layoutDomain(p, displayLabels(p, computeLabels(p))), p)
  if (!layout.boxes.length) return null
  return { svg: renderToStaticMarkup(createElement(DomainSvg, { layout })), width: layout.width, height: layout.height }
}


