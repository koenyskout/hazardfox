import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Icon, type IconName } from '../render/Icon'

// Variable-layer icons in report text: the tables carry a marker, Word shows a picture, HTML an inline SVG, other outputs nothing.
export const iconMark = (name: string) => `\uE000${name}\uE001`
export const ICON_RE = /\uE000([a-z-]+)\uE001/g
export const stripIcons = (s: string) => s.replace(ICON_RE, '')
const ICON_COLOR: Record<string, string> = { 'layer-domain': '#2a9d5c', 'layer-computed': '#2a9d5c', 'layer-signal': '#b7791f', 'layer-belief': '#3d6fb6', 'layer-internal': '#7d5ba6', entity: '#3d6fb6', relationship: '#3d6fb6', definition: '#7d5ba6', operation: '#c2410c' }
export const ICON_NAMES = Object.keys(ICON_COLOR)

/** A standalone SVG of an icon in its colour (size in px). */
export function iconSvg(name: string, size = 14): string {
  const svg = renderToStaticMarkup(createElement(Icon, { name: name as IconName, size }))
  return svg.replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" `).replace(/currentColor/g, ICON_COLOR[name] ?? '#555')
}

/** Icons of the domain tables in the element catalog . */
export const TABLE_ICON: Record<string, string> = { Entities: 'entity', Relationships: 'relationship', Variables: 'layer-domain', Signals: 'layer-signal', Beliefs: 'layer-belief', Definitions: 'definition', Operations: 'operation' }
