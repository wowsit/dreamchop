import { useEffect, useRef, useState } from 'react'
import { PAD_COLORS, PAD_STRIPS, useStore, type Id, type Pattern, type SeqCell } from '../store'
import { bankPads } from '../project/sound'
import { applyStyle, bankRoles, bankRows, addDrumSound, addRow, applyMyBeat, deleteMyBeat, myBeats, saveMyBeat, bassLine, BASS_LINES, newBeat, removeRow, newDrumKit, setSeq, vary } from '../project/drums'
import { NOTE_NAMES } from '../project/notes'
import { DRUM_KINDS, type DrumKind } from '../audio/drumSynth'
import { SOUND_MIME, soundToPad } from '../project/sampleKit'
import { DRUM_PRESETS, PRESET_LIST } from '../project/drumPresets'
import * as Tone from 'tone'
import { hit, playHit, prepareHits } from '../audio/engine'
import { isPreviewing, patternPosition, runningPatternId, togglePatternPlay } from '../audio/recorder'
import { stopPlaylist } from '../audio/transport'
import { PlayIcon, StopIcon } from '../ui/icons'
import { Knob } from './Knob'
import { Icon } from '../ui/icons'
import './BeatEditor.css'

const RES_LABEL: Record<number, string> = { 4: '1/16', 3: 'Triplets', 8: '1/32' }

/**
 * The step sequencer: one row per pad, one box per step. Click a box to turn it on (drag along the
 * row to paint), drag up / down on a box for how loud, right click for a roll.
 */
