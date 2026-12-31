import { currentArrangement, useStore, type Track, type TrackFx } from '../store'
import { setTrack } from '../project/playlist'
import { Output } from './Output'
import './Mixer.css'
import { ValueControl, type ValueProps } from '../ui/ValueControl'
import { Dropdown, MuteSolo } from '../ui/parts'
import { db, pan, pct } from '../ui/format'

/** A small knob; everything in the mixer rests at 0. */
const Small = (p: Omit<ValueProps, 'size' | 'def' | 'over'>) => <ValueControl size={30} def={0} over {...p} />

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
        <ValueControl
          look="fader"
          label="Volume"
          title="Volume. Drag up to make the track louder. Double-click for 0 dB."
          min={-30}
          max={6}
          over={[-66, 6]}
          step={0.5}
          def={0}
          value={track.volume}
          format={db}
          onChange={(v) => setTrack(track.id, { volume: v }, key('vol'))}
        />
        <div className="mx-main-side">
          <MuteSolo mute={track.mute} solo={track.solo} onMute={() => setTrack(track.id, { mute: !track.mute })} onSolo={() => setTrack(track.id, { solo: !track.solo })} />
        </div>
      </div>

      <Small label="Pan" title="Move the sound to the left or right speaker" value={track.pan} min={-1} max={1} step={0.01} format={pan} onChange={(v) => setTrack(track.id, { pan: v }, key('pan'))} />

      <div className="mx-group">Tone</div>
      <Small label="Bass" title="Turn the low sounds up or down" value={fx.eq.low} min={-12} max={12} step={0.5} format={db} onChange={(v) => setFx({ eq: { ...fx.eq, low: v } }, 'eqlow')} />
      <Small label="Middle" title="Turn the middle sounds (voices, instruments) up or down" value={fx.eq.mid} min={-12} max={12} step={0.5} format={db} onChange={(v) => setFx({ eq: { ...fx.eq, mid: v } }, 'eqmid')} />
      <Small label="Treble" title="Turn the high, bright sounds up or down" value={fx.eq.high} min={-12} max={12} step={0.5} format={db} onChange={(v) => setFx({ eq: { ...fx.eq, high: v } }, 'eqhigh')} />

      <div className="mx-group">Effects</div>
      <Small label="Compression" title="Compression: evens out loud and quiet parts so the track sounds tighter" value={fx.comp} min={0} max={1} step={0.01} format={pct} onChange={(v) => setFx({ comp: v }, 'comp')} />
      <Small label="Saturation" title="Saturation: adds warm grit, like pushing an old amp" value={fx.saturation} min={0} max={1} step={0.01} format={pct} onChange={(v) => setFx({ saturation: v }, 'sat')} />
      <Small label="Distortion" title="Distortion: loud, dirty grit, much stronger than Saturation" value={fx.distortion ?? 0} min={0} max={1} step={0.01} format={pct} onChange={(v) => setFx({ distortion: v }, 'distort')} />
      <Small label="Bitcrush" title="Bitcrush: makes the sound crunchy and lo-fi, like an old game console" value={fx.bitcrush} min={0} max={1} step={0.01} format={pct} onChange={(v) => setFx({ bitcrush: v }, 'crush')} />
      <Small label="Vinyl" title="Vinyl: dusty crackle and hiss, like an old record (only while playing)" value={fx.vinyl} min={0} max={1} step={0.01} format={pct} onChange={(v) => setFx({ vinyl: v }, 'vinyl')} />

      <div className="mx-group">Ducking</div>
      <label className="mx-row" title="Sidechain: this track gets quieter whenever the chosen track plays, so they do not fight (like a pumping kick)">
        <span className="mx-label">Duck for</span>
        <Dropdown label="Duck for" value={fx.sidechain.from ?? ''} onChange={(e) => setFx({ sidechain: { ...fx.sidechain, from: e.target.value || null } }, 'scfrom')}>
          <option value="">Nothing</option>
          {all
            .filter((t) => t.id !== track.id)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
        </Dropdown>
      </label>
      <Small
        label="Amount"
        title="How much quieter this track gets when the other one plays"
        value={fx.sidechain.amount}
        min={0}
        max={1}
        step={0.01}
        format={pct}
        onChange={(v) => setFx({ sidechain: { ...fx.sidechain, amount: v } }, 'scamt')}
      />
    </div>
  )
}

/** The advanced mixer: one strip per track, plus the master. Only shown with advanced tools on. */
export function Mixer() {
  const project = useStore((s) => s.project)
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
          <Output />
        </div>
      </div>
    </section>
  )
}
