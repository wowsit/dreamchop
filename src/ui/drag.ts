import { useStore } from '../store'

/** What is being dragged into another window. */
export const PAD_MIME = 'application/x-dreamchop-pad'
export const PATTERN_MIME = 'application/x-dreamchop-pattern'
export const SOUND_MIME = 'application/x-dreamchop-sound'

/** What is being dragged right now: a browser only tells the place it is dropped on, and only at the end. */
export const carried: { mime: string; data: string } = { mime: '', data: '' }

/** Start dragging something into another window. Beside the mouse is only its name, so the place where it lands stays visible. */
export function carry(e: React.DragEvent, mime: string, data: string, name: string, color: string) {
  e.dataTransfer.setData(mime, data)
  e.dataTransfer.effectAllowed = 'copy'
  Object.assign(carried, { mime, data })
  const chip = document.createElement('div')
  chip.className = 'drag-chip'
  chip.textContent = name
  chip.style.background = color
  document.body.append(chip)
  e.dataTransfer.setDragImage(chip, -14, -14)
  setTimeout(() => chip.remove())
}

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
