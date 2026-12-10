/** Vertical guide lines for nested rows: one line per ancestor level, so the children of an item read as a group.
 *  `next` = depth of the following row; levels at or below it end here (the line stops at mid-row for the last child). Omit to run on.
 *  Inline: a spacer of `depth` steps in a flex row (replaces the indent). Absolute: drawn over a padded row/cell (`left` = where the indent starts). */
export function Guides({ depth, step, left, next }: { depth: number; step: number; left?: number; next?: number }) {
  if (depth <= 0) return null
  const levels = Array.from({ length: depth }, (_, j) => j)
  const style: React.CSSProperties = {
    width: depth * step + 10,
    backgroundImage: levels.map(() => 'linear-gradient(var(--guide), var(--guide))').join(','),
    backgroundSize: levels.map((j) => `1px ${next != null && j >= next ? '50%' : '100%'}`).join(','),
    backgroundPosition: levels.map((j) => `${Math.round((j + 1) * step + 9)}px 0`).join(','),
    ...(left == null ? {} : { left }),
  }
  return <span className={'guides' + (left == null ? ' inline' : ' abs')} style={style} aria-hidden />
}
