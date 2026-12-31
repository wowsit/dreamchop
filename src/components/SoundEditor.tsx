import { Knob } from './Knob'
import { KIT_ID, currentArrangement, useStore, type Draft, type Id, type Project, type SoundPatch } from '../store'
import { useRange } from './overdrive'
import { combine, cutValue, DEFAULT_SOUND, resolvePad } from '../project/sound'
import { hit } from '../audio/engine'
import { FxRack } from './FxRack'
import { fxInfo } from '../project/fxList'
import './SoundEditor.css'

export type SoundLevel = { level: 'song' } | { level: 'cut'; pad: number } | { level: 'clip'; clipId: Id }

/** Read the patch stored at one level (song, cut or clip). */
export function patchAt(p: Project, songId: Id | null, at: SoundLevel): SoundPatch | undefined {
  if (at.level === 'clip') {
    const arr = currentArrangement({ project: p })
    const clip = arr.clips.find((c) => c.id === at.clipId)
    return clip ? arr.clipSounds[clip.soundRef] : undefined
  }
  if (songId === KIT_ID) return at.level === 'cut' ? p.kit.pads[at.pad]?.cut?.sound : undefined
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
  if (songId === KIT_ID) return at.level === 'cut' ? p.kit.pads[at.pad]?.cut?.sound : undefined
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

// ---------- number formatting and slider mappings ----------

const signed = (n: number, digits = 0) => (n > 0 ? '+' : '') + n.toFixed(digits)
const fmtPan = (n: number) => (Math.abs(n) < 0.005 ? 'C' : n < 0 ? `L${Math.round(-n * 100)}` : `R${Math.round(n * 100)}`)
const fmtStretch = (n: number) => `${n.toFixed(2)}×`
const fmtHz = (hz: number) => (hz >= 1000 ? `${+(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz` : `${Math.round(hz)} Hz`)

const MIN_HZ = 20
const MAX_HZ = 20000
const CUT_STEPS = 100
/** Slider position 0..100 <-> Hz on a log scale. */
const posToHz = (pos: number) => MIN_HZ * Math.pow(MAX_HZ / MIN_HZ, pos / CUT_STEPS)
const hzToPos = (hz: number) => Math.round((Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ)) * CUT_STEPS)
const niceHz = (hz: number) => {
  const step = hz < 100 ? 1 : hz < 1000 ? 10 : hz < 10000 ? 100 : 1000
  return Math.round(hz / step) * step
}

/** Plain-words list of what a patch changes (only non-default fields). */
function describe(s: ReturnType<typeof combine>): string[] {
  const D = DEFAULT_SOUND
  const out: string[] = []
  if (s.gain !== D.gain) out.push(`volume ${signed(s.gain)} dB`)
  if (s.pitch !== D.pitch) out.push(`pitch ${signed(s.pitch)}`)
  if (s.pan !== D.pan) out.push(`pan ${fmtPan(s.pan)}`)
  if (s.stretch !== D.stretch) out.push(`length ${fmtStretch(s.stretch)}`)
  if (s.repitch !== D.repitch) out.push('tape style off')
  if (s.formant !== D.formant) out.push(`formant ${signed(s.formant)}`)
  if (s.reverse !== D.reverse) out.push('reversed')
  if (s.fadeIn !== D.fadeIn) out.push(`fade in ${s.fadeIn.toFixed(2)} s`)
  if (s.fadeOut !== D.fadeOut) out.push(`fade out ${s.fadeOut.toFixed(2)} s`)
  if (s.lowCut !== D.lowCut) out.push(`low cut ${fmtHz(s.lowCut)}`)
  if (s.highCut !== D.highCut) out.push(`high cut ${fmtHz(s.highCut)}`)
  if (s.mode !== D.mode) out.push('gate mode')
  if (s.matchTempo !== D.matchTempo) out.push('matches project tempo')
  for (const f of s.fx) out.push(fxInfo(f.type).name.toLowerCase())
  return out
}

/** Clear every sound change stored at one level. */
export function resetSound(songId: Id | null, at: SoundLevel) {
  useStore.getState().update((d) => {
    const target = draftPatch(d, songId, at)
    if (!target) return
    for (const k of Object.keys(target)) delete (target as Record<string, unknown>)[k]
  })
}

/**
 * Sound controls for one level. Advanced controls appear when the advanced option is on.
 * `all`: show every control, whatever the advanced option says (a clip's window).
 * `bare`: the window header already shows the title and Reset (Pad settings).
 */
