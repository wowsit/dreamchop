import type WaveSurfer from 'wavesurfer.js'

/** Deep enough to place a cut on a single wave (the fine stage, with a fine grid). */
export const MAX_PX_PER_SEC = 24000
/**
 * The whole waveform may get at most this wide. Much wider and Firefox runs out of memory
 * and closes (a 4 minute song at full depth would be ~6 million pixels).
 */
const MAX_TOTAL_PX = 500_000
/** The deepest zoom that is safe for a sound this long. */
export const maxPps = (duration: number) => Math.min(MAX_PX_PER_SEC, MAX_TOTAL_PX / Math.max(0.001, duration))

/** From here on the view is the fine stage: no snapping to sounds, a smooth waveform, the fine grid. */
export const FINE_PX_PER_SEC = 2500

/**
 * Mouse wheel zooms the waveform in and out around the mouse pointer.
 * Hold the middle mouse button and drag to move along the track.
 * Shift + wheel (or a sideways trackpad swipe) scrolls sideways, Ctrl + wheel up and down.
 */
export function wheelZoom(w: WaveSurfer, el: HTMLElement, onChange?: (factor: number) => void, opts: { leftPan?: boolean } = {}) {
  const fit = () => el.clientWidth / Math.max(0.001, w.getDuration())
  const current = () => w.options.minPxPerSec || fit()

  /** Zoom to `factor` × the whole-song view, keeping the time under `anchorX` in place. */
  function zoomTo(factor: number, anchorX = el.clientWidth / 2) {
    if (!w.getDuration()) return
    const t = (w.getScroll() + anchorX) / current()
    const px = Math.min(maxPps(w.getDuration()), Math.max(fit(), fit() * factor))
    w.zoom(px <= fit() * 1.001 ? 0 : px)
    w.setScroll(Math.max(0, t * px - anchorX))
    onChange?.(px / fit())
  }

  // Wheel steps add up and the waveform redraws once per screen frame, not once per step.
  let want = 0
  let wantX = 0
  let frame = 0
  const onWheel = (e: WheelEvent) => {
    if (!w.getDuration() || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) return void el.closest('.dd-body')?.scrollBy(0, e.deltaY)
    wantX = e.clientX - el.getBoundingClientRect().left
    const cap = maxPps(w.getDuration()) / fit()
    want = Math.max(1, Math.min(cap, (want || current() / fit()) * Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.0025)))
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      zoomTo(want, wantX)
      want = 0
    })
  }

  let panFrom: { x: number; scroll: number; moved: boolean } | null = null
  // With leftPan the left button drags the view too, except on the part's edges (those move the edge).
  const onHandle = (e: MouseEvent) => e.composedPath().some((n) => n instanceof Element && /region-handle/.test(n.getAttribute('part') ?? ''))
  const onDown = (e: MouseEvent) => {
    if (!(e.button === 1 || (opts.leftPan && e.button === 0 && !onHandle(e)))) return
    if (e.button === 1) e.preventDefault() // no browser auto-scroll
    panFrom = { x: e.clientX, scroll: w.getScroll(), moved: false }
  }
  const onMove = (e: MouseEvent) => {
    if (!panFrom) return
    if (Math.abs(e.clientX - panFrom.x) > 3) panFrom.moved = true
    if (panFrom.moved) w.setScroll(Math.max(0, panFrom.scroll - (e.clientX - panFrom.x)))
  }
  const onUp = () => {
    // A drag isn't a click: don't move the cursor when it ends.
    if (panFrom?.moved) {
      const stop = (ev: Event) => ev.stopPropagation()
      el.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => el.removeEventListener('click', stop, { capture: true }), 0)
    }
    panFrom = null
  }

  el.addEventListener('wheel', onWheel, { passive: false })
  el.addEventListener('mousedown', onDown)
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
  return {
    zoomTo,
    /** Zoom so a part fills most of the view (a little room on both sides). */
    fitRange(start: number, end: number) {
      if (!w.getDuration()) return
      const len = Math.max(0.05, end - start)
      const px = Math.min(maxPps(w.getDuration()), Math.max(fit(), (el.clientWidth * 0.7) / len))
      w.zoom(px <= fit() * 1.001 ? 0 : px)
      w.setScroll(Math.max(0, (start - len * 0.21) * px))
      onChange?.(px / fit())
    },
    /** Zoom so a time is near the left edge (used to jump to a selection). */
    zoomAt(factor: number, time: number) {
      zoomTo(factor, 0)
      const px = current()
      w.setScroll(Math.max(0, time * px - el.clientWidth * 0.2))
    },
    destroy() {
      cancelAnimationFrame(frame)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('mousedown', onDown)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    },
  }
}
