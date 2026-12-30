import { useEffect, useMemo, useState } from 'react'
import { KIT_ID, NUMPAD_ORDER, PAD_COLORS, padCount, useStore, type Id } from '../store'
import { resolvePad } from '../project/sound'
import * as pat from '../project/patterns'
import { hit } from '../audio/engine'
import { SoundEditor } from './SoundEditor'
import './Kit.css'

/** Right of the Kit's pads: where the selected pad comes from, linked or not, and its sound. */
export function KitInspector() {
  const i = useStore((s) => s.selectedPad)
  const project = useStore((s) => s.project)
  const kp = i === null ? null : project.kit.pads[i]
  const r = i === null ? null : resolvePad(project, KIT_ID, i)
  const set = useStore((s) => s.set)

  if (i === null || !kp) return <div className="inspector empty-state" />
  const src = project.songs.find((s) => s.id === kp.songId)
  return (
    <div className="inspector">
      <div className="insp-head">
        <span className="swatch" style={{ background: PAD_COLORS[i] }} />
        <b className="kit-name">{r?.cut.name ?? `Pad ${kp.pad + 1}`}</b>
        <span className="muted mono">{r ? `${(r.cut.end - r.cut.start).toFixed(2)}s` : ''}</span>
      </div>
      <div className="kit-src">
        <span className="kit-dot" style={{ background: src?.color }} />
        <span className="kit-src-name" title={src?.name}>
          {src ? `${src.name.split(' - ')[0]} · pad ${kp.pad + 1}` : 'Song removed'}
        </span>
      </div>
      <label className="kit-link" title="Linked: changes here change the song's pad too, and the other way round. Unlinked: this pad is its own copy.">
        <input type="checkbox" checked={kp.linked} onChange={() => pat.setKitLinked(i, !kp.linked)} />
        <span>Linked to the song's pad</span>
      </label>
      {kp.linked ? <SoundEditor level="cut" pad={kp.pad} songId={kp.songId} /> : <SoundEditor level="cut" pad={i} songId={KIT_ID} />}
      <div className="insp-actions">
        <button className="btn" onClick={() => set({ kitPick: i })}>
          Change pad
        </button>
        <button
          className="btn ghost"
          onClick={() => {
            pat.clearKitPad(i)
            set({ selectedPad: null })
          }}
        >
          Remove
        </button>
      </div>
    </div>
  )
}

/** Choose a pad from any song for a Kit pad. */
export function KitChooser() {
  const slot = useStore((s) => s.kitPick)
  const songs = useStore((s) => s.project.songs)
  const layout = useStore((s) => s.options.layout)
  const set = useStore((s) => s.set)
  const withPads = useMemo(() => songs.filter((s) => s.pads.some(Boolean)), [songs])
  const [songId, setSongId] = useState<Id | null>(null)
  const song = withPads.find((s) => s.id === songId) ?? withPads[0]

  useEffect(() => {
    if (slot === null) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      set({ kitPick: null })
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [slot, set])

  if (slot === null) return null
  return (
    <div className="kit-overlay" onPointerDown={(e) => e.target === e.currentTarget && set({ kitPick: null })}>
      <div className="kit-chooser" role="dialog" aria-label={`Choose a sound for Kit pad ${slot + 1}`}>
        <div className="kit-chooser-head">
          <b>Kit pad {slot + 1}</b>
          <button className="icon-btn kit-close" onClick={() => set({ kitPick: null })} aria-label="Close" title="Close">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
            </svg>
          </button>
        </div>
        {withPads.length === 0 ? (
          <p className="muted">Chop a song first.</p>
        ) : (
          <>
            <div className="kit-songs">
              {withPads.map((s) => (
                <button key={s.id} className={`song-tab ${s.id === song?.id ? 'on' : ''}`} onClick={() => setSongId(s.id)} style={{ '--c': s.color } as React.CSSProperties}>
                  <span className="dot" />
                  <span className="song-tab-name">{s.name}</span>
                </button>
              ))}
            </div>
            <div className={`kit-grid ${layout}`}>
              {(layout === 'numpad' ? NUMPAD_ORDER : Array.from({ length: padCount(layout) }, (_, i) => i)).map((i) => ({ c: song?.pads[i], i })).map(({ c, i }) => song && (
                <button
                  key={i}
                  className={`kit-cell ${c ? '' : 'empty'}`}
                  disabled={!c}
                  style={{ '--c': PAD_COLORS[i] } as React.CSSProperties}
                  onMouseEnter={() => c && hit(song.id, i)}
                  onClick={() => {
                    pat.setKitPad(slot, song.id, i)
                    set({ kitPick: null, selectedPad: slot })
                  }}
                  title={c ? 'Hover to hear, click to use' : undefined}
                >
                  <span className="pad-n">{i + 1}</span>
                  {c?.name && <span className="pad-name">{c.name}</span>}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
