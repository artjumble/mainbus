import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react'
import classes from '../ResizeHandle.module.css'
import { DEFAULT_CONTEXT_WIDTH, MIN_CONTEXT_WIDTH } from './contextWidth'

interface Props {
  width: number
  max: number
  /** `done` is false while a drag is under way and true for the final value. */
  onChange: (width: number, done: boolean) => void
  /** Which column the handle sizes: the one on its left (default), or the one on its right, which dragging left widens. */
  side?: 'left' | 'right'
}

const STEP = 16

/** A separator on a column's inner edge (the left column's right edge, or with `side="right"` the right column's left edge): drag it, or use the keyboard. Double-click resets. */
export function ContextResizeHandle({ width, max, onChange, side = 'left' }: Props): ReactElement {
  const [dragging, setDragging] = useState(false)
  const start = useRef<{ x: number; width: number } | null>(null)
  const latest = useRef(width)

  const sign = side === 'right' ? -1 : 1
  const clamp = (w: number): number => Math.min(Math.max(w, MIN_CONTEXT_WIDTH), max)

  function onPointerDown(e: PointerEvent<HTMLDivElement>): void {
    if (e.button !== 0) return
    e.preventDefault() // no text selection while dragging
    e.currentTarget.setPointerCapture?.(e.pointerId)
    start.current = { x: e.clientX, width }
    latest.current = width
    setDragging(true)
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>): void {
    if (!start.current) return
    latest.current = clamp(start.current.width + sign * (e.clientX - start.current.x))
    onChange(latest.current, false)
  }

  function endDrag(): void {
    if (!start.current) return
    start.current = null
    setDragging(false)
    onChange(latest.current, true)
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    const step = e.shiftKey ? STEP * 4 : STEP
    let next: number
    if (e.key === 'ArrowRight') next = width + sign * step
    else if (e.key === 'ArrowLeft') next = width - sign * step
    else if (e.key === 'Home') next = MIN_CONTEXT_WIDTH
    else if (e.key === 'End') next = max
    else if (e.key === 'Enter') next = DEFAULT_CONTEXT_WIDTH
    else return
    e.preventDefault()
    onChange(clamp(next), true)
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'right' ? 'Resize ticket summary' : 'Resize ticket details'}
      aria-valuenow={width}
      aria-valuemin={MIN_CONTEXT_WIDTH}
      aria-valuemax={max}
      tabIndex={0}
      className={classes.handle}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={() => onChange(clamp(DEFAULT_CONTEXT_WIDTH), true)}
      onKeyDown={onKeyDown}
    />
  )
}