export function BeatEditor({ p, bank }: { p: Pattern; bank: Id }) {
  const seq = p.seq!
  const project = useStore((s) => s.project)
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const along = useStore((s) => s.options.teAlong)
  const [more, setMore] = useState(false)
  const [saved, setSaved] = useState(myBeats)
  const od = useStore((s) => s.options.overdrive)
  const headRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const pads = bankPads(project, bank)
  const bassPad = bankRoles(bank).get('808')
  const kitSong = project.songs.find((x) => x.id === bank)
  // The 808's own note (its key), so step notes can show as note names.
  const bassRoot = bassPad !== undefined ? kitSong?.drums?.[bassPad]?.p.note : undefined
  const noteName = (n: number) => (bassRoot === undefined ? (n > 0 ? `+${n}` : String(n)) : NOTE_NAMES[(((bassRoot + n) % 12) + 12) % 12])
  const n = seq.bars * 4 * seq.res
  const previewing = playing && !recording && isPreviewing() && runningPatternId() === p.id

  // New pads on the bank get a row too.
  useEffect(() => {
    const have = new Set(seq.rows.map((r) => r.pad))
    const missing = bankRows(bank).filter((x) => !have.has(x) && !seq.hidden?.includes(x))
    const gone = seq.rows.filter((r) => !pads[r.pad])
    if (missing.length || gone.some((r) => r.steps.every((c) => !c)))
      setSeq(p.id, (s) => {
        s.rows = s.rows.filter((r) => pads[r.pad] || r.steps.some((c) => c))
        for (const pad of missing) s.rows.push({ pad, steps: Array(n).fill(null) })
        s.rows.sort((a, b) => a.pad - b.pad)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bank, p.id, pads.map((x) => !!x).join()])

  // The step that is playing now.
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const el = headRef.current
      const g = gridRef.current
      if (el && g) {
        const pos = runningPatternId() === p.id ? patternPosition() : null
        el.style.display = pos === null ? 'none' : ''
        if (pos !== null) {
          const step = Math.floor((((pos % p.length) + p.length) % p.length) * seq.res)
          const cell = g.querySelector<HTMLElement>(`[data-step="${step}"]`)
          if (cell) el.style.transform = `translateX(${cell.offsetLeft}px)`
          el.style.width = `${cell?.offsetWidth ?? 0}px`
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [p.id, p.length, seq.res])

  const setCell = (pad: number, i: number, c: SeqCell | null, key?: string) =>
    setSeq(
      p.id,
      (s) => {
        const row = s.rows.find((r) => r.pad === pad)
        if (row) row.steps[i] = c
      },
      key,
    )

  function onCellDown(e: React.PointerEvent, pad: number, i: number) {
    if (e.button !== 0) return
    e.preventDefault()
    const c = seq.rows.find((r) => r.pad === pad)?.steps[i] ?? null
    const key = `beat-${p.id}-${Date.now()}`
    if (!c) {
      // Paint along the row.
      setCell(pad, i, { v: 0.8 }, key)
      hit(bank, pad)
      const done = new Set([i])
      const move = (ev: PointerEvent) => {
        const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('.beat-cell')
        if (!el || Number(el.dataset.pad) !== pad) return
        const j = Number(el.dataset.step)
        if (done.has(j)) return
        done.add(j)
        const cur = useStore.getState().project.patterns.find((x) => x.id === p.id)?.seq?.rows.find((r) => r.pad === pad)?.steps[j]
        if (!cur) setCell(pad, j, { v: 0.8 }, key)
      }
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        useStore.getState().endGesture()
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      return
    }
    // On: drag up / down for how loud; a click without moving turns it off.
    const y0 = e.clientY
    const v0 = c.v
    let moved = false
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientY - y0) < 3 && !moved) return
      moved = true
      const v = Math.max(0.05, Math.min(1, v0 + (y0 - ev.clientY) / 80))
      setCell(pad, i, { ...c, v: Math.round(v * 100) / 100 }, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      useStore.getState().endGesture()
      if (!moved) setCell(pad, i, null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // Mouse wheel on an 808 step: its note. A real listener, so the page doesn't scroll too.
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {})
  wheelRef.current = (e: WheelEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.beat-cell')
    if (!el || bassPad === undefined || Number(el.dataset.pad) !== bassPad) return
    const i = Number(el.dataset.step)
    const c = seq.rows.find((r) => r.pad === bassPad)?.steps[i]
    if (!c) return
    e.preventDefault()
    onCellWheel(e, bassPad, i, c)
  }
  useEffect(() => {
    const g = gridRef.current
    if (!g) return
    const on = (e: WheelEvent) => wheelRef.current(e)
    g.addEventListener('wheel', on, { passive: false })
    return () => g.removeEventListener('wheel', on)
  }, [])

  function onCellWheel(e: WheelEvent, pad: number, i: number, c: SeqCell) {
    const d = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 12 : 1)
    const n = Math.max(-24, Math.min(24, (c.n ?? 0) + d))
    setCell(pad, i, { ...c, n: n || undefined }, `note-${p.id}-${pad}-${i}`)
    const h = { id: 'preview', pad, beat: 0, pitch: n || undefined }
    prepareHits(bank, [h]).then(() => playHit(bank, h, Tone.now() + 0.01, 1.5))
  }

  function onCellMenu(e: React.MouseEvent, pad: number, i: number) {
    e.preventDefault()
    const c = seq.rows.find((r) => r.pad === pad)?.steps[i] ?? null
    const r = c?.r ?? 1
    const next = r >= 4 ? 1 : r + 1
    setCell(pad, i, { v: c?.v ?? 0.7, r: next > 1 ? next : undefined })
  }

  function chooseStyle(style: string) {
    if (!style) return
    if (style.startsWith('my:')) return applyMyBeat(p.id, style.slice(3))
    const song = project.songs.find((x) => x.id === bank)
    // A bank without drum parts gets a new drum kit in that style.
    if (!song?.drums && bankRoles(bank).size === 0) return newBeat(newDrumKit(style), style)
    applyStyle(p.id, style)
  }

  return (
    <section className="panel beat-editor" onPointerDown={(e) => e.stopPropagation()}>
      <div className="beat-bar">
        <button
          className="icon-btn"
          onClick={() => (previewing ? stopPlaylist() : togglePatternPlay(0, !along))}
          disabled={recording}
          aria-label={previewing ? 'Stop' : 'Play beat'}
          title={previewing ? 'Stop (Space)' : 'Play the beat (Space)'}
        >
          {previewing ? <StopIcon /> : <PlayIcon />}
        </button>
        <b className="beat-name">{p.name}</b>
        <select className="beat-style" value={seq.style ?? ''} onChange={(e) => chooseStyle(e.target.value)} aria-label="Style" title="Start from a style: its pattern (and on a DreamChop drum kit, its sounds)">
          <option value="">Style…</option>
          {saved.length > 0 && (
            <optgroup label="My beats">
              {saved.map((b) => (
                <option key={b.name} value={`my:${b.name}`}>
                  {b.name}
                </option>
              ))}
            </optgroup>
          )}
          {[...new Set(PRESET_LIST.map((x) => x.group))].map((g) => (
            <optgroup key={g} label={g}>
              {PRESET_LIST.filter((x) => x.group === g).map((x) => (
                <option key={x.key} value={x.key}>
                  {x.name} · {x.bpm}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {seq.style && DRUM_PRESETS[seq.style] && DRUM_PRESETS[seq.style].bpm !== project.bpm && (
          <button className="btn small" onClick={() => useStore.getState().update((x) => void (x.bpm = DRUM_PRESETS[seq.style!].bpm))} title="Set the project to the tempo this style is made for">
            {DRUM_PRESETS[seq.style].bpm} BPM
          </button>
        )}
        {bassPad !== undefined && (
          <select
            className="beat-808"
            value=""
            title="Write an 808 line (turn the mouse wheel on an 808 step to change its note)"
            onChange={(e) => e.target.value && bassLine(p.id, e.target.value)}
          >
            <option value="">808 ▾</option>
            {Object.entries(BASS_LINES).map(([k, b]) => (
              <option key={k} value={k} title={b.tip}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <button
          className="btn small beat-ico"
          title="Save this beat (it shows under My beats in the style list, for any kit). Right-click: delete a saved beat with that name"
          onClick={() => {
            const name = window.prompt('Name', p.name)?.trim()
            if (!name) return
            saveMyBeat(p.id, name)
            setSaved(myBeats())
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            const name = window.prompt('Delete saved beat', saved.at(-1)?.name ?? '')?.trim()
            if (!name) return
            deleteMyBeat(name)
            setSaved(myBeats())
          }}
          aria-label="Save beat"
        >
          <Icon d="M3 2.5h8l2.5 2.5v8.5h-11zM5.5 2.5v3.5h5v-3.5M5 13.5v-4h6v4" />
        </button>
        <button className="btn small beat-ico" onClick={() => vary(p.id)} title="Make a variation" aria-label="Make a variation">
          <Icon d="M3 2.5h10v11H3zM6 6h.01M10 6h.01M8 8h.01M6 10h.01M10 10h.01" />
        </button>
        <div className="beat-knobs">
          <Knob
            label="Swing"
            size={30}
            min={0}
            max={od ? 3 : 1}
            step={0.01}
            def={0}
            value={seq.swing}
            title="Swing: every second step a little later"
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setSeq(p.id, (s) => void (s.swing = v), `swing-${p.id}`)}
            onCommit={() => useStore.getState().endGesture()}
          />
          <Knob
            label="Humanize"
            size={30}
            min={0}
            max={od ? 3 : 1}
            step={0.01}
            def={0}
            value={seq.human}
            title="Humanize: small random timing and volume changes, like a person playing"
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setSeq(p.id, (s) => void (s.human = v), `human-${p.id}`)}
            onCommit={() => useStore.getState().endGesture()}
          />
        </div>
        <div className="segmented small" aria-label="Bars" title="How many bars the beat is">
          {[1, 2, 4].map((b) => (
            <button key={b} className={seq.bars === b ? 'on' : ''} onClick={() => setSeq(p.id, (s) => void (s.bars = b))}>
              {b}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <button className={`btn small beat-ico ${more ? 'chosen' : ''}`} onClick={() => setMore(!more)} aria-pressed={more} title="Settings" aria-label="Settings">
          <Icon d="M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
        </button>
        <button className="btn small" onClick={() => useStore.setState({ takeEditor: false })}>
          Close
        </button>
      </div>
      {more && (
        <div className="beat-more">
          <div className="segmented small" aria-label="Steps" title="How fine the steps are">
            {[4, 3, 8].map((r) => (
              <button
                key={r}
                className={seq.res === r ? 'on' : ''}
                onClick={() =>
                  setSeq(p.id, (s) => {
                    // Keep every step where it was in time.
                    const len = s.bars * 4 * r
                    for (const row of s.rows) {
                      const out: (SeqCell | null)[] = Array(len).fill(null)
                      row.steps.forEach((c, i) => {
                        if (!c) return
                        const j = Math.round((i / s.res) * r)
                        if (j < len && !out[j]) out[j] = c
                      })
                      row.steps = out
                    }
                    s.res = r
                  })
                }
              >
                {RES_LABEL[r]}
              </button>
            ))}
          </div>
          <label className="check" title="Hear the playlist while the beat plays">
            <input type="checkbox" checked={along} onChange={(e) => useStore.getState().setOption({ teAlong: e.target.checked })} />
            Play along
          </label>
          <button className="btn small" onClick={() => setSeq(p.id, (s) => s.rows.forEach((r) => r.steps.fill(null)))}>
            Clear
          </button>
        </div>
      )}

      <div className="beat-scroll">
        <div
          className="beat-grid"
          ref={gridRef}
          style={{ '--n': n } as React.CSSProperties}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(SOUND_MIME) || e.dataTransfer.types.includes('application/x-dreamchop-pad')) {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
            }
          }}
          onDrop={(e) => {
            // A pad or a kit sound dropped here gets its own row.
            const snd = e.dataTransfer.getData(SOUND_MIME)
            const pd = e.dataTransfer.getData('application/x-dreamchop-pad')
            e.preventDefault()
            if (snd) {
              const d = JSON.parse(snd) as { kitId: string; index: number }
              const pads0 = useStore.getState().project.songs.find((x) => x.id === bank)?.pads ?? useStore.getState().project.kit.pads
              const free = pads0.findIndex((c) => !c)
              if (free >= 0 && soundToPad(d.kitId, d.index, bank, free)) addRow(p.id, free)
            } else if (pd) {
              const d = JSON.parse(pd) as { songId: string; pad: number }
              if (d.songId === bank) addRow(p.id, d.pad)
            }
          }}
        >
          <div className="beat-head" ref={headRef} aria-hidden />
          {seq.rows.map((row) => {
            const cut = pads[row.pad]?.cut
            return (
              <div className="beat-row" key={row.pad} style={{ '--c': PAD_COLORS[row.pad], '--s': PAD_STRIPS[row.pad] } as React.CSSProperties}>
                <button
                  className="beat-label"
                  onClick={() => {
                    hit(bank, row.pad)
                    useStore.getState().set({ selectedPad: row.pad })
                  }}
                  title="Hear it and change its sound"
                >
                  <i />
                  <span>{cut?.name ?? `Pad ${row.pad + 1}`}</span>
                  <b className="beat-x" role="button" title="Remove this row" onClick={(e) => (e.stopPropagation(), removeRow(p.id, row.pad))}>
                    ×
                  </b>
                </button>
                {row.steps.map((c, i) => (
                  <div
                    key={i}
                    className={`beat-cell ${c ? 'on' : ''} ${i % seq.res === 0 ? 'beat' : ''} ${i % (seq.res * 4) === 0 ? 'bar' : ''}`}
                    data-pad={row.pad}
                    data-step={i}
                    style={c ? ({ '--v': c.v } as React.CSSProperties) : undefined}
                    onPointerDown={(e) => onCellDown(e, row.pad, i)}
                    onContextMenu={(e) => onCellMenu(e, row.pad, i)}
                    title={row.pad === bassPad && c ? `Note ${noteName(c.n ?? 0)} (mouse wheel: change, Shift: octave)` : undefined}
                  >
                    {c?.r && c.r > 1 && <span className="beat-roll">{'•'.repeat(c.r)}</span>}
                    {row.pad === bassPad && c && <span className="beat-note">{noteName(c.n ?? 0)}</span>}
                  </div>
                ))}
              </div>
            )
          })}
          {kitSong?.drums && (
            <select className="beat-add" value="" onChange={(e) => e.target.value && addDrumSound(p.id, e.target.value as DrumKind)} title="Add another drum sound with its own row">
              <option value="">+ Sound</option>
              {Object.entries(DRUM_KINDS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    </section>
  )
}
