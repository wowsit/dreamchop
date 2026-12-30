import { DREAM_CANVAS } from '../store'

type Zone = { start: number; end: number } | null

/** The loudest sample of the song (both channels), so every canvas slice is scaled alike. */
const peaks = new WeakMap<AudioBuffer, number>()
function peakOf(buf: AudioBuffer) {
  let p = peaks.get(buf)
  if (p === undefined) {
    p = 0
    for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) {
      const d = buf.getChannelData(c)
      for (let i = 0; i < d.length; i += 7) {
        const v = Math.abs(d[i])
        if (v > p) p = v
      }
    }
    p = p || 1
    peaks.set(buf, p)
  }
  return p
}

/**
 * A wavesurfer renderFunction for the Dream Deck waveform: a filled, mirrored shape, ink inside the
 * used part and quiet lavender outside it. `fill` paints behind the used part (a pad color, or paper).
 * Each canvas is one slice of the song, so its place comes from the canvas offset and the full width.
 */
export function zoneWave(buffer: () => AudioBuffer | undefined, zone: () => Zone, fill: () => string) {
  return (channels: Array<Float32Array | number[]>, ctx: CanvasRenderingContext2D) => {
    const cv = ctx.canvas
    // wavesurfer cuts away the part before the cursor (to show its progress color there). Keep the audio visible.
    cv.style.clipPath = 'none'
    const W = cv.width
    const H = cv.height
    const buf = buffer()
    const left = parseFloat(cv.style.left) || 0
    const css = parseFloat(cv.style.width) || W
    const total = parseFloat((cv.parentElement?.parentElement as HTMLElement | null)?.style.getPropertyValue('--waveform-width') ?? '') || css
    const dur = buf?.duration ?? 1
    const z = zone()
    const timeAt = (x: number) => ((left + (x / W) * css) / total) * dur
    const xOf = (t: number) => (((t / dur) * total - left) / css) * W
    const peak = buf ? peakOf(buf) : 1
    const a = channels[0] ?? []
    const b = channels[1]
    const L = a.length
    const mid = H / 2
    const half = mid - 1
    ctx.clearRect(0, 0, W, H)
    if (z) {
      const x0 = Math.max(0, xOf(z.start))
      const x1 = Math.min(W, xOf(z.end))
      if (x1 > x0) {
        ctx.fillStyle = fill()
        ctx.fillRect(x0, 0, x1 - x0, H)
      }
    }
    const quiet = new Path2D()
    const ink = new Path2D()
    for (let x = 0; x < W; x++) {
      const i0 = Math.floor((x * L) / W)
      const i1 = Math.max(i0 + 1, Math.floor(((x + 1) * L) / W))
      const stride = Math.max(1, Math.floor((i1 - i0) / 160))
      let m = 0
      for (let i = i0; i < i1 && i < L; i += stride) {
        const v = Math.abs(a[i])
        if (v > m) m = v
        if (b) {
          const w = Math.abs(b[i])
          if (w > m) m = w
        }
      }
      const h = Math.max(0.5, Math.min(1, m / peak) * half)
      const t = timeAt(x + 0.5)
      ;(z && t >= z.start && t <= z.end ? ink : quiet).rect(x, mid - h, 1, h * 2)
    }
    ctx.fillStyle = DREAM_CANVAS.waveQuiet
    ctx.fill(quiet)
    ctx.fillStyle = DREAM_CANVAS.wave
    ctx.fill(ink)
  }
}
