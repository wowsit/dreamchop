import { currentArrangement, useStore, type Track, type TrackFx } from '../store'
import { useRange } from './overdrive'
import { setTrack } from '../project/playlist'
import { MasterPanel } from './Modules'
import './Mixer.css'

const end = () => useStore.getState().endGesture()

function Knob({
  label,
  title,
  value,
  min,
  max,
  step,
  fmt,
  reset,
  onChange,
}: {
  label: string
  title: string
  value: number
  min: number
  max: number
  step: number
  fmt: (v: number) => string
  reset: number
  onChange: (v: number) => void
}) {
  const [lo, hi] = useRange(min, max)
  return (
    <label className="mx-row" title={title}>
      <span className="mx-label">{label}</span>
      <input
        type="range"
        min={lo}
        max={hi}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={end}
        onDoubleClick={() => onChange(reset)}
      />
      <span className="mx-val mono">{fmt(value)}</span>
    </label>
  )
}

const db = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(v % 1 ? 1 : 0)}`
const pct = (v: number) => `${Math.round(v * 100)}`
const panText = (v: number) => (Math.abs(v) < 0.01 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`)

function Strip({ track, all }: { track: Track; all: Track[] }) {
  const key = (k: string) => `mix-${track.id}-${k}`
  const setFx = (patch: Partial<TrackFx>, k: string) => setTrack(track.id, { fx: { ...track.fx, ...patch } }, key(k))
  const fx = track.fx
  return (
    <div className="mx-strip" style={{ ['--c' as string]: track.color }}>
      <div className="mx-name" title={track.name}>
        <span className="mx-swatch" />
        <span className="mx-title">{track.name}</span>
      </div>

      <div className="mx-main">
        <input
          className="mx-fader"
          type="range"
          min={-30}
          max={6}
          step={0.5}
          value={track.volume}
          title="Volume. Drag up to make the track louder. Double-click for 0 dB."
          onChange={(e) => setTrack(track.id, { volume: Number(e.target.value) }, key('vol'))}
          onPointerUp={end}
          onDoubleClick={() => setTrack(track.id, { volume: 0 })}
        />
        <div className="mx-main-side">
          <span className="mono mx-val">{db(track.volume)} dB</span>
          <button
            className={`mx-btn${track.mute ? ' on' : ''}`}
            title="Mute: silence this track"
            onClick={() => setTrack(track.id, { mute: !track.mute })}
          >
            M
          </button>
          <button
            className={`mx-btn${track.solo ? ' on' : ''}`}
            title="Solo: hear only this track"
            onClick={() => setTrack(track.id, { solo: !track.solo })}
          >
            S
          </button>
        </div>
      </div>

      <Knob label="Pan" title="Move the sound to the left or right speaker" value={track.pan} min={-1} max={1} step={0.01} reset={0} fmt={panText} onChange={(v) => setTrack(track.id, { pan: v }, key('pan'))} />

      <div className="mx-group">Tone</div>
      <Knob label="Bass" title="Turn the low sounds up or down" value={fx.eq.low} min={-12} max={12} step={0.5} reset={0} fmt={db} onChange={(v) => setFx({ eq: { ...fx.eq, low: v } }, 'eqlow')} />
      <Knob label="Mids" title="Turn the middle sounds (voices, instruments) up or down" value={fx.eq.mid} min={-12} max={12} step={0.5} reset={0} fmt={db} onChange={(v) => setFx({ eq: { ...fx.eq, mid: v } }, 'eqmid')} />
      <Knob label="Treble" title="Turn the high, bright sounds up or down" value={fx.eq.high} min={-12} max={12} step={0.5} reset={0} fmt={db} onChange={(v) => setFx({ eq: { ...fx.eq, high: v } }, 'eqhigh')} />

      <div className="mx-group">Effects</div>
      <Knob label="Comp" title="Compressor: evens out loud and quiet parts so the track sounds tighter" value={fx.comp} min={0} max={1} step={0.01} reset={0} fmt={pct} onChange={(v) => setFx({ comp: v }, 'comp')} />
      <Knob label="Saturate" title="Saturation: adds warm grit, like pushing an old amp" value={fx.saturation} min={0} max={1} step={0.01} reset={0} fmt={pct} onChange={(v) => setFx({ saturation: v }, 'sat')} />
      <Knob label="Distort" title="Distortion: loud, dirty grit, much stronger than Saturate" value={fx.distortion ?? 0} min={0} max={1} step={0.01} reset={0} fmt={pct} onChange={(v) => setFx({ distortion: v }, 'distort')} />
      <Knob label="Crush" title="Bitcrusher: makes the sound crunchy and lo-fi, like an old game console" value={fx.bitcrush} min={0} max={1} step={0.01} reset={0} fmt={pct} onChange={(v) => setFx({ bitcrush: v }, 'crush')} />
      <Knob label="Vinyl" title="Vinyl: dusty crackle and hiss, like an old record (only while playing)" value={fx.vinyl} min={0} max={1} step={0.01} reset={0} fmt={pct} onChange={(v) => setFx({ vinyl: v }, 'vinyl')} />

      <div className="mx-group">Ducking</div>
      <label className="mx-row mx-select" title="Sidechain: this track gets quieter whenever the chosen track plays, so they do not fight (like a pumping kick)">
        <span className="mx-label">Duck for</span>
        <select value={fx.sidechain.from ?? ''} onChange={(e) => setFx({ sidechain: { ...fx.sidechain, from: e.target.value || null } }, 'scfrom')}>
          <option value="">Nothing</option>
          {all
            .filter((t) => t.id !== track.id)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
        </select>
      </label>
      <Knob
        label="Amount"
        title="How much quieter this track gets when the other one plays"
        value={fx.sidechain.amount}
        min={0}
        max={1}
        step={0.01}
        reset={0}
        fmt={pct}
        onChange={(v) => setFx({ sidechain: { ...fx.sidechain, amount: v } }, 'scamt')}
      />
    </div>
  )
}

/** The advanced mixer: one strip per track, plus the master. Only shown with advanced tools on. */
export function Mixer() {
  const advanced = useStore((s) => s.options.advanced)
  const project = useStore((s) => s.project)
  if (!advanced) return null
  const tracks = currentArrangement({ project }).tracks
  return (
    <section className="mixer" aria-label="Mixer">
      <div className="mx-strips">
        {tracks.map((t) => (
          <Strip key={t.id} track={t} all={tracks} />
        ))}
        <div className="mx-strip mx-master">
          <div className="mx-name">
            <span className="mx-title" title="Effects on everything you hear and export">Master</span>
          </div>
          <MasterPanel />
        </div>
      </div>
    </section>
  )
}
