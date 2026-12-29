import * as Tone from 'tone'
import { DRUM_ROWS, PAD_COUNT, STEPS, padChops, useStore } from '../store'
import { makeDrums, makeMaster, sliceBuffer } from './sounds'

/**
 * The live audio engine. Built on Tone.js: one Player per pad, a 16-step
 * Tone.Sequence for the sequencer, and a master effects chain.
 */
let master: ReturnType<typeof makeMaster> | null = null
let drums: ReturnType<typeof makeDrums> | null = null
let players: (Tone.Player | null)[] = []
let seq: Tone.Sequence<number> | null = null
const listeners = new Set<(pad: string) => void>()

/** UI can listen for pad hits to make them bounce. */
export function onHit(cb: (pad: string) => void) {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
const emit = (pad: string) => listeners.forEach((l) => l(pad))

function ensureGraph() {
  if (master) return
  master = makeMaster(useStore.getState().effects)
  drums = makeDrums(master.input)
}

export async function wake() {
  if (Tone.getContext().state !== 'running') await Tone.start()
  ensureGraph()
}

function rebuildPlayers() {
  ensureGraph()
  players.forEach((p) => p?.dispose())
  const st = useStore.getState()
  const { source, pads } = st
  players = Array(PAD_COUNT).fill(null)
  if (!source) return
  padChops(st).forEach((chop, i) => {
    if (!chop) return
    const pad = pads[i]
    const p = new Tone.Player(sliceBuffer(source.buffer, chop.start, chop.end, pad.reverse))
    p.playbackRate = Math.pow(2, pad.pitch / 12)
    p.volume.value = pad.volume
    p.connect(master!.input)
    players[i] = p
  })
}

/** Play a pad (or drum row) right now, or at a scheduled time. */
export function trigger(row: string, time?: number) {
  const t = time ?? Tone.now()
  if (row.startsWith('pad')) {
    const p = players[Number(row.slice(3))]
    if (!p) return
    if (p.state === 'started') p.stop(t)
    p.start(t)
  } else if (drums && (DRUM_ROWS as readonly string[]).includes(row)) {
    drums[row as (typeof DRUM_ROWS)[number]](t)
  }
}

export function hit(row: string) {
  wake().then(() => trigger(row))
  emit(row)
}

export async function play() {
  await wake()
  const transport = Tone.getTransport()
  if (!seq) {
    seq = new Tone.Sequence<number>(
      (time, step) => {
        const st = useStore.getState()
        const s = 60 / st.bpm / 4
        const t = time + (step % 2 === 1 ? (st.swing * s) / 3 : 0)
        for (const [row, cells] of Object.entries(st.pattern)) {
          if (cells[step]) {
            trigger(row, t)
            Tone.getDraw().schedule(() => emit(row), t)
          }
        }
        Tone.getDraw().schedule(() => useStore.setState({ playStep: step }), time)
      },
      Array.from({ length: STEPS }, (_, i) => i),
      '16n',
    ).start(0)
  }
  transport.bpm.value = useStore.getState().bpm
  transport.start('+0.05')
  useStore.setState({ playing: true })
}

export function stop() {
  Tone.getTransport().stop()
  Tone.getTransport().position = 0
  useStore.setState({ playing: false, playStep: -1 })
}

export function togglePlay() {
  return useStore.getState().playing ? stop() : play()
}

// Keep the engine in sync with the app state.
useStore.subscribe((s, prev) => {
  if (s.source !== prev.source || s.cuts !== prev.cuts || s.zone !== prev.zone || s.pads !== prev.pads || s.picks !== prev.picks || s.options !== prev.options) {
    rebuildPlayers()
  }
  if (s.effects !== prev.effects) master?.apply(s.effects)
  if (!s.modules.sequencer && s.playing) stop()
  if (s.bpm !== prev.bpm) Tone.getTransport().bpm.rampTo(s.bpm, 0.1)
})
