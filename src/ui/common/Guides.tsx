/** Vertical guide lines for nested rows: one line per ancestor level, so the children of an item read as a group.
 *  Inline: a spacer of `depth` steps in a flex row (replaces the indent). Absolute: drawn over a padded row/cell (`left` = where the indent starts). */
export function Guides({ depth, step, left }: { depth: number; step: number; left?: number }) {
  if (depth <= 0) return null
  const style = { width: depth * step, '--step': step + 'px', ...(left == null ? {} : { left }) } as React.CSSProperties
  return <span className={'guides' + (left == null ? ' inline' : ' abs')} style={style} aria-hidden />
}
