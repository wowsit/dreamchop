import * as Tone from 'tone'
import type { Id, Track } from '../project/types'

/**
 * One chain per playlist track:
 * clips → EQ → compressor → low-pass → saturation → bitcrusher → duck (sidechain) → channel → out,
 * with a quiet vinyl noise loop mixed in before the duck.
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

/** Chains that can be used as a sidechain source, by track id. */
export type ChainPeers = Map<Id, TrackChain>
const globalPeers: ChainPeers = new Map()

/** A short looping buffer of hiss with now and then a crackle (made once, shared by every track). */
let crackle: Tone.ToneAudioBuffer | null = null
function crackleBuffer(): Tone.ToneAudioBuffer {
  if (crackle && crackle.sampleRate === Tone.getContext().sampleRate) return crackle
  crackle = makeCrackle()
  return crackle
}
function makeCrackle(): Tone.ToneAudioBuffer {
  const rate = Tone.getContext().sampleRate
  const n = Math.floor(rate * 4)
  const data = new Float32Array(n)
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * 0.08
  for (let k = 0; k < 40; k++) {
    const at = Math.floor(Math.random() * (n - 40))
    const amp = (Math.random() * 0.8 + 0.2) * (Math.random() < 0.5 ? -1 : 1)
    for (let j = 0; j < 30; j++) data[at + j] += amp * Math.exp(-j / 5)
  }
  return Tone.ToneAudioBuffer.fromArray(data)
}

