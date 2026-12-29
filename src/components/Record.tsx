import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { toggleRecording } from '../audio/recorder'
import './Record.css'

/** Record button + a small gear with the recording settings, next to the pads. */
export function RecordControls() {
  const recording = useStore((s) => s.recording)
  const countIn = useStore((s) => s.countIn)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [open])

  return (
    <div className="rec" ref={box}>
      <button
        className={`rec-btn ${recording ? 'on' : ''}`}
        onClick={() => toggleRecording()}
        aria-pressed={recording}
        aria-label={recording ? 'Stop recording' : 'Record'}
        title={recording ? 'Stop recording (Shift+R)' : 'Record: play the pads and they land in the pattern (Shift+R)'}
      >
        {countIn > 0 ? <span className="rec-count">{countIn}</span> : <span className="rec-dot" />}
      </button>
      <button className={`rec-gear ${open ? 'open' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Recording settings" title="Recording settings">
        <GearIcon />
      </button>
      {open && <RecordSettings />}
    </div>
  )
}

function RecordSettings() {
  const o = useStore((s) => s.options)
  const setOption = useStore((s) => s.setOption)
  const songs = useStore((s) => s.project.songs)
  const seg = <T,>(value: T, items: { v: T; l: string }[], set: (v: T) => void) => (
    <div className="segmented small">
      {items.map((x) => (
        <button key={String(x.v)} className={value === x.v ? 'on' : ''} onClick={() => set(x.v)}>
          {x.l}
        </button>
      ))}
    </div>
  )

  return (
    <div className="rec-menu" role="dialog" aria-label="Recording settings">
      <label className="rec-row" title="What you hear underneath while you play. It is never recorded.">
        <span>Play along with</span>
        <select className="select" value={o.recAlong} onChange={(e) => setOption({ recAlong: e.target.value })}>
          <option value="none">Nothing</option>
          <option value="playlist">The playlist</option>
          {songs.map((x) => (
            <option key={x.id} value={x.id}>
              {x.stemOf ? `  ${x.name}` : x.name}
            </option>
          ))}
        </select>
      </label>
      <div className="rec-row" title="Loop: the pattern goes round and every pass adds a layer. Free: as long as you play.">
        <span>Length</span>
        {seg(o.recBars, [
          { v: 1, l: '1' },
          { v: 2, l: '2' },
          { v: 4, l: '4' },
          { v: 8, l: '8 bars' },
          { v: 0, l: 'Free' },
        ], (v) => setOption({ recBars: v }))}
      </div>
      <div className="rec-row" title="Clicks before recording starts, so you can come in on time">
        <span>Count-in</span>
        {seg(o.recCountIn, [
          { v: 0, l: 'Off' },
          { v: 1, l: '1 bar' },
          { v: 2, l: '2 bars' },
        ], (v) => setOption({ recCountIn: v }))}
      </div>
      <label className="rec-row" title="A click on every beat while you record (never in your export)">
        <span>Metronome</span>
        <input type="checkbox" className="rec-check" checked={o.recClick} onChange={() => setOption({ recClick: !o.recClick })} />
      </label>
      <div className="rec-row" title="Hits move to the nearest step of this size">
        <span>Snap to</span>
        {seg(o.recGrid, [
          { v: 1, l: '1/4' },
          { v: 0.5, l: '1/8' },
          { v: 0.25, l: '1/16' },
          { v: 0, l: 'Off' },
        ], (v) => setOption({ recGrid: v }))}
      </div>
      <label className="rec-row" title="Left: every hit lands exactly on the grid. Right: keeps your own timing.">
        <span>Timing</span>
        <span className="rec-feel">
          <span className="muted">Exact</span>
          <input type="range" min={0} max={1} step={0.05} value={o.recFeel} onChange={(e) => setOption({ recFeel: Number(e.target.value) })} onDoubleClick={() => setOption({ recFeel: 0 })} />
          <span className="muted">Loose</span>
        </span>
      </label>
      <label className="rec-row" title="Hold a pad longer for a longer hit. Off: every hit plays its whole part.">
        <span>Hold for length</span>
        <input type="checkbox" className="rec-check" checked={o.recHold} onChange={() => setOption({ recHold: !o.recHold })} />
      </label>
    </div>
  )
}

function GearIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <circle cx="8" cy="8" r="2.2" />
      <path
        d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"
        strokeLinecap="round"
      />
    </svg>
  )
}
