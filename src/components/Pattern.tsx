import { useEffect, useMemo, useState } from 'react'
import { newBeat } from '../project/drums'
import { KIT_ID, PAD_COLORS, useStore, type Id } from '../store'
import * as pat from '../project/patterns'
import { isPreviewing, runningPatternId, togglePatternPlay } from '../audio/recorder'
import { stopPlaylist } from '../audio/transport'
import { PlayIcon, StopIcon } from '../ui/icons'
import { RecordControls } from './Record'
import { PATTERN_MIME } from './Playlist'
import { resolvePad } from '../project/sound'
import './Pattern.css'

const BPB = 4

/** Under the pads: record what you play as takes you drag into the playlist. The beat grid is extra. */
export function PatternStrip() {
  const kitOpen = useStore((s) => s.kitOpen)
  const songId = useStore((s) => s.songId)
  const bank: Id | null = kitOpen ? KIT_ID : songId
  // Beats are for drum kits (made in the app or uploaded).
  const isKit = useStore((s) => !!s.project.songs.find((x) => x.id === s.songId && (x.drums || x.sounds)))
  const project = useStore((s) => s.project)
  const patternId = useStore((s) => s.patternId)
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const set = useStore((s) => s.set)
  const selectedPad = useStore((s) => s.selectedPad)
  const mine = useMemo(() => project.patterns.filter((x) => x.bank === bank), [project.patterns, bank])
  const current = mine.find((x) => x.id === patternId) ?? mine[mine.length - 1]
  const [renaming, setRenaming] = useState<Id | null>(null)

  useEffect(() => {
    if (current && current.id !== patternId) set({ patternId: current.id })
  }, [current, patternId, set])

  if (!bank) return null
  const previewing = playing && !recording && isPreviewing() && runningPatternId() === current?.id

  const bars = (len: number) => (len > 0 ? `${+(len / BPB).toFixed(2)} bar${len === BPB ? '' : 's'}` : 'empty')

  return (
    <div className="pattern">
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
              tabIndex={0}
              aria-current={x.id === current?.id || undefined}
              aria-label={`${x.name}, ${bars(x.length)}`}
              className={`take ${x.id === current?.id ? 'on' : ''}`}
              style={{ '--c': x.color } as React.CSSProperties}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(PATTERN_MIME, x.id)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onClick={() => set(x.piano ? { patternId: x.id, piano: x.id } : { patternId: x.id, takeEditor: true })}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  e.stopPropagation()
                  set(x.piano ? { patternId: x.id, piano: x.id } : { patternId: x.id, takeEditor: true })
                } else if (e.key === 'F2') {
                  e.preventDefault()
                  setRenaming(x.id)
                }
              }}
              onDoubleClick={() => setRenaming(x.id)}
              title={`${x.name} · ${bars(x.length)} · click to ${x.piano ? 'open the piano' : 'edit'} · drag into the playlist · double-click to rename`}
            >
              <span className="take-name">{x.name}</span>
              <span className="take-hits" aria-hidden>
                {x.length > 0 &&
                  x.hits.map((h) => <i key={h.id} style={{ left: `${(h.beat / x.length) * 100}%`, top: `${x.piano ? Math.max(0, Math.min(90, 50 - (h.pitch ?? 0) * 3)) : ((h.pad % 4) / 4) * 100}%`, background: PAD_COLORS[h.pad] }} />)}
              </span>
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
      <div className="pat-bar">
        <RecordControls />
        <button
          className="btn icon"
          onClick={() => (previewing ? stopPlaylist() : togglePatternPlay(0, true))}
          disabled={!current || current.length <= 0 || recording}
          aria-label={previewing ? 'Stop' : 'Play take'}
          title={previewing ? 'Stop' : 'Play the selected take'}
        >
          {previewing ? <StopIcon /> : <PlayIcon />}
        </button>
        <button
          className="btn small"
          onClick={() => {
            const st = useStore.getState()
            const filled = Array.from({ length: 16 }, (_, i) => i).filter((i) => resolvePad(st.project, bank, i))
            const pad = selectedPad !== null && filled.includes(selectedPad) ? selectedPad : filled[0]
            if (pad !== undefined) pat.newPianoTake(bank, pad)
          }}
          disabled={recording}
          title="Piano: play the selected pad as notes and chords"
        >
          + Piano
        </button>
        {isKit && (
          <button className="btn small" onClick={() => newBeat(bank)} disabled={recording} title="A new beat: put the pads on steps">
            + Beat
          </button>
        )}
      </div>
    </div>
  )
}
