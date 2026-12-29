import { useEffect, useRef, useState } from 'react'
import { currentArrangement, useArrangement, useStore } from '../store'
import { toggleRecording } from '../audio/recorder'
import * as pl from '../project/playlist'
import './Record.css'

/** Record button + a small gear with the recording settings, for the playlist toolbar. */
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
        title={recording ? 'Stop recording (Shift+R)' : 'Record: play the pads and they land on the track (Shift+R)'}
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
  const arr = useArrangement()
  const recTrack = useStore((s) => s.recTrack)
  const track = arr.tracks.find((t) => t.id === recTrack) ?? arr.tracks[0]
  const loopOn = arr.loop.on && arr.loop.end > arr.loop.start

  return (
    <div className="rec-menu" role="dialog" aria-label="Recording settings">
      <label className="rec-row" title="Which track the recorded hits go onto">
        <span>Record onto</span>
        <select className="select" value={track?.id ?? ''} onChange={(e) => useStore.setState({ recTrack: e.target.value })}>
          {arr.tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <div className="rec-row" title="Clicks before recording starts, so you can come in on time">
        <span>Count-in</span>
        <div className="segmented small">
          {[
            { v: 0, l: 'Off' },
            { v: 1, l: '1 bar' },
            { v: 2, l: '2 bars' },
          ].map((x) => (
            <button key={x.v} className={o.recCountIn === x.v ? 'on' : ''} onClick={() => setOption({ recCountIn: x.v })}>
              {x.l}
            </button>
          ))}
        </div>
      </div>
      <label className="rec-row" title="A click on every beat while you record (never in your export)">
        <span>Metronome</span>
        <input type="checkbox" className="rec-check" checked={o.recClick} onChange={() => setOption({ recClick: !o.recClick })} />
      </label>
      <label className="rec-row" title="Left: every hit lands exactly on the grid. Right: keeps your own timing.">
        <span>Timing</span>
        <span className="rec-feel">
          <span className="muted">Exact</span>
          <input type="range" min={0} max={1} step={0.05} value={o.recFeel} onChange={(e) => setOption({ recFeel: Number(e.target.value) })} onDoubleClick={() => setOption({ recFeel: 0 })} />
          <span className="muted">Loose</span>
        </span>
      </label>
      <label className="rec-row" title="Hold a pad longer for a longer clip. Off: every hit plays its whole part.">
        <span>Hold for length</span>
        <input type="checkbox" className="rec-check" checked={o.recHold} onChange={() => setOption({ recHold: !o.recHold })} />
      </label>
      <label className="rec-row" title="Record around the loop again and again; each pass adds a layer">
        <span>Record in layers</span>
        <input
          type="checkbox"
          className="rec-check"
          checked={loopOn}
          onChange={() => {
            const a = currentArrangement(useStore.getState())
            if (!loopOn && a.loop.end <= a.loop.start) pl.setLoop({ start: 0, end: 16, on: true })
            else pl.setLoop({ on: !a.loop.on })
          }}
        />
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
