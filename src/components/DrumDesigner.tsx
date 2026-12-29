import { useState } from 'react'
import { overdriven } from './overdrive'
import { useStore, type Id } from '../store'
import { DRUM_KINDS, DRUM_KIND_LIST, NOTE_NAMES, drumVoice, type DrumKind, type DrumVoice, type Knob } from '../audio/drumSynth'
import { setDrum } from '../project/drums'
import { hit } from '../audio/engine'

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
    return (
      <label key={k.k} className="drum-knob" title={k.tip}>
        <span>{k.label}</span>
        <input
          type="range"
          min={overdriven(od, k.min ?? 0, k.max ?? 1)[0]}
          max={overdriven(od, k.min ?? 0, k.max ?? 1)[1]}
          step={k.step ?? 0.01}
          value={v}
          onChange={(e) => change({ [k.k]: Number(e.target.value) }, k.k)}
          onDoubleClick={() => change({ [k.k]: k.def }, k.k)}
        />
        <span className="mono drum-val">{note ? `${NOTE_NAMES[((Math.round(v) % 12) + 12) % 12]}${1 + Math.floor(Math.round(v) / 12)}` : Math.round(v * 100)}</span>
      </label>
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
        <button className="btn ghost small" onClick={() => hit(songId, pad)} title="Hear it">
          ▶
        </button>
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
          <button className={`btn ghost small ${more ? 'on' : ''}`} onClick={() => setMore(!more)} aria-pressed={more} title="More knobs">
            ⚙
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
