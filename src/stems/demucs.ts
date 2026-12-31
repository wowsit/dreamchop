import { fftComplex, getFft } from '../audio/onsets'

/**
 * What the Demucs model (htdemucs, 4 stems) needs around it: a song is cut into overlapping
 * pieces of 7.8 s, each piece goes in as a waveform and as a spectrogram, and comes out the
 * same way for every stem. The two outputs are added, and the pieces faded into each other.
 */
export const RATE = 44100
export const PARTS = ['drums', 'bass', 'other', 'vocals'] as const // the model's own order
export type Part = (typeof PARTS)[number]
export type Stereo = [Float32Array, Float32Array]

export const PIECE = 343980
const FFT = 4096
const HOP = 1024
const BINS = 2048
const FRAMES = 336
const PAD = (HOP / 2) * 3
export const WAVE_DIMS = [1, 2, PIECE]
export const SPEC_DIMS = [1, 4, BINS, FRAMES]

/** Where each piece starts. The last one ends with the song, so it hears real music all along. */
export function pieceStarts(length: number): number[] {
  if (length <= PIECE) return [0]
  const step = Math.floor(PIECE * 0.75)
  const starts: number[] = []
  for (let at = 0; at + PIECE < length; at += step) starts.push(at)
  starts.push(length - PIECE)
  return starts
}

/** How much each sample of a piece counts: most in the middle. */
export function pieceWeight(): Float32Array {
  const w = new Float32Array(PIECE)
  for (let i = 0; i < PIECE; i++) w[i] = Math.min(i + 1, PIECE - i) / (PIECE / 2)
  return w
}

/** The spectrogram of a piece: left and right, real and imaginary. */
export function toSpec([l, r]: Stereo): Float32Array {
  const f = getFft(FFT)
  const re = new Float32Array(FFT)
  const im = new Float32Array(FFT)
  const size = BINS * FRAMES
  const out = new Float32Array(4 * size)
  const k0 = 0.5 / Math.sqrt(FFT)
  for (let t = 0; t < FRAMES; t++) {
    for (let i = 0; i < FFT; i++) {
      let at = t * HOP - PAD + i
      if (at < 0) at = -at // mirrored at the edges
      else if (at >= PIECE) at = 2 * PIECE - 2 - at
      re[i] = l[at] * f.win[i]
      im[i] = r[at] * f.win[i]
    }
    // Both channels in one go: left as the real part, right as the imaginary part.
    fftComplex(f, re, im)
    for (let b = 0; b < BINS; b++) {
      const m = (FFT - b) % FFT
      const at = b * FRAMES + t
      out[at] = (re[b] + re[m]) * k0
      out[size + at] = (im[b] - im[m]) * k0
      out[2 * size + at] = (im[b] + im[m]) * k0
      out[3 * size + at] = (re[m] - re[b]) * k0
    }
  }
  return out
}

/** Back to sound: adds the spectrogram of one stem (starting at `from` in the model's output) to `to`. */
export function addSpec(spec: Float32Array, from: number, to: Stereo) {
  const f = getFft(FFT)
  const re = new Float32Array(FFT)
  const im = new Float32Array(FFT)
  const size = BINS * FRAMES
  const scale = Math.sqrt(FFT) / FFT / 1.5 // 1.5: the overlapping windows, squared and summed
  for (let t = 0; t < FRAMES; t++) {
    im[BINS] = re[BINS] = 0
    for (let b = 0; b < BINS; b++) {
      const at = from + b * FRAMES + t
      const lr = spec[at]
      const li = b ? spec[size + at] : 0
      const rr = spec[2 * size + at]
      const ri = b ? spec[3 * size + at] : 0
      re[b] = lr - ri
      im[b] = li + rr
      if (b) {
        re[FFT - b] = lr + ri
        im[FFT - b] = rr - li
      }
    }
    fftComplex(f, im, re) // swapped: backwards
    const start = t * HOP - PAD
    for (let i = Math.max(0, -start); i < FFT && start + i < PIECE; i++) {
      to[0][start + i] += re[i] * f.win[i] * scale
      to[1][start + i] += im[i] * f.win[i] * scale
    }
  }
}
