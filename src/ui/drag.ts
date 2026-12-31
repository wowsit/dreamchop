import { useStore } from '../store'

/** Follow the mouse or finger until it lets go. The whole drag is one undo step (use one key for it). */
export function drag(move: (e: PointerEvent) => void, up?: (e: PointerEvent) => void) {
  const done = (e: PointerEvent) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', done)
    window.removeEventListener('pointercancel', done)
    up?.(e)
    useStore.getState().endGesture()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', done)
  window.addEventListener('pointercancel', done)
}
