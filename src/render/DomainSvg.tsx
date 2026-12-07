import type { ReactNode } from 'react'
import { DOM, type DomainEdge, type DomainLayout } from '../model/diagram/domainLayout'
import type { Pt } from '../model/diagram/geometry'
import type { Id } from '../model/base/ids'
import { Icon } from './Icon'



const REL_SEL = 'hsl(300 75% 38%)'
const ADD = '#16a34a', DEL = '#dc2626'
const path = (pts: Pt[]) => pts.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(' ')
const mid = (pts: Pt[]): Pt => {
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
  let acc = 0
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
    if (acc + d >= total / 2) { const t = d ? (total / 2 - acc) / d : 0; return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t } }
    acc += d
  }
  return pts[0]
}
/** A point a few pixels along the edge, away from the end it starts at, pushed sideways so cardinalities don't sit on the line. */
const near = (a: Pt, b: Pt): Pt => {
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d
  return { x: a.x + ux * 17 - uy * 12, y: a.y + uy * 17 + ux * 12 + 4 }
}

function Edge({ e, selected, onDown }: { e: DomainEdge; selected: boolean; onDown?: (ev: React.MouseEvent, id: Id) => void }) {
  const part = e.kind === 'part'
  const first = e.pts[0], last = e.pts[e.pts.length - 1]
  const m = mid(e.pts)
  const c = e.mark === 'add' ? ADD : e.mark === 'del' || e.absent ? DEL : selected ? (part ? '#2563eb' : REL_SEL) : '#374151'
  return (
    <g onMouseDown={onDown && ((ev) => onDown(ev, e.id))} style={onDown ? { cursor: 'pointer' } : undefined}>
      <path d={path(e.pts)} fill="none" stroke="transparent" strokeWidth={12} />
      <path d={path(e.pts)} fill="none" stroke={c} strokeWidth={selected || e.mark ? 2 : 1.3} strokeDasharray={e.mark === 'del' || e.absent ? '6 3' : undefined} markerEnd={e.rel === 'specialisation' ? 'url(#dom-tri)' : e.rel === 'part' ? 'url(#dom-dia)' : undefined} />
      {e.absent && <path d={`M${m.x - 5} ${m.y - 5}l10 10M${m.x + 5} ${m.y - 5}l-10 10`} stroke={DEL} strokeWidth={2.5} strokeLinecap="round" />}
      {!part && e.label && (
        <text x={m.x + (e.side === 'l' ? -6 : e.side === 'r' ? 6 : 0)} y={m.y - (e.absent ? 10 : 4)} textAnchor={e.side === 'l' ? 'end' : e.side === 'r' ? 'start' : 'middle'} fontSize={11} fontStyle="italic" fill={c} stroke="#fff" strokeWidth={3} paintOrder="stroke">{e.label}</text>
      )}
      {!part && e.fromCard && <text {...near(first, e.pts[1])} fontSize={13} fontWeight={600} fill="#1f2937" stroke="#fff" strokeWidth={3} paintOrder="stroke" textAnchor="middle">{e.fromCard}</text>}
      {!part && e.toCard && <text {...near(last, e.pts[e.pts.length - 2])} fontSize={13} fontWeight={600} fill="#1f2937" stroke="#fff" strokeWidth={3} paintOrder="stroke" textAnchor="middle">{e.toCard}</text>}
    </g>
  )
}

export interface DomainHandlers { selected?: Id | null; scale?: number; onBackground?: () => void; onDown?: (ev: React.MouseEvent, id: Id) => void }

