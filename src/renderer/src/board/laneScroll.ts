import { useDndMonitor } from '@dnd-kit/core'
import { useEffect, useRef } from 'react'

/** How near a lane's top or bottom edge (px) the pointer starts its list scrolling. */
const EDGE = 48
/** The fastest a list scrolls (px per frame). */
const MAX_SPEED = 16

/**
 * How far to scroll a list this frame for a pointer at `y`, in a list spanning `top` to `bottom`: negative (up) near
 * the top, positive (down) near the bottom, 0 elsewhere. It rises the nearer the edge; beyond the edge it is the fastest.
 */
export function edgeSpeed(y: number, top: number, bottom: number, edge = EDGE, max = MAX_SPEED): number {
  if (y < top + edge) return -Math.min(max, Math.max(1, (max * (top + edge - y)) / edge))
  if (y > bottom - edge) return Math.min(max, Math.max(1, (max * (y - (bottom - edge))) / edge))
  return 0
}

/**
 * While a card is dragged by pointer, scrolls the lane's list under the pointer when the pointer nears its top or
 * bottom edge (the title row counts as the top). dnd-kit scrolls only containers around the droppable, and the lane's
 * list is inside it. `onScrolled` runs after each scroll, so the drop line can follow the cards. A keyboard drag
 * doesn't scroll: it reads the cards' places between key presses.
 */
export function LaneAutoScroll({ onScrolled }: { onScrolled: () => void }): null {
  const stop = useRef<(() => void) | null>(null)
  const scrolled = useRef(onScrolled)
  scrolled.current = onScrolled

  // Stops with the board.
  useEffect(() => () => stop.current?.(), [])

  useDndMonitor({
    onDragStart: ({ activatorEvent }) => {
      stop.current?.()
      if (!(activatorEvent instanceof MouseEvent) && !(typeof PointerEvent !== 'undefined' && activatorEvent instanceof PointerEvent)) return
      let x = activatorEvent.clientX
      let y = activatorEvent.clientY
      const onMove = (e: PointerEvent | MouseEvent): void => {
        x = e.clientX
        y = e.clientY
      }
      window.addEventListener('pointermove', onMove)
      let frame = 0
      const tick = (): void => {
        for (const scroller of document.querySelectorAll<HTMLElement>('[data-lane-scroll]')) {
          const lane = scroller.closest('section')?.getBoundingClientRect()
          if (!lane || x < lane.left || x > lane.right || y < lane.top || y > lane.bottom) continue
          const box = scroller.getBoundingClientRect()
          const speed = edgeSpeed(Math.min(Math.max(y, lane.top), lane.bottom), box.top, box.bottom)
          if (speed !== 0) {
            const before = scroller.scrollTop
            scroller.scrollTop += speed
            if (scroller.scrollTop !== before) scrolled.current()
          }
          break
        }
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
      stop.current = () => {
        cancelAnimationFrame(frame)
        window.removeEventListener('pointermove', onMove)
        stop.current = null
      }
    },
    onDragEnd: () => stop.current?.(),
    onDragCancel: () => stop.current?.()
  })
  return null
}
