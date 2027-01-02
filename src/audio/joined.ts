import type { Cut, Joined } from '../project/types'

/**
 * The audio of a pad that is made of several pieces (Cut.joined): the pieces laid out in one buffer,
 * so everything else can treat it like a song that the pad plays a part of.
 */
const drawn = new WeakMap<Joined, { from: AudioBuffer; out: AudioBuffer }>()

/** What a cut's start and end count in: the song itself, or its pieces laid out (piece pitch and stretch show only as length). */
export function sourceAudio(song: AudioBuffer, cut: Pick<Cut, 'joined'>): AudioBuffer {
  const j = cut.joined
  if (!j) return song
  const hit = drawn.get(j)
  if (hit?.from === song) return hit.out
  const out = layOut(sourceAudio(song, { joined: j.of }), j)
  drawn.set(j, { from: song, out })
  return out
}

/** Short fades on every piece, so the joins never click. */
const IN = 0.002
const OUT = 0.008

/** Lay the pieces out. `shifted` holds the pieces that were stretched, or whose pitch was changed without changing their length.
 * A part with effects must come finished (its own way round, with its tail). */
export function layOut(src: AudioBuffer, j: Joined, shifted?: (AudioBuffer | null)[]): AudioBuffer {
  const sr = src.sampleRate
  const out = new AudioBuffer({ length: Math.max(1, Math.round(j.length * sr)), numberOfChannels: src.numberOfChannels, sampleRate: sr })
  j.parts.forEach((p, k) => {
    const ready = shifted?.[k]
    const from = ready ? 0 : p.from * sr
    const wet = !!ready && !!p.fx
    const span = ready ? ready.length : (p.to - p.from) * sr
    const n = wet ? ready.length : Math.round(p.len * sr)
    const at = Math.round(p.at * sr)
    const step = wet ? 1 : p.tape || (p.stretch && !ready) ? span / n : 1
    const first = p.tape ? from : Math.round(from)
    const g = Math.pow(10, p.gain / 20)
    const fi = Math.min(n / 4, IN * sr)
    const fo = Math.min(n / 4, OUT * sr)
    for (let c = 0; c < out.numberOfChannels; c++) {
      const d = (ready ?? src).getChannelData(c)
      const o = out.getChannelData(c)
      for (let i = 0; i < n && at + i < o.length; i++) {
        const x = first + (p.reverse && !wet ? n - 1 - i : i) * step
        const x0 = Math.floor(x)
        const v0 = d[x0] ?? 0
        const v = x === x0 ? v0 : v0 + ((d[x0 + 1] ?? 0) - v0) * (x - x0)
        o[at + i] += v * g * Math.min(1, i / fi, (n - 1 - i) / fo)
      }
    }
  })
  return out
}