/** The class diagram as plain SVG: used by the interactive view and by the exports (rendered to a static string). */
export function DomainSvg({ layout, h = {} }: { layout: DomainLayout; h?: DomainHandlers }): ReactNode {
  const { row, head, pad } = DOM
  const k = h.scale ?? 1
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={layout.width * k} height={layout.height * k} viewBox={`0 0 ${layout.width} ${layout.height}`} fontFamily="Helvetica, Arial, sans-serif" fontSize={12} style={{ width: layout.width * k, height: layout.height * k }} onMouseDown={h.onBackground}>
      <defs>
        <marker id="dom-dia" viewBox="0 0 14 10" refX="13" refY="5" markerWidth="12" markerHeight="9" orient="auto"><path d="M1 5L7 1L13 5L7 9z" fill="#374151" stroke="#374151" /></marker>
        <marker id="dom-tri" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="10" markerHeight="10" orient="auto"><path d="M1 1L11 6L1 11z" fill="#fff" stroke="#374151" /></marker>
      </defs>
      {layout.edges.map((e, i) => <Edge key={e.id + i} e={e} selected={h.selected === e.id} onDown={h.onDown} />)}
      {layout.boxes.map((b) => {
        const on = h.selected === b.id
        const stroke = b.mark === 'add' ? ADD : b.mark === 'del' || b.forbidden ? DEL : on ? (b.assoc ? REL_SEL : '#2563eb') : '#374151'
        const wash = b.mark === 'add' ? '#f0fdf4' : b.mark === 'del' || b.forbidden ? '#fef2f2' : '#fff'
        const attrY = head + 14
        return (
          <g key={b.id} transform={`translate(${b.x} ${b.y})`} onMouseDown={h.onDown && ((ev) => h.onDown!(ev, b.id))} style={h.onDown ? { cursor: 'grab' } : undefined}>
            <rect width={b.w} height={b.h} rx={3} fill={wash} stroke={stroke} strokeWidth={on || b.mark ? 2.5 : 1.5} strokeDasharray={b.assoc || b.forbidden ? '5 3' : undefined} />
            <rect width={b.w} height={head} rx={3} fill={b.mark === 'add' ? '#bbf7d0' : b.mark === 'del' || b.forbidden ? '#fecaca' : b.assoc ? 'hsl(300 85% 92%)' : 'hsl(214 85% 92%)'} stroke={stroke} strokeWidth={on || b.mark ? 2.5 : 1.5} strokeDasharray={b.assoc ? '5 3' : undefined} />
            <g transform={`translate(${Math.max(pad, (b.w - 22 - b.title.length * 7.2) / 2)} 6)`} color="#374151"><Icon name={b.assoc ? 'relationship' : 'entity'} size={16} /></g>
            <text x={Math.max(pad, (b.w - 22 - b.title.length * 7.2) / 2) + 22} y={19} fontSize={13} fontWeight={700} fill="#111827">{b.title}</text>
            {b.mult && <g><path d={`M${b.w - 26} 0.8V${head - 0.8}`} stroke={stroke} strokeOpacity={0.45} strokeWidth={1} /><text x={b.w - 13} y={b.mult === '*' ? 22 : 19} fontSize={b.mult === '*' ? 18 : 13} fontWeight={600} textAnchor="middle" fill="#4b5563">{b.mult}</text></g>}
            {b.attrs.map((a, i) => (
              <g key={a.id}>
                {a.mark === 'chg' && <rect x={4} y={attrY + i * row - 13} width={b.w - 8} height={row - 1} rx={3} fill="#fde68a" />}
                <text x={pad + a.indent * 10} y={attrY + i * row} fill={a.mark === 'del' ? DEL : '#111827'} fontWeight={a.mark === 'chg' ? 700 : undefined} textDecoration={a.mark === 'del' ? 'line-through' : undefined} fontSize={12}>{a.text}<tspan fill="#9ca3af" fontSize={10} dx={4}>{a.detail}</tspan></text>
              </g>
            ))}
            {b.forbidden && <path d={`M0 0L${b.w} ${b.h}M${b.w} 0L0 ${b.h}`} stroke={DEL} strokeWidth={2} opacity={0.55} />}
          </g>
        )
      })}
      {layout.notes?.map((t, i) => <text key={i} x={10} y={layout.height - 6 - (layout.notes!.length - 1 - i) * 18} fontSize={12} fill={DEL}>⊘ {t}</text>)}
    </svg>
  )
}


