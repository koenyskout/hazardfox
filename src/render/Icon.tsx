import type { ReactNode } from 'react'
import { LAYER_SHORT, type VariableLayer } from '../model/domain/variable'
import { type Status, STATUSES } from '../model/base/ids'



const PATHS: Record<string, ReactNode> = {
  ordered: <path d="M3.5 13V10.5M7 13V7.5M10.5 13V4.5" />,
  unique: <><circle cx="8" cy="8" r="6" /><path d="M6.4 6.6L8.3 5.2V10.8" /></>,
  monotonic: <path d="M2.5 12.5h3.2V9h3V5.5h3V3M10 1.8l1.7 1.2L10.4 4.6" />,
  time: <><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" /></>,
  sequential: <><circle cx="3" cy="8" r="1" /><circle cx="7.5" cy="8" r="1" /><path d="M10 8h4M12 6l2 2-2 2" /></>,
  save: <path d="M3 2.5h8.2L13.5 4.8V13a.5.5 0 01-.5.5H3a.5.5 0 01-.5-.5V3a.5.5 0 01.5-.5zM5 2.5v3.5h5V2.5M5 13.5V9.5h6v4" />,
  param: <path d="M5.5 2.5c-1.6 0-2.2.7-2.2 2.1v6.8c0 1.4.6 2.1 2.2 2.1M10.5 2.5c1.6 0 2.2.7 2.2 2.1v6.8c0 1.4-.6 2.1-2.2 2.1" />,
  derived: <path d="M5.5 2.5h-2v11h2M10.5 2.5h2v11h-2M9 4.5L7 11.5" />,
  instance: <><circle cx="8" cy="8" r="5.5" /><circle cx="8" cy="8" r="1.6" /></>,
  plus: <path d="M8 3v10M3 8h10" />,
  trash: <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4" />,
  /** delete the item only: the box stays, children are lifted out */
  'trash-keep': <><path d="M3 5.5h6M5 5.5V4h2v1.5M3.8 5.5l.4 6h3.6l.4-6" /><path d="M12 12V6.5M9.8 8.4L12 6.2l2.2 2.2" /></>,
  /** delete item and everything below it */
  'trash-all': <><path d="M3 4h10M6 4V2.8h4V4M4 4l.6 9h6.8l.6-9" /><path d="M6.5 7v4M9.5 7v4" /></>,
  up: <path d="M8 13V3M4 7l4-4 4 4" />,
  down: <path d="M8 3v10M4 9l4 4 4-4" />,
  group: <><rect x="2.5" y="2.5" width="11" height="4" rx="1" /><rect x="4.5" y="9.5" width="3" height="4" rx=".7" /><rect x="9" y="9.5" width="3" height="4" rx=".7" /><path d="M8 6.5v1.5M6 8h4M6 8v1.5M10 8v1.5" /></>,
  split: <><rect x="5" y="2" width="6" height="3.5" rx="1" /><path d="M8 5.5V8M4.5 8h7M4.5 8v2M11.5 8v2" /><rect x="2.5" y="10" width="4" height="3.5" rx="1" /><rect x="9.5" y="10" width="4" height="3.5" rx="1" /></>,
  merge: <><rect x="2.5" y="2" width="4" height="3.5" rx="1" /><rect x="9.5" y="2" width="4" height="3.5" rx="1" /><path d="M4.5 5.5V8h7V5.5M8 8v2.5" /><rect x="5" y="10.5" width="6" height="3.5" rx="1" /></>,
  sparkle: <path d="M8 2l1.4 3.6L13 7l-3.6 1.4L8 12 6.6 8.4 3 7l3.6-1.4zM12.5 11l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" />,
  x: <path d="M4 4l8 8M12 4l-8 8" />,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  warn: <path d="M8 2.5l6 10.5H2zM8 7v3M8 11.5v.2" />,
  draft: <><path d="M9 13.5H3.5a1 1 0 01-1-1v-10a1 1 0 011-1h7a1 1 0 011 1V6" /><path d="M5 5h4M5 7.7h3" /><path d="M8.6 13.6l.4-1.8 3.8-3.8a.8.8 0 011.1 0l.3.3a.8.8 0 010 1.1l-3.8 3.8z" /></>,
  review: <><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="1.8" /></>,
  approved: <><circle cx="8" cy="8" r="6" /><path d="M5.2 8.3l2 2 3.6-4" /></>,
  error: <><circle cx="8" cy="8" r="6" /><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" /></>,
  info: <><circle cx="8" cy="8" r="6" /><path d="M8 7.3v3.6M8 5v.2" /></>,
  /** variable layers: world (globe), signal (measured pulse), belief (thought bubble), internal (memory chip) */
  'layer-domain': <><circle cx="8" cy="8" r="5.8" /><path d="M2.2 8h11.6M8 2.2c-2.2 2.6-2.2 9 0 11.6M8 2.2c2.2 2.6 2.2 9 0 11.6" /></>,
  /** computed world variable: globe with an f */
  'layer-computed': <><circle cx="8" cy="8" r="5.8" /><path d="M9.8 4.8c-1.4-.5-2.4.3-2.4 1.6V11.5M5.8 7.4h3.8" /></>,
  'layer-signal': <path d="M1.5 9h2.5l1.8-4.5 2.7 8 2-5.5 1 2h3" />,
  'layer-belief': <><path d="M4.8 10.8a2.6 2.6 0 01-.6-5.1 3.7 3.7 0 017.1-1.1 3 3 0 01.6 6.2z" /><circle cx="4.6" cy="13.3" r="1" /><circle cx="2.2" cy="15" r=".5" /></>,
  'layer-internal': <><rect x="4.5" y="4.5" width="7" height="7" rx="1" /><path d="M6.5 2.5v2M9.5 2.5v2M6.5 11.5v2M9.5 11.5v2M2.5 6.5h2M2.5 9.5h2M11.5 6.5h2M11.5 9.5h2" /></>,
  /** domain entity: class box */
  entity: <><rect x="2.5" y="3" width="11" height="10" rx="1.2" /><path d="M2.5 6.5h11M2.5 9.8h11" /></>,
  /** relationship: two boxes joined by a line */
  relationship: <><rect x="1.5" y="5.5" width="4" height="5" rx="1" /><rect x="10.5" y="5.5" width="4" height="5" rx="1" /><path d="M5.5 8h5" /></>,
  /** named condition: an equation in braces */
  definition: <><path d="M5.5 2.5c-1.6 0-2.2.7-2.2 2.1v1.2c0 1-.5 1.8-1.3 2.2.8.4 1.3 1.2 1.3 2.2v1.2c0 1.4.6 2.1 2.2 2.1M10.5 2.5c1.6 0 2.2.7 2.2 2.1v1.2c0 1 .5 1.8 1.3 2.2-.8.4-1.3 1.2-1.3 2.2v1.2c0 1.4-.6 2.1-2.2 2.1" /><path d="M6.6 6.6h2.8M6.6 9.4h2.8" /></>,
  /** operation: an action that changes state, a bolt */
  operation: <path d="M9.3 1.8L3.6 9h3.9l-.9 5.2L12.4 7H8.5z" />,
  'type-struct': <path d="M2.5 3.5h11v9h-11zM2.5 6.5h11M6.5 6.5v6" />,
  'type-range': <path d="M1.5 6v4M14.5 6v4M1.5 8h13M5.5 7v2M8 7v2M10.5 7v2" />,
  'type-enum': <><path d="M6 4h8M6 8h8M6 12h8" /><circle cx="2.8" cy="4" r=".7" /><circle cx="2.8" cy="8" r=".7" /><circle cx="2.8" cy="12" r=".7" /></>,
  'type-boolean': <><rect x="1.5" y="4.5" width="13" height="7" rx="3.5" /><circle cx="11" cy="8" r="1.7" /></>,
  'type-period': <path d="M2 4v8M14 4v8M2 8h12M2 8l2.5-2M2 8l2.5 2M14 8l-2.5-2M14 8l-2.5 2" />,
  'type-set': <><path d="M5.5 2.5C3.5 2.5 4 7 2 8c2 1 1.5 5.5 3.5 5.5M10.5 2.5c2 0 1.5 4.5 3.5 5.5-2 1-1.5 5.5-3.5 5.5" /><circle cx="6.7" cy="8" r=".7" /><circle cx="9.3" cy="8" r=".7" /></>,
  'type-symbolic': <path d="M8 2l5.5 6L8 14 2.5 8z" />,
  /** quantifiers: exists, for all, does not exist */
  'quant-some': <path d="M4 3h8M4 8h8M4 13h8M12 3v10" />,
  'quant-all': <path d="M3 3l5 10 5-10M5.2 8.5h5.6" />,
  'quant-none': <path d="M4 3h8M4 8h8M4 13h8M12 3v10M2.5 14.5l11-13" />,
  pencil: <path d="M10.5 3l2.5 2.5L5.5 13H3v-2.5L10.5 3zM9 4.5L11.5 7" />,
  gear: <><circle cx="8" cy="8" r="2" /><path d="M8 1.8v1.8M8 12.4v1.8M1.8 8h1.8M12.4 8h1.8M3.6 3.6l1.3 1.3M11.1 11.1l1.3 1.3M3.6 12.4l1.3-1.3M11.1 4.9l1.3-1.3" /></>,
}

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 15 }: { name: IconName; size?: number }) {
  return (
    <svg className={name === 'plus' ? 'icon icon-plus' : 'icon'} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={name === 'plus' ? 2 : 1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {PATHS[name]}
    </svg>
  )
}

export const StatusIcon = ({ status, size = 14, onCycle }: { status: Status; size?: number; onCycle?: (next: Status) => void }) => {
  const name = status[0].toUpperCase() + status.slice(1)
  if (!onCycle) return <span className={'status-ico st-' + status} title={name}><Icon name={status} size={size} /></span>
  const next = STATUSES[(STATUSES.indexOf(status) + 1) % STATUSES.length]
  return <span className={'status-ico st-' + status} style={{ cursor: 'pointer' }} title={`Status: ${name} (click to set ${next})`} onClick={(e) => { e.stopPropagation(); onCycle(next) }}><Icon name={status} size={size} /></span>
}

export const LayerIcon = ({ layer, size = 13, computed }: { layer: VariableLayer; size?: number; computed?: boolean }) => (
  <span className={'layer-ico l-' + layer} title={computed ? 'Computed world variable' : LAYER_SHORT[layer] + ' variable'}><Icon name={computed ? 'layer-computed' : `layer-${layer}`} size={size} /></span>
)

/** A layer badge: icon and short name. */
export const LayerTag = ({ layer, text = LAYER_SHORT[layer] }: { layer: VariableLayer; text?: string }) => (
  <span className={'layer l-' + layer}><LayerIcon layer={layer} />{text}</span>
)


