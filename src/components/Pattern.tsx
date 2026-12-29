import { useEffect, useMemo, useRef, useState } from 'react'
import { KIT_ID, PAD_COLORS, useStore, type Hit, type Id } from '../store'
import { bankPads } from '../project/sound'
import * as pat from '../project/patterns'
import { isPreviewing, patternPosition, runningPatternId, togglePatternPlay } from '../audio/recorder'
import { stopPlaylist } from '../audio/transport'
import { hit as playPad } from '../audio/engine'
import { PlayIcon, StopIcon } from './Waveform'
import { RecordControls } from './Record'
import { PATTERN_MIME } from './Playlist'
import './Pattern.css'

const BPB = 4
const STEP = 0.25
const CELL = 22

/** Under the pads: record and edit patterns, and drag them into the playlist. */
export function PatternStrip() {
  const kitOpen = useStore((s) => s.kitOpen)
  const songId = useStore((s) => s.songId)
  const bank: Id | null = kitOpen ? KIT_ID : songId
  const project = useStore((s) => s.project)
  const patternId = useStore((s) => s.patternId)
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const recBars = useStore((s) => s.options.recBars)
  const set = useStore((s) => s.set)
  const mine = useMemo(() => project.patterns.filter((x) => x.bank === bank), [project.patterns, bank])
  const current = mine.find((x) => x.id === patternId) ?? mine[mine.length - 1]
  const [renaming, setRenaming] = useState(false)

  // Keep the open pattern in step with the pads you are looking at.
  useEffect(() => {
    if (current && current.id !== patternId) set({ patternId: current.id })
  }, [current, patternId, set])

  if (!bank) return null
  const previewing = playing && !recording && isPreviewing() && runningPatternId() === current?.id
  const bars = current ? current.length / BPB : Math.max(1, recBars || 2)

  return (
    <div className="pattern">
      <div className="pat-bar">
        <RecordControls />
        <button
          className="btn icon"
          onClick={() => (previewing ? stopPlaylist() : togglePatternPlay())}
          disabled={!current || current.length <= 0 || recording}
          aria-label={previewing ? 'Stop pattern' : 'Play pattern'}
          title={previewing ? 'Stop' : 'Play this pattern on a loop'}
        >
          {previewing ? <StopIcon /> : <PlayIcon />}
        </button>
        {renaming && current ? (
          <input
            className="pat-rename"
            autoFocus
            defaultValue={current.name}
            aria-label="Pattern name"
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              const v = e.currentTarget.value.trim()
              if (v) pat.updatePattern(current.id, (x) => void (x.name = v))
              setRenaming(false)
            }}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') setRenaming(false)
            }}
          />
        ) : (
          <select
            className="select pat-select"
            value={current?.id ?? ''}
            onChange={(e) => (e.target.value === '+' ? pat.newPattern(bank, Math.max(1, recBars || 2), BPB) : set({ patternId: e.target.value }))}
            onDoubleClick={() => current && setRenaming(true)}
            title="Double-click to rename"
            aria-label="Pattern"
          >
            {!current && <option value="">Pattern 1</option>}
            {mine.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
            <option value="+">+ New pattern</option>
          </select>
        )}
        <select
          className="select pat-len"
          value={bars}
          aria-label="Pattern length"
          title="Pattern length"
          onChange={(e) => {
            const n = Number(e.target.value) * BPB
            if (current) pat.updatePattern(current.id, (x) => void (x.length = n))
            else useStore.getState().setOption({ recBars: Number(e.target.value) })
          }}
        >
          {[...new Set([1, 2, 4, 8, 16, bars])].sort((a, b) => a - b).map((b) => (
            <option key={b} value={b}>
              {b} {b === 1 ? 'bar' : 'bars'}
            </option>
          ))}
        </select>
        {current && (
          <>
            <button className="btn ghost small" onClick={() => pat.duplicatePattern(current.id)} title="Copy this pattern to make a variation">
              Copy
            </button>
            <button className="btn ghost small" onClick={() => pat.deletePattern(current.id)} title="Delete this pattern (and its blocks in the playlist)">
              Delete
            </button>
            <span
              className="pat-drag"
              draggable
              style={{ '--c': current.color } as React.CSSProperties}
              onDragStart={(e) => {
                e.dataTransfer.setData(PATTERN_MIME, current.id)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              title="Drag into the playlist"
            >
              <span className="pat-grip" aria-hidden>
                ⠿
              </span>
              {current.name}
            </span>
          </>
        )}
      </div>
      <PatternGrid bank={bank} patternId={current?.id ?? null} bars={bars} />
    </div>
  )
}

