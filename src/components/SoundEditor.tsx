import { currentArrangement, useStore, type Draft, type Id, type Project, type SoundPatch } from '../store'
import { DEFAULT_SOUND } from '../project/sound'
import { hit } from '../audio/engine'

export type SoundLevel = { level: 'song' } | { level: 'cut'; pad: number } | { level: 'clip'; clipId: Id }

/** Read the patch stored at one level (song, cut or clip). */
export function patchAt(p: Project, songId: Id | null, at: SoundLevel): SoundPatch | undefined {
  if (at.level === 'clip') {
    const arr = currentArrangement({ project: p })
    const clip = arr.clips.find((c) => c.id === at.clipId)
    return clip ? arr.clipSounds[clip.soundRef] : undefined
  }
  const song = p.songs.find((s) => s.id === songId)
  if (!song) return undefined
  return at.level === 'song' ? song.sound : song.pads[at.pad]?.sound
}

/** Find the patch object to change inside a draft project. */
export function draftPatch(p: Draft<Project>, songId: Id | null, at: SoundLevel): Draft<SoundPatch> | undefined {
  if (at.level === 'clip') {
    const arr = p.arrangements.find((a) => a.id === p.arrangementId) ?? p.arrangements[0]
    const clip = arr.clips.find((c) => c.id === at.clipId)
    if (!clip) return undefined
    arr.clipSounds[clip.soundRef] ??= {}
    return arr.clipSounds[clip.soundRef]
  }
  const song = p.songs.find((s) => s.id === songId)
  if (!song) return undefined
  return at.level === 'song' ? song.sound : (song.pads[at.pad]?.sound ?? undefined)
}

const TITLES = { song: 'Whole song', cut: 'This pad', clip: 'This clip' }
const HINTS = {
  song: 'Changes every pad from this song, and every clip of them.',
  cut: 'Changes this pad, and every clip of it in the playlist.',
  clip: 'Changes only this clip. Other clips and the pad stay as they are.',
}

/** Sound controls for one level. Simple controls only (advanced ones come with the toggle). */
export function SoundEditor(props: SoundLevel & { songId?: Id }) {
  const project = useStore((s) => s.project)
  const currentSongId = useStore((s) => s.songId)
  const songId = props.songId ?? currentSongId
  const at: SoundLevel = props.level === 'cut' ? { level: 'cut', pad: props.pad } : props.level === 'clip' ? { level: 'clip', clipId: props.clipId } : { level: 'song' }
  const patch = patchAt(project, songId, at) ?? {}
  const v = { ...DEFAULT_SOUND, ...patch }
  const key = `sound-${songId}-${JSON.stringify(at)}`

  function change(p: SoundPatch) {
    useStore.getState().update((d) => {
      const target = draftPatch(d, songId, at)
      if (target) Object.assign(target, p)
    }, key)
  }
  const preview = () => at.level === 'cut' && songId && hit(songId, at.pad)

  return (
    <div className="sound-editor">
      <div className="se-head">
        <b>{TITLES[at.level]}</b>
        <span className="muted">{HINTS[at.level]}</span>
      </div>

      <Slider label="Volume" min={-24} max={12} step={1} value={v.gain} unit=" dB" onChange={(gain) => change({ gain })} reset={() => change({ gain: 0 })} />
      <Slider label="Pitch" min={-12} max={12} step={1} value={v.pitch} onChange={(pitch) => change({ pitch })} onEnd={preview} reset={() => change({ pitch: 0 })} />
      <Slider label="Fade in" min={0} max={2} step={0.01} value={v.fadeIn} unit="s" onChange={(fadeIn) => change({ fadeIn })} onEnd={preview} reset={() => change({ fadeIn: 0 })} />
      <Slider label="Fade out" min={0} max={2} step={0.01} value={v.fadeOut} unit="s" onChange={(fadeOut) => change({ fadeOut })} onEnd={preview} reset={() => change({ fadeOut: 0 })} />

      <label className="check">
        <input
          type="checkbox"
          checked={!!patch.reverse}
          onChange={() => {
            change({ reverse: !patch.reverse })
            setTimeout(preview, 30)
          }}
        />
        Reverse
      </label>
    </div>
  )
}

export function Slider(p: {
  label: string
  min: number
  max: number
  step: number
  value: number
  unit?: string
  onChange: (v: number) => void
  onEnd?: () => void
  reset?: () => void
  title?: string
}) {
  const shown = p.step < 1 ? p.value.toFixed(2) : p.value > 0 && p.min < 0 ? `+${p.value}` : String(p.value)
  return (
    <label className="field-row" title={p.title}>
      <span>{p.label}</span>
      <input
        type="range"
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
        onPointerUp={() => {
          useStore.getState().endGesture()
          p.onEnd?.()
        }}
        onDoubleClick={p.reset}
      />
      <span className="mono val">
        {shown}
        {p.unit ?? ''}
      </span>
    </label>
  )
}