export function makeTrackChain(t: Track, out: Tone.InputNode, peers: ChainPeers = globalPeers): TrackChain {
  const input = new Tone.Gain(1)
  // Effects sit in the path only while they are turned up: an effect at zero costs nothing.
  // (The input itself also feeds other tracks' sidechains, so the chain starts after `head`.)
  const head = new Tone.Gain(1)
  input.connect(head)
  const eq = new Tone.EQ3({ low: t.fx.eq.low, mid: t.fx.eq.mid, high: t.fx.eq.high })
  const comp = new Tone.Compressor({ threshold: -0.01, ratio: 1, attack: 0.01, release: 0.2 })
  const makeup = new Tone.Gain(1)
  const lowpass = new Tone.Filter({ frequency: 20000, type: 'lowpass', Q: 0.707 })
  const dist = new Tone.Distortion(0.4)
  dist.wet.value = t.fx.saturation
  // Distortion: a hard curve; the level is pulled down as it rises so it doesn't just get louder.
  const hard = new Tone.Distortion({ distortion: 0.9, oversample: '2x' })
  hard.wet.value = t.fx.distortion ?? 0
  const hardLevel = new Tone.Gain(1 - (t.fx.distortion ?? 0) * 0.45)
  // The bitcrusher runs as an audio worklet: made only when it is first used.
  let crush: Tone.BitCrusher | null = null
  const duck = new Tone.Gain(1)
  const channel = new Tone.Channel({ volume: t.volume, pan: t.pan, mute: t.mute, solo: t.solo, channelCount: 2 })
  duck.connect(channel)
  let path: Tone.ToneAudioNode[] | null = null // null: head isn't linked to anything yet
  const relink = (x: Track, auto: Set<string>) => {
    const f = x.fx
    const want: Tone.ToneAudioNode[] = []
    if (f.eq.low !== 0 || f.eq.mid !== 0 || f.eq.high !== 0) want.push(eq)
    if (f.comp > 0) want.push(comp, makeup)
    if (auto.has('highCut')) want.push(lowpass)
    if (f.saturation > 0 || auto.has('saturation')) want.push(dist)
    if ((f.distortion ?? 0) > 0) want.push(hard, hardLevel)
    if (f.bitcrush > 0) want.push((crush ??= new Tone.BitCrusher(16)))
    if (path && want.length === path.length && want.every((n, i) => n === path![i])) return
    head.disconnect()
    for (const n of path ?? []) n.disconnect()
    let at: Tone.ToneAudioNode = head
    for (const n of want) {
      at.connect(n)
      at = n
    }
    at.connect(duck)
    path = want
  }
  channel.connect(out)

  // Vinyl: a quiet noise loop, only audible while the transport plays.
  const vinylGain = new Tone.Gain(0)
  const vinylTone = new Tone.Filter(7000, 'lowpass')
  const noise = new Tone.Player({ url: crackleBuffer(), loop: true })
  noise.chain(vinylTone, vinylGain, duck)
  const transport = Tone.getTransport()
  let vinylOn = t.fx.vinyl > 0
  const startNoise = () => {
    if (vinylOn && noise.state !== 'started' && noise.loaded) noise.start()
  }
  const stopNoise = () => {
    if (noise.state === 'started') noise.stop()
  }
  transport.on('start', startNoise)
  transport.on('stop', stopNoise)
  transport.on('pause', stopNoise)
  if (transport.state === 'started') startNoise()

  // Sidechain: follow the source track's level and turn it into a gain reduction on `duck`.
  const follower = new Tone.Follower(0.08)
  const squash = new Tone.WaveShaper((x) => Math.min(1, x * 3))
  const depth = new Tone.Gain(0)
  follower.chain(squash, depth)
  depth.connect(duck.gain)
  let source: { id: Id; node: Tone.Gain } | null = null
  const setSource = (id: Id | null) => {
    const peer = id ? peers.get(id) : undefined
    const node = peer && peer.input !== input ? peer.input : null
    if (source && source.node === node) return
    if (source) {
      try {
        source.node.disconnect(follower)
      } catch {
        /* already gone */
      }
      source = null
    }
    if (id && node) {
      node.connect(follower)
      source = { id, node }
    }
  }

  const R = 0.05
  const update = (x: Track) => {
    // Parameters with automation are driven by the automation lanes, not by the fixed values.
    const auto = new Set(x.automation.filter((l) => l.points.length).map((l) => l.param))
    if (!auto.has('volume')) channel.volume.linearRampTo(x.volume, R)
    if (!auto.has('pan')) channel.pan.linearRampTo(x.pan, R)
    channel.mute = x.mute
    channel.solo = x.solo
    const f = x.fx
    eq.low.linearRampTo(f.eq.low, R)
    eq.mid.linearRampTo(f.eq.mid, R)
    eq.high.linearRampTo(f.eq.high, R)
    relink(x, auto)
    // Compressor: 0 = off (ratio 1 does nothing).
    comp.threshold.value = Math.min(-0.01, -f.comp * 36)
    comp.ratio.linearRampTo(1 + f.comp * 7, R)
    makeup.gain.linearRampTo(1 + f.comp * 0.6, R)
    if (!auto.has('saturation')) dist.wet.linearRampTo(f.saturation, R)
    hard.wet.linearRampTo(f.distortion ?? 0, R)
    hardLevel.gain.linearRampTo(1 - (f.distortion ?? 0) * 0.45, R)
    // Bitcrusher: 16 bits down to 4, fully dry at 0.
    if (crush) crush.bits.linearRampTo(16 - f.bitcrush * 12, R)
    vinylGain.gain.linearRampTo(f.vinyl * 0.35, R)
    vinylOn = f.vinyl > 0
    if (!vinylOn) stopNoise()
    else if (transport.state === 'started') startNoise()
    vinylTone.frequency.linearRampTo(9000 - f.vinyl * 5000, R)
    setSource(f.sidechain.amount > 0 ? f.sidechain.from : null)
    depth.gain.linearRampTo(-f.sidechain.amount, R)
  }
  update(t)

  const chain: TrackChain = {
    input,
    channel,
    params: { volume: channel.volume, pan: channel.pan, highCut: lowpass.frequency, saturation: dist.wet },
    update,
    dispose: () => {
      if (peers.get(t.id) === chain) peers.delete(t.id)
      transport.off('start', startNoise)
      transport.off('stop', stopNoise)
      transport.off('pause', stopNoise)
      stopNoise()
      for (const n of [input, head, eq, comp, makeup, lowpass, dist, hard, hardLevel, crush, duck, channel, vinylGain, vinylTone, noise, follower, squash, depth]) n?.dispose()
    },
  }
  peers.set(t.id, chain)
  return chain
}

/** Build chains for all tracks (e.g. in an offline export), with sidechains wired between them. */
export function makeChainsFor(tracks: Track[], out: Tone.InputNode): Map<Id, TrackChain> {
  const peers: ChainPeers = new Map()
  for (const t of tracks) makeTrackChain(t, out, peers)
  for (const t of tracks) peers.get(t.id)?.update(t)
  return peers
}