/** One row per pad with a sound; click to add or remove a hit, drag a hit to move it. */
function PatternGrid({ bank, patternId, bars }: { bank: Id; patternId: Id | null; bars: number }) {
  const project = useStore((s) => s.project)
  const grid = useStore((s) => s.options.recGrid)
  const p = project.patterns.find((x) => x.id === patternId)
  const pads = useMemo(() => bankPads(project, bank), [project, bank])
  const rows = pads.map((x, i) => (x || p?.hits.some((h) => h.pad === i) ? i : -1)).filter((i) => i >= 0)
  const length = p ? p.length : bars * BPB
  const steps = Math.max(1, Math.round(length / STEP))
  const width = steps * CELL
  const ppb = CELL / STEP
  const head = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  // Playhead while the pattern plays or records.
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const el = head.current
      if (el) {
        const pos = runningPatternId() === patternId ? patternPosition() : null
        el.style.display = pos === null ? 'none' : 'block'
        if (pos !== null) el.style.transform = `translateX(${pos * ppb}px)`
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [patternId, ppb])

  const snapBeat = (b: number) => {
    const g = grid > 0 ? grid : STEP
    return Math.max(0, Math.min(length - g, Math.floor(b / g) * g))
  }

  function ensurePattern(): Id {
    return patternId ?? pat.newPattern(bank, bars, BPB)
  }

  function onRowDown(e: React.PointerEvent, pad: number) {
    if (e.button !== 0) return
    const r = e.currentTarget.getBoundingClientRect()
    const beat = snapBeat((e.clientX - r.left) / ppb)
    const id = ensurePattern()
    pat.addHit(id, pad, beat)
    playPad(bank, pad)
  }

  function onHitDown(e: React.PointerEvent, h: Hit) {
    e.stopPropagation()
    if (!patternId) return
    if (e.button === 1 || e.button === 2) {
      e.preventDefault()
      return pat.removeHits(patternId, [h.id])
    }
    if (e.button !== 0) return
    e.preventDefault()
    const x0 = e.clientX
    const b0 = h.beat
    const key = `hit-move-${h.id}-${Date.now()}`
    let moved = false
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - x0) > 3) moved = true
      if (!moved) return
      const g = grid > 0 ? grid : STEP
      const nb = Math.max(0, Math.min(length - 0.001, Math.round((b0 + (ev.clientX - x0) / ppb) / g) * g))
      pat.setHit(patternId, h.id, { beat: nb }, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
      // A click without moving removes the hit.
      if (!moved) pat.removeHits(patternId, [h.id])
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  if (!rows.length) return null

  return (
    <div className="pat-grid-wrap">
      <div className="pat-names">
        {rows.map((i) => (
          <button key={i} className="pat-name" style={{ '--c': PAD_COLORS[i] } as React.CSSProperties} onPointerDown={() => playPad(bank, i)} title={pads[i]?.cut.name ?? `Pad ${i + 1}`}>
            <span className="pat-sw" />
            {pads[i]?.cut.name ?? `Pad ${i + 1}`}
          </button>
        ))}
      </div>
      <div className="pat-scroll" ref={scroller}>
        <div className="pat-grid" style={{ width, '--cell': `${CELL}px`, '--bar': `${CELL * (BPB / STEP)}px`, '--beat': `${CELL / STEP}px` } as React.CSSProperties} onContextMenu={(e) => e.preventDefault()}>
          {rows.map((i) => (
            <div key={i} className="pat-row" onPointerDown={(e) => onRowDown(e, i)}>
              {p?.hits
                .filter((h) => h.pad === i)
                .map((h) => (
                  <span
                    key={h.id}
                    className="pat-hit"
                    style={{ left: h.beat * ppb, width: Math.max(CELL - 4, (h.length ?? 0) * ppb - 2), '--c': PAD_COLORS[i] } as React.CSSProperties}
                    onPointerDown={(e) => onHitDown(e, h)}
                    title="Drag to move · click to remove"
                  />
                ))}
            </div>
          ))}
          <div className="pat-head" ref={head} />
        </div>
      </div>
    </div>
  )
}
