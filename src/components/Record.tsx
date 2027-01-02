import { useRef, useState } from 'react'
import { useStore } from '../store'
import { toggleRecording } from '../audio/recorder'
import { ValueControl } from '../ui/ValueControl'
import { Button, Dropdown, Segmented, Toggle } from '../ui/parts'
import { Menu } from '../ui/Menu'
import { tip } from '../ui/actions'
import { pct } from '../ui/format'
import './Record.css'

/** Record, and its settings behind the gear. In the top deck (`named`) and below the pads. */
export function RecordControls({ named }: { named?: boolean }) {
  const recording = useStore((s) => s.recording)
  const countIn = useStore((s) => s.countIn)
  const [open, setOpen] = useState(false)
  const gear = useRef<HTMLButtonElement>(null)
  const size = named ? 'large' : 'normal'
  return (
    <div className="rec">
      <Button
        size={size}
        className={`rec-btn ${recording ? 'recording' : ''}`}
        onClick={() => toggleRecording()}
        aria-pressed={recording}
        aria-label={recording ? 'Stop recording' : 'Record'}
        title={tip(recording ? 'Stop recording' : 'Record: play the pads and they land in a take', 'app.record')}
      >
        {countIn > 0 ? <span className="rec-count">{countIn}</span> : <span className="rec-dot" />}
        {named && 'Record'}
      </Button>
      <Button ref={gear} size={size} icon="gear" chosen={open} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" title="Recording settings" />
      {open && (
        <Menu at={gear} panel label="Recording settings" className="rec-menu" onClose={() => setOpen(false)}>
          <RecordSettings />
        </Menu>
      )}
    </div>
  )
}

function RecordSettings() {
  const o = useStore((s) => s.options)
  const setOption = useStore((s) => s.setOption)
  const songs = useStore((s) => s.project.songs)
  return (
    <>
      <div className="rec-row" title="What you hear underneath while you play. It is never recorded.">
        <span>Play along with</span>
        <Dropdown label="Play along with" value={o.recAlong} onChange={(e) => setOption({ recAlong: e.target.value })}>
          <option value="none">Nothing</option>
          <option value="playlist">The playlist</option>
          {songs.filter((x) => !x.bass).map((x) => (
            <option key={x.id} value={x.id}>
              {x.stemOf ? `  ${x.name}` : x.name}
            </option>
          ))}
        </Dropdown>
      </div>
      <div className="rec-row" title="Loop: the take goes round and every pass adds a layer. Free: as long as you play.">
        <span>Length</span>
        <Segmented label="Length" value={o.recBars} options={[
          { v: 1, label: '1' },
          { v: 2, label: '2' },
          { v: 4, label: '4' },
          { v: 8, label: '8 bars' },
          { v: 0, label: 'Free' },
        ]} onChange={(v) => setOption({ recBars: v })} />
      </div>
      <div className="rec-row" title="Clicks before recording starts, so you can come in on time">
        <span>Count-in</span>
        <Segmented label="Count-in" value={o.recCountIn} options={[
          { v: 0, label: 'Off' },
          { v: 1, label: '1 bar' },
          { v: 2, label: '2 bars' },
        ]} onChange={(v) => setOption({ recCountIn: v })} />
      </div>
      <div className="rec-row" title="A click on every beat while you record (never in your export)">
        <span>Metronome</span>
        <Toggle label="Metronome" on={o.recClick} onChange={(v) => setOption({ recClick: v })} />
      </div>
      <div className="rec-row" title="Hits move to the nearest step of this size">
        <span>Snap</span>
        <Segmented label="Snap" value={o.recGrid} options={[
          { v: 1, label: '1/4' },
          { v: 0.5, label: '1/8' },
          { v: 0.25, label: '1/16' },
          { v: 0, label: 'Off' },
        ]} onChange={(v) => setOption({ recGrid: v })} />
      </div>
      <div className="rec-row" title="Exact: every hit lands exactly on the grid. Loose: keeps your own timing.">
        <span>Timing</span>
        <ValueControl label="Feel" size={30} min={0} max={1} step={0.05} def={0} value={o.recFeel} format={(v) => (v <= 0 ? 'Exact' : v >= 1 ? 'Loose' : pct(v))} onChange={(v) => setOption({ recFeel: v })} />
      </div>
      <div className="rec-row" title="Hold a pad longer for a longer hit. Off: every hit plays its whole part.">
        <span>Hold for length</span>
        <Toggle label="Hold for length" on={o.recHold} onChange={(v) => setOption({ recHold: v })} />
      </div>
    </>
  )
}
