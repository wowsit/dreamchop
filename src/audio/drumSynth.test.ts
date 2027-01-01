import { describe, expect, it } from 'vitest'
import { DRUM_KINDS, SR, drumVoice, renderDrum, type DrumKind } from './drumSynth'

const loudest = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)

describe('drum sounds ring out', () => {
  it('no drum is still loud when it ends', () => {
    for (const kind of Object.keys(DRUM_KINDS) as DrumKind[]) {
      const x = renderDrum(drumVoice(kind))
      expect(loudest(x.subarray(-Math.round(x.length * 0.02))), kind).toBeLessThan(0.02)
    }
  })

  it('a distorted 808 fades out instead of stopping', () => {
    for (const drive of [0, 0.5, 1]) {
      const x = renderDrum(drumVoice('808', { length: 0.7, drive }))
      expect(loudest(x.subarray(-Math.round(SR * 0.05)))).toBeLessThan(0.02)
      expect(loudest(x)).toBeGreaterThan(0.8)
    }
  })
})
