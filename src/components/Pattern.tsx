import { useEffect, useMemo, useRef, useState } from 'react'
import { KIT_ID, PAD_COLORS, useStore, type Hit, type Id } from '../store'
import { bankPads, combine, secondsToBeats, soundSeconds } from '../project/sound'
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

/** Under the pads: record what you play as takes you drag into the playlist. The beat grid is extra. */
export function PatternStrip() {
  const kitOpen = useStore((s) => s.kitOpen)
  const songId = useStore((s) => s.songId)
  const bank: Id | null = kitOpen ? KIT_ID : songId
  const project = useStore((s) => s.project)
  const patternId = useStore((s) => s.patternId)
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const showGrid = useStore((s) => s.options.beatGrid)
  const setOption = useStore((s) => s.setOption)
  const set = useStore((s) => s.set)
  const mine = useMemo(() => project.patterns.filter((x) => x.bank === bank), [project.patterns, bank])
  const current = mine.find((x) => x.id === patternId) ?? mine[mine.length - 1]
  const [renaming, setRenaming] = useState<Id | null>(null)

  useEffect(() => {
    if (current && current.id !== patternId) set({ patternId: current.id })
  }, [current, patternId, set])

  if (!bank) return null
  const previewing = playing && !recording && isPreviewing() && runningPatternId() === current?.id
  const bars = current ? Math.max(1, current.length / BPB) : 1

  return (
    <div className="pattern">
      <div className="pat-bar">
        <RecordControls />
        <button
          className="btn icon"
          onClick={() => (previewing ? stopPlaylist() : togglePatternPlay())}
          disabled={!current || current.length <= 0 || recording}
          aria-label={previewing ? 'Stop' : 'Play take'}
          title={previewing ? 'Stop' : 'Play the selected take'}
        >
          {previewing ? <StopIcon /> : <PlayIcon />}
        </button>
        <div className="takes" role="list" aria-label="Takes">
          {mine.map((x) =>
            renaming === x.id ? (
              <input
                key={x.id}
                className="pat-rename"
                autoFocus
                defaultValue={x.name}
                aria-label="Take name"
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => {
                  const v = e.currentTarget.value.trim()
                  if (v) pat.updatePattern(x.id, (y) => void (y.name = v))
                  setRenaming(null)
                }}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') setRenaming(null)
                }}
              />
            ) : (
              <div
                key={x.id}
                role="listitem"
                className={`take ${x.id === current?.id ? 'on' : ''}`}
                style={{ '--c': x.color } as React.CSSProperties}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(PATTERN_MIME, x.id)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
                onClick={() => set({ patternId: x.id })}
                onDoubleClick={() => setRenaming(x.id)}
                title="Drag into the playlist · double-click to rename"
              >
                <span className="take-name">{x.name}</span>
                <span className="take-hits" aria-hidden>
                  {x.length > 0 &&
                    x.hits.map((h) => <i key={h.id} style={{ left: `${(h.beat / x.length) * 100}%`, top: `${((h.pad % 4) / 4) * 100}%`, background: PAD_COLORS[h.pad] }} />)}
                </span>
                <span className="take-len mono">{x.length > 0 ? `${+(x.length / BPB).toFixed(2)} bar${x.length === BPB ? '' : 's'}` : '…'}</span>
                {x.id === current?.id && !recording && !showGrid && (
                  <button
                    className="take-edit"
                    title="Edit the hits of this take"
                    onClick={(e) => {
                      e.stopPropagation()
                      setOption({ beatGrid: true })
                    }}
                  >
                    Edit
                  </button>
                )}
                {x.id === current?.id && !recording && (
                  <button
                    className="take-x"
                    aria-label={`Delete ${x.name}`}
                    title="Delete this take (and its blocks in the playlist)"
                    onClick={(e) => {
                      e.stopPropagation()
                      pat.deletePattern(x.id)
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            ),
          )}
        </div>
        <button className={`btn ghost small grid-toggle ${showGrid ? 'on' : ''}`} onClick={() => setOption({ beatGrid: !showGrid })} aria-pressed={showGrid} title="Make drums step by step">
          ▦ Beat grid
        </button>
      </div>
      {showGrid && (
        <>
          <div className="pat-bar sub">
            <button className="btn ghost small" onClick={() => pat.newPattern(bank, 1, BPB, 'Beat')}>
              + New beat
            </button>
            {current && (
              <>
                <select
                  className="select pat-len"
                  value={bars}
                  aria-label="Length"
                  title="Length"
                  onChange={(e) => pat.updatePattern(current.id, (x) => void (x.length = Number(e.target.value) * BPB))}
                >
                  {[...new Set([1, 2, 4, 8, 16, bars])].sort((a, b) => a - b).map((b) => (
                    <option key={b} value={b}>
                      {+b.toFixed(2)} {b === 1 ? 'bar' : 'bars'}
                    </option>
                  ))}
                </select>
                <button className="btn ghost small" onClick={() => pat.duplicatePattern(current.id)} title="Copy it to make a variation">
                  Copy
                </button>
              </>
            )}
          </div>
          <PatternGrid bank={bank} patternId={current?.id ?? null} bars={bars} />
        </>
      )}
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
      const g = ev.altKey ? 0.01 : grid > 0 ? grid : STEP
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

  /** How long each pad's sound lasts, in beats. */
  const soundBeats = (pad: number) => {
    const rp = pads[pad]
    if (!rp) return 1
    return secondsToBeats(soundSeconds(rp.cut.end - rp.cut.start, combine(...rp.patches), rp.song.bpm, project.bpm), project.bpm)
  }
  /** What a hit really plays: its own length, the sound's length, or until the same pad hits again. */
  function heard(h: Hit) {
    const next = p?.hits.filter((x) => x.pad === h.pad && x.beat > h.beat + 1e-6).map((x) => x.beat)[0]
    const wrap = p && !next ? (p.hits.find((x) => x.pad === h.pad)?.beat ?? 0) + p.length : undefined
    return Math.min(h.length ?? Infinity, soundBeats(h.pad), (next ?? wrap ?? Infinity) - h.beat)
  }

  /** Drag the right edge of a hit: how long it plays. Alt = no snapping. */
  function onEdgeDown(e: React.PointerEvent, h: Hit) {
    e.stopPropagation()
    e.preventDefault()
    if (!patternId || e.button !== 0) return
    const x0 = e.clientX
    const l0 = heard(h)
    const max = soundBeats(h.pad)
    const key = `hit-len-${h.id}-${Date.now()}`
    const move = (ev: PointerEvent) => {
      const g = ev.altKey ? 0.01 : grid > 0 ? grid / 2 : STEP / 2
      const nl = Math.max(0.05, Math.min(max, Math.round((l0 + (ev.clientX - x0) / ppb) / g) * g))
      pat.setHit(patternId, h.id, { length: nl }, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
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
                    style={{ left: h.beat * ppb, width: Math.max(8, heard(h) * ppb - 2), '--c': PAD_COLORS[i] } as React.CSSProperties}
                    onPointerDown={(e) => onHitDown(e, h)}
                    title="Drag to move · click or right-click to remove · drag the right edge to change how long it plays"
                  >
                    <span className="pat-edge" onPointerDown={(e) => onEdgeDown(e, h)} />
                  </span>
                ))}
            </div>
          ))}
          <div className="pat-head" ref={head} />
        </div>
      </div>
    </div>
  )
}
