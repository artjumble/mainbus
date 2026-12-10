import { Box } from '@mantine/core'
import type { ReactElement } from 'react'
import type { RailColor } from '../../../shared/railBadge'
import classes from './WorkspaceRail.module.css'

/**
 * A workspace's rail tile: its short label on a rounded tile in its colour. The label is drawn from an attribute, not
 * written as text (see the stylesheet), and the tile is hidden from assistive technology: the workspace's name says it.
 */
export function RailTile({ label, color, selected }: { label: string; color: RailColor; selected?: boolean }): ReactElement {
  return (
    <Box
      aria-hidden
      className={classes.initials}
      data-initials={label}
      data-rail-color={color}
      style={{
        flexShrink: 0,
        width: 40,
        height: 40,
        overflow: 'hidden',
        padding: '0 2px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        borderRadius: 'var(--mantine-radius-md)',
        border: `1px solid var(--mainbus-rail-${color}-fg)`,
        background: `var(--mainbus-rail-${color}-bg)`,
        color: `var(--mainbus-rail-${color}-fg)`,
        // Emoji and symbols are wider than letters: smaller, so three of them still fit the tile.
        fontSize: /^[\p{L}\p{N}]+$/u.test(label) ? 14 : 11,
        // The selected tile: a ring a gap away, the gap in the rail's own background.
        boxShadow: selected ? '0 0 0 2px var(--mantine-color-body), 0 0 0 4px var(--mainbus-link)' : undefined,
        lineHeight: 1,
        fontWeight: 700,
        whiteSpace: 'nowrap'
      }}
    />
  )
}
