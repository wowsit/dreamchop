import { useState } from 'react'
import { overdriven } from './overdrive'
import { useStore, type Id } from '../store'
import { NOTE_NAMES } from '../project/notes'
import { DRUM_KINDS, DRUM_KIND_LIST, drumVoice, type DrumKind, type DrumVoice, type Knob } from '../audio/drumSynth'
import { setDrum } from '../project/drums'
import { hit } from '../audio/engine'
import { Knob as KnobCtl } from './Knob'
import { Icon } from '../ui/icons'
import { PlayIcon } from '../ui/icons'

const GEAR = 'M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'

/** Hear the pad a moment after a change (once the new sound is made). */
let hearTimer: ReturnType<typeof setTimeout> | undefined
function hearSoon(songId: Id, pad: number) {
  clearTimeout(hearTimer)
  hearTimer = setTimeout(() => hit(songId, pad), 140)
}

/** Root note (0 = C) of a key name like "A minor". */
function keyRoot(key: string | null): number | null {
  if (!key) return null
  const m = key.match(/^([A-G])(#|b)?/)
  if (!m) return null
  let n = NOTE_NAMES.indexOf(m[1])
  if (m[2] === '#') n += 1
  if (m[2] === 'b') n -= 1
  return (n + 12) % 12
}

/** The drum sound of one pad of a drum kit made in the app: kind and knobs. */
/** Ready 808 sounds: knob settings, the note is kept. */
const SOUNDS_808: Record<string, { name: string; p: Record<string, number> }> = {
  clean: { name: 'Clean sub', p: { length: 0.55, slide: 0, glide: 0.3, drive: 0, click: 0.1 } },
  trap: { name: 'Long trap', p: { length: 0.85, slide: 0.15, glide: 0.3, drive: 0.3, click: 0.25 } },
  dist: { name: 'Distorted', p: { length: 0.7, slide: 0.1, glide: 0.3, drive: 0.85, click: 0.35 } },
  punchy: { name: 'Short & punchy', p: { length: 0.3, slide: 0.25, glide: 0.15, drive: 0.4, click: 0.6 } },
  heart: { name: 'Heartbreak boom', p: { length: 1, slide: 0.05, glide: 0.4, drive: 0.15, click: 0.15 } },
  drill: { name: 'Drill slide', p: { length: 0.75, slide: 0.6, glide: 0.45, drive: 0.4, click: 0.3 } },
}

export function DrumDesigner({ songId, pad, voice }: { songId: Id; pad: number; voice: DrumVoice }) {
  const [more, setMore] = useState(false)
  const spec = DRUM_KINDS[voice.kind]
  const songs = useStore((s) => s.project.songs)
  const keyed = songs.filter((s) => !s.drums && s.key)
  const od = useStore((s) => s.options.overdrive)

  const change = (p: Record<string, number>, key: string) => {
    setDrum(songId, pad, { ...voice, p: { ...voice.p, ...p } }, `drum-${songId}-${pad}-${key}`)
    hearSoon(songId, pad)
  }
  const knob = (k: Knob) => {
    const v = voice.p[k.k] ?? k.def
    const note = k.k === 'note'
    const [lo, hi] = overdriven(od, k.min ?? 0, k.max ?? 1)
    return (
      <KnobCtl
        key={k.k}
        label={k.label}
        title={k.tip}
        min={lo}
        max={hi}
        step={k.step ?? 0.01}
        def={k.def}
        value={v}
        format={(x) => (note ? `${NOTE_NAMES[((Math.round(x) % 12) + 12) % 12]}${1 + Math.floor(Math.round(x) / 12)}` : String(Math.round(x * 100)))}
        onChange={(x) => change({ [k.k]: x }, k.k)}
        onCommit={() => useStore.getState().endGesture()}
      />
    )
  }

  return (
    <div className="drum-designer">
      <div className="drum-head">
        <select
          value={voice.kind}
          aria-label="Drum sound"
          onChange={(e) => {
            setDrum(songId, pad, drumVoice(e.target.value as DrumKind))
            hearSoon(songId, pad)
          }}
        >
          {DRUM_KIND_LIST.map((k) => (
            <option key={k} value={k}>
              {DRUM_KINDS[k].label}
            </option>
          ))}
        </select>
        <button className="btn small drum-ico" onClick={() => hit(songId, pad)} title="Hear it" aria-label="Hear it">
          <PlayIcon />
        </button>
        {voice.kind === '808' && (
          <select
            className="drum-key"
            value=""
            aria-label="808 sound"
            title="Pick an 808 sound (keeps its note)"
            onChange={(e) => {
              const v = SOUNDS_808[e.target.value]
              if (v) change(v.p, 'sound808')
            }}
          >
            <option value="">808 sound…</option>
            {Object.entries(SOUNDS_808).map(([k, v]) => (
              <option key={k} value={k}>
                {v.name}
              </option>
            ))}
          </select>
        )}
        {voice.kind === '808' && keyed.length > 0 && (
          <select
            className="drum-key"
            value=""
            aria-label="Tune to a song's key"
            title="Tune the 808 to a song's key"
            onChange={(e) => {
              const root = keyRoot(songs.find((s) => s.id === e.target.value)?.key ?? null)
              if (root !== null) change({ note: root > 6 ? root - 12 : root }, 'note')
            }}
          >
            <option value="">Tune to key…</option>
            {keyed.map((s) => (
              <option key={s.id} value={s.id}>
                {s.key} · {s.name.split(' - ')[0]}
              </option>
            ))}
          </select>
        )}
        <div className="spacer" />
        {spec.more.length > 0 && (
          <button className={`btn small drum-ico ${more ? 'chosen' : ''}`} onClick={() => setMore(!more)} aria-pressed={more} title="More knobs" aria-label="More knobs">
            <Icon d={GEAR} />
          </button>
        )}
      </div>
      <div className="drum-knobs">
        {spec.simple.map(knob)}
        {more && spec.more.map(knob)}
      </div>
    </div>
  )
}

/** An empty pad of a drum kit: pick a sound to put on it. */
export function DrumAdd({ songId, pad }: { songId: Id; pad: number }) {
  return (
    <div className="drum-add" role="group" aria-label="Add a drum sound">
      {DRUM_KIND_LIST.map((k) => (
        <button
          key={k}
          className="btn small"
          onClick={() => {
            setDrum(songId, pad, drumVoice(k))
            useStore.getState().set({ selectedPad: pad })
            hearSoon(songId, pad)
          }}
        >
          {DRUM_KINDS[k].label}
        </button>
      ))}
    </div>
  )
}
