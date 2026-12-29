import { DRUM_ROWS, PAD_COLORS, usePadChops, useStore, type Effects, type Modules } from '../store'
import { hit, togglePlay } from '../audio/engine'
import { PlayIcon, StopIcon } from './Waveform'

const DRUM_NAMES: Record<string, string> = { kick: 'Kick', snare: 'Snare', hat: 'Hat' }

function PanelHead({ title, module, children }: { title: string; module: keyof Modules; children?: React.ReactNode }) {
  const setModule = useStore((s) => s.setModule)
  return (
    <div className="panel-head">
      <h2>{title}</h2>
      {children}
      <div className="spacer" />
      <button className="btn ghost small" onClick={() => setModule(module, false)}>
        Remove
      </button>
    </div>
  )
}

export function Sequencer() {
  const pattern = useStore((s) => s.pattern)
  const chops = usePadChops()
  const bpm = useStore((s) => s.bpm)
  const swing = useStore((s) => s.swing)
  const playing = useStore((s) => s.playing)
  const playStep = useStore((s) => s.playStep)
  const drums = useStore((s) => s.modules.drums)
  const { set, toggleCell } = useStore.getState()
  const rows = [...chops.flatMap((c, i) => (c ? [`pad${i}`] : [])), ...(drums ? DRUM_ROWS : [])]

  return (
    <section className="panel">
      <PanelHead title="Sequencer" module="sequencer">
        <button className="icon-btn" onClick={() => togglePlay()} aria-label={playing ? 'Stop' : 'Play'} title="Space">
          {playing ? <StopIcon /> : <PlayIcon />}
        </button>
        <label className="num">
          <input
            type="number"
            min={50}
            max={200}
            value={bpm}
            onChange={(e) => set({ bpm: Math.min(200, Math.max(50, Number(e.target.value) || 90)) })}
          />
          <span className="muted">BPM</span>
        </label>
        <label className="inline-range">
          <span className="muted">Swing</span>
          <input type="range" min={0} max={1} step={0.01} value={swing} onChange={(e) => set({ swing: Number(e.target.value) })} />
        </label>
      </PanelHead>

      <div className="seq">
        {rows.map((row) => {
          const isPad = row.startsWith('pad')
          const idx = isPad ? Number(row.slice(3)) : -1
          return (
            <div key={row} className="seq-row" style={{ '--c': isPad ? PAD_COLORS[idx] : '#26232f' } as React.CSSProperties}>
              <button className="seq-name" onPointerDown={() => hit(row)}>
                {isPad ? idx + 1 : DRUM_NAMES[row]}
              </button>
              {pattern[row].map((on, step) => (
                <button
                  key={step}
                  className={`cell ${on ? 'on' : ''} ${step % 4 === 0 ? 'beat' : ''} ${playStep === step ? 'now' : ''}`}
                  aria-label={`${row} step ${step + 1}`}
                  onClick={() => {
                    if (!on) hit(row)
                    toggleCell(row, step)
                  }}
                />
              ))}
            </div>
          )
        })}
      </div>
    </section>
  )
}

const FX: { key: keyof Effects; label: string; hint: string }[] = [
  { key: 'room', label: 'Room', hint: 'Echo, like a big room' },
  { key: 'tape', label: 'Tape', hint: 'Warm, wobbly, old-tape sound' },
  { key: 'muffle', label: 'Muffle', hint: 'Removes the highs' },
]

export function EffectsPanel() {
  const effects = useStore((s) => s.effects)
  const set = useStore((s) => s.set)
  return (
    <section className="panel">
      <PanelHead title="Effects" module="effects" />
      <div className="fx">
        {FX.map((f) => (
          <label key={f.key} className="field-row" title={f.hint}>
            <span>{f.label}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={effects[f.key]}
              onChange={(e) => set({ effects: { ...effects, [f.key]: Number(e.target.value) } })}
              onDoubleClick={() => set({ effects: { ...effects, [f.key]: 0 } })}
            />
            <span className="mono val">{Math.round(effects[f.key] * 100)}</span>
          </label>
        ))}
      </div>
    </section>
  )
}

const ADDABLE: { key: keyof Modules; label: string; hint: string }[] = [
  { key: 'sequencer', label: 'Sequencer', hint: 'Arrange your chops into a loop' },
  { key: 'effects', label: 'Effects', hint: 'Room, tape and muffle' },
  { key: 'drums', label: 'Drums', hint: 'Kick, snare and hat rows in the sequencer' },
]

/** Everything beyond chopping is opt-in. */
export function AddBar() {
  const modules = useStore((s) => s.modules)
  const setModule = useStore((s) => s.setModule)
  // Drums live inside the sequencer, so they're only offered once it's there.
  const left = ADDABLE.filter((a) => !modules[a.key] && (a.key !== 'drums' || modules.sequencer))
  if (!left.length) return null
  return (
    <div className="addbar">
      {left.map((a) => (
        <button key={a.key} className="add" onClick={() => setModule(a.key, true)} title={a.hint}>
          <span className="plus">+</span> {a.label}
        </button>
      ))}
    </div>
  )
}