export function SoundEditor(props: SoundLevel & { songId?: Id; bare?: boolean; all?: boolean }) {
  const project = useStore((s) => s.project)
  const currentSongId = useStore((s) => s.songId)
  const advancedOn = useStore((s) => s.options.advanced)
  const advanced = advancedOn || !!props.all
  const songId = props.songId ?? currentSongId
  const at: SoundLevel = props.level === 'cut' ? { level: 'cut', pad: props.pad } : props.level === 'clip' ? { level: 'clip', clipId: props.clipId } : { level: 'song' }
  const patch = patchAt(project, songId, at) ?? {}
  const v = { ...DEFAULT_SOUND, ...patch }
  const key = `sound-${songId}-${JSON.stringify(at)}`

  // What the levels above this one add.
  const song = project.songs.find((s) => s.id === songId)
  const clipPad = at.level === 'clip' ? currentArrangement({ project }).clips.find((c) => c.id === at.clipId)?.pad : undefined
  const padIndex = at.level === 'cut' ? at.pad : clipPad
  const songPatch = at.level === 'song' ? undefined : song?.sound
  const padPatch = at.level === 'clip' && padIndex !== undefined ? song?.pads[padIndex]?.sound : undefined
  const inherited = describe(combine(songPatch, padPatch))
  const inheritFrom = at.level === 'cut' ? 'the song' : 'the song and pad'
  // The tape-style setting that actually applies (the last level that sets it wins).
  const effRepitch = combine(songPatch, padPatch, patch).repitch

  // The cuts show what really plays, including the ones from above, so turning them always does what it says.
  // (A take block plays many pads, so there is no single sound above it.)
  const clip = at.level === 'clip' ? currentArrangement({ project }).clips.find((c) => c.id === at.clipId) : undefined
  const pad = at.level === 'cut' && songId ? resolvePad(project, songId, at.pad) : clip && !clip.patternId ? resolvePad(project, clip.songId, clip.pad) : null
  const above = combine(...(pad ? (at.level === 'cut' ? pad.patches.slice(0, -1) : pad.patches) : []))
  const cuts = combine(above, { lowCut: patch.lowCut, highCut: patch.highCut })

  function change(p: SoundPatch) {
    useStore.getState().update((d) => {
      const target = draftPatch(d, songId, at)
      if (target) Object.assign(target, p)
    }, key)
  }
  const preview = () => at.level === 'cut' && songId && hit(songId, at.pad)
  const hasPatch = Object.keys(patch).length > 0
  const toggle = (p: SoundPatch) => {
    change(p)
    useStore.getState().endGesture()
    setTimeout(preview, 30)
  }

  return (
    <div className="sound-editor">
      {!props.bare && (
        <div className="se-head">
          <div className="se-title">
            <b title={HINTS[at.level]}>{TITLES[at.level]}</b>
            <button className="btn ghost se-reset" disabled={!hasPatch} onClick={() => resetSound(songId, at)} title="Clear every sound change made here and go back to how it was.">
              Reset
            </button>
          </div>
        </div>
      )}
      {at.level !== 'song' && inherited.length > 0 && (
        <span className="se-inherit" title={HINTS[at.level]}>
          From {inheritFrom}: {inherited.join(', ')}
        </span>
      )}

      <div className="se-main">
        <div className="se-modes">
          {advancedOn && (
            <div className="segmented se-mode" role="group" aria-label="Play mode" title="One-shot plays to the end. Gate stops as soon as you let go of the pad.">
              <button className={v.mode === 'oneshot' ? 'on' : ''} aria-pressed={v.mode === 'oneshot'} title="Plays to the end, even if you let go." onClick={() => change({ mode: 'oneshot' })}>
                One-shot
              </button>
              <button className={v.mode === 'gate' ? 'on' : ''} aria-pressed={v.mode === 'gate'} title="Stops when you let go of the pad." onClick={() => change({ mode: 'gate' })}>
                Gate
              </button>
            </div>
          )}
          <button className={`btn se-toggle ${patch.reverse ? 'on' : ''}`} aria-pressed={!!patch.reverse} title="Plays the sound backwards." onClick={() => toggle({ reverse: !patch.reverse })}>
            Reverse
          </button>
          {advanced && (
            <button
              className={`btn se-toggle ${v.repitch ? 'on' : ''}`}
              aria-pressed={v.repitch}
              title="On: pitch changes also change speed, like a tape or record. Off: pitch changes keep the original speed."
              onClick={() => toggle({ repitch: !v.repitch })}
            >
              Tape style
            </button>
          )}
          {advanced && at.level === 'song' && (
            <label className="check se-tempo" title={song?.bpm ? 'Speeds the song up or slows it down so it matches the project tempo.' : 'This song has no known tempo, so it cannot be matched.'}>
              <input type="checkbox" checked={v.matchTempo} disabled={!song?.bpm} onChange={() => change({ matchTempo: !v.matchTempo })} />
              <span>
                Match project tempo
                <span className="muted se-bpm">{song?.bpm ? ` (${Math.round(song.bpm)} → ${Math.round(project.bpm)} BPM)` : ' (song has no BPM)'}</span>
              </span>
            </label>
          )}
        </div>

        <div className="se-group">
          <Slider label="Volume" title="How loud this sound is. Below 0 is quieter, above 0 is louder." min={-24} max={12} step={1} value={v.gain} unit=" dB" onChange={(gain) => change({ gain })} reset={() => change({ gain: 0 })} />
          {advanced && <Slider label="Pan" title="Moves the sound between the left and right speaker." min={-1} max={1} step={0.01} value={v.pan} format={fmtPan} onChange={(pan) => change({ pan })} onEnd={preview} reset={() => change({ pan: 0 })} />}
        </div>

        <div className="se-group">
          <Slider label="Pitch" title="Makes the sound higher or lower. Each step is one piano key; 12 is a whole octave." min={-12} max={12} step={1} value={v.pitch} unit=" st" onChange={(pitch) => change({ pitch })} onEnd={preview} reset={() => change({ pitch: 0 })} />
          {advanced && (
            <Slider
              label="Stretch"
              title="Makes the sound longer or shorter. 2× is twice as long, 0.5× is half as long."
              min={-2}
              max={2}
              step={0.01}
              value={Math.log2(v.stretch)}
              format={(x) => fmtStretch(Math.pow(2, x))}
              onChange={(x) => change({ stretch: Math.abs(x) < 0.03 ? 1 : Math.pow(2, x) })}
              onEnd={preview}
              reset={() => change({ stretch: 1 })}
            />
          )}
          {advanced && (
            <Slider
              label="Formant"
              title={`Changes the character of a voice (deeper or squeakier) without changing the pitch.${effRepitch ? ' Turn off Tape style to use Formant.' : ''}`}
              min={-12}
              max={12}
              step={1}
              value={v.formant}
              disabled={effRepitch}
              onChange={(formant) => change({ formant })}
              onEnd={preview}
              reset={() => change({ formant: 0 })}
            />
          )}
        </div>

        <div className="se-group">
          <Slider label="Fade in" title="How long the sound takes to fade in from silence at the start." min={0} max={2} step={0.01} value={v.fadeIn} unit=" s" onChange={(fadeIn) => change({ fadeIn })} onEnd={preview} reset={() => change({ fadeIn: 0 })} />
          <Slider label="Fade out" title="How long the sound takes to fade out to silence at the end." min={0} max={2} step={0.01} value={v.fadeOut} unit=" s" onChange={(fadeOut) => change({ fadeOut })} onEnd={preview} reset={() => change({ fadeOut: 0 })} />
        </div>

        {advanced && (
          <div className="se-group">
            <Slider
              label="Low cut"
              title="Removes deep bass below this pitch. Turn right to thin the sound out; all the way left is off."
              min={0}
              max={CUT_STEPS}
              step={1}
              value={cuts.lowCut ? hzToPos(cuts.lowCut) : 0}
              format={(pos) => (pos <= 0 ? 'Off' : fmtHz(niceHz(posToHz(pos))))}
              onChange={(pos) => change({ lowCut: cutValue(pos <= 0 ? 0 : niceHz(posToHz(pos)), above.lowCut) })}
              onEnd={preview}
              reset={() => change({ lowCut: 0 })}
            />
            <Slider
              label="High cut"
              title="Removes bright treble above this pitch. Turn left to make the sound duller; all the way right is off."
              min={0}
              max={CUT_STEPS}
              step={1}
              value={cuts.highCut ? hzToPos(cuts.highCut) : CUT_STEPS}
              format={(pos) => (pos >= CUT_STEPS ? 'Off' : fmtHz(niceHz(posToHz(pos))))}
              onChange={(pos) => change({ highCut: cutValue(pos >= CUT_STEPS ? 0 : niceHz(posToHz(pos)), above.highCut) })}
              onEnd={preview}
              reset={() => change({ highCut: 0 })}
            />
          </div>
        )}
      </div>

      <FxRack fx={patch.fx ?? []} onChange={(fx) => change({ fx })} onEnd={preview} />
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
  /** Custom text for the value shown on the right. */
  format?: (v: number) => string
  disabled?: boolean
  size?: 30 | 40 | 56
}) {
  const [lo, hi] = useRange(p.min, p.max)
  const shown = (v: number) => (p.format ? p.format(v) : (p.step < 1 ? v.toFixed(2) : v > 0 && p.min < 0 ? `+${v}` : String(v)) + (p.unit ?? ''))
  return (
    <Knob
      label={p.label}
      min={lo}
      max={hi}
      step={p.step}
      value={p.value}
      def={p.min < 0 && p.max > 0 ? 0 : undefined}
      disabled={p.disabled}
      size={p.size}
      title={p.title}
      format={shown}
      onChange={p.onChange}
      onCommit={() => {
        useStore.getState().endGesture()
        p.onEnd?.()
      }}
      onReset={p.reset}
    />
  )
}
