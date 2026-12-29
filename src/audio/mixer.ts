import * as Tone from 'tone'
import type { Track } from '../project/types'

/**
 * One chain per playlist track: clips → [track effects] → channel (volume, pan, mute, solo) → master.
 * Phase 4 adds the advanced track effects (EQ, compressor, saturation, …) into `fx`.
 */
export type TrackChain = {
  /** Clips connect here. */
  input: Tone.Gain
  channel: Tone.Channel
  /** Automatable parameters (used by automation lanes). */
  params: {
    volume: Tone.Param<'decibels'>
    pan: Tone.Param<'audioRange'>
    /** Low-pass cutoff in Hz (20000 = open). */
    highCut: Tone.Signal<'frequency'>
    /** 0..1 wet amount. */
    saturation: Tone.Signal<'normalRange'>
  }
  update: (t: Track) => void
  dispose: () => void
}

export function makeTrackChain(t: Track, out: Tone.InputNode): TrackChain {
  const input = new Tone.Gain(1)
  const lowpass = new Tone.Filter(20000, 'lowpass')
  const dist = new Tone.Distortion(0.4)
  dist.wet.value = t.fx.saturation
  const channel = new Tone.Channel({ volume: t.volume, pan: t.pan, mute: t.mute, solo: t.solo })
  input.chain(lowpass, dist, channel)
  channel.connect(out)
  const update = (x: Track) => {
    channel.volume.rampTo(x.volume, 0.05)
    channel.pan.rampTo(x.pan, 0.05)
    channel.mute = x.mute
    channel.solo = x.solo
    dist.wet.rampTo(x.fx.saturation, 0.05)
  }
  return {
    input,
    channel,
    params: { volume: channel.volume, pan: channel.pan, highCut: lowpass.frequency, saturation: dist.wet },
    update,
    dispose: () => {
      input.dispose()
      lowpass.dispose()
      dist.dispose()
      channel.dispose()
    },
  }
}
