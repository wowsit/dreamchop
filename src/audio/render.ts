import * as Tone from 'tone'
import toWav from 'audiobuffer-to-wav'
import { STEPS, padChops, useStore } from '../store'
import { makeDrums, makeMaster, sliceBuffer, stepTime } from './sounds'

export function wavBlob(buf: AudioBuffer) {
  return new Blob([toWav(buf)], { type: 'audio/wav' })
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

/** Render the beat offline (faster than real time) into a WAV file. */
export async function renderBeat(loops: number): Promise<Blob> {
  const st = useStore.getState()
  const { source, pads, pattern, bpm, swing, effects } = st
  const loopLen = (60 / bpm / 4) * STEPS
  const duration = loopLen * loops + 2.5 // room for the reverb tail

  const rendered = await Tone.Offline(async () => {
    const master = makeMaster(effects)
    await master.ready
    const drums = makeDrums(master.input)
    const players = source
      ? padChops(st).map((c, i) => {
          if (!c) return null
          const p = new Tone.Player(sliceBuffer(source.buffer, c.start, c.end, pads[i].reverse))
          p.playbackRate = Math.pow(2, pads[i].pitch / 12)
          p.volume.value = pads[i].volume
          return p.connect(master.input)
        })
      : []

    for (let loop = 0; loop < loops; loop++) {
      for (let step = 0; step < STEPS; step++) {
        const t = loop * loopLen + stepTime(step, bpm, swing) + 0.01
        for (const [row, cells] of Object.entries(pattern)) {
          if (!cells[step]) continue
          if (row.startsWith('pad')) {
            const p = players[Number(row.slice(3))]
            if (p) {
              if (p.state === 'started') p.stop(t)
              p.start(t)
            }
          } else {
            drums[row as 'kick' | 'snare' | 'hat'](t)
          }
        }
      }
    }
  }, duration)

  return wavBlob(rendered.get()!)
}

