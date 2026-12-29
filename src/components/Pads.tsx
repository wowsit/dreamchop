import { useEffect, useState } from 'react'
import { recordPress, recordRelease } from '../audio/recorder'
import { NUMPAD_ORDER, PAD_COLORS, currentSong, padCount, padKeyLabel, usePadChops, useMedia, useSong, useStore } from '../store'
import { hit, onHit, padKey, release } from '../audio/engine'
import { padSound } from '../project/sound'
import { download, wavBlob } from '../audio/render'
import { renderForExport } from '../audio/renderSound'
import { SoundEditor } from './SoundEditor'

/** A pad with a sound plays it. In pick mode an empty pad opens the song view to choose its part. */
export function pressPad(i: number) {
  const st = useStore.getState()
  const song = currentSong(st)
  if (!song || i >= padCount(st.options.layout)) return
  if (!song.pads[i]) {
    if (st.options.chopStyle === 'pick') st.set({ picking: i, selectedPad: i })
    return
  }
  hit(song.id, i)
  recordPress(song.id, i)
  st.set({ selectedPad: i, editing: { level: 'cut', pad: i } })
}
export function releasePad(i: number) {
  const song = currentSong(useStore.getState())
  if (!song) return
  release(song.id, i)
  recordRelease(song.id, i)
}

export function Pads() {
  const chops = usePadChops()
  const song = useSong()
  const selected = useStore((s) => s.selectedPad)
  const layout = useStore((s) => s.options.layout)
  const pick = useStore((s) => s.options.chopStyle === 'pick')
  const order = layout === 'numpad' ? NUMPAD_ORDER : Array.from({ length: padCount(layout) }, (_, i) => i)
  const [flash, setFlash] = useState<Record<string, boolean>>({})

  useEffect(
    () =>
      onHit((key) => {
        setFlash((f) => ({ ...f, [key]: true }))
        setTimeout(() => setFlash((f) => ({ ...f, [key]: false })), 110)
      }),
    [],
  )
  if (!song) return null

  return (
    <div className={`pads ${layout}`}>
      {order.map((i) => {
        const cut = chops[i]
        const has = !!cut
        return (
          // A div, not a <button>: Firefox never starts a drag on a button.
          <div
            key={i}
            role="button"
            tabIndex={!has && !pick ? -1 : 0}
            aria-disabled={!has && !pick}
            className={`pad ${has ? '' : 'empty'} ${!has && !pick ? 'off' : ''} ${flash[padKey(song.id, i)] ? 'hit' : ''} ${selected === i ? 'sel' : ''}`}
            style={{ '--c': PAD_COLORS[i] } as React.CSSProperties}
            draggable={has}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && (has || pick)) {
                e.preventDefault()
                e.stopPropagation()
                pressPad(i)
              }
            }}
            onKeyUp={(e) => (e.key === 'Enter' || e.key === ' ') && releasePad(i)}
            onDragStart={(e) => {
              // Drag a pad onto the playlist to place it.
              e.dataTransfer.setData('application/x-dreamchop-pad', JSON.stringify({ songId: song.id, pad: i }))
              e.dataTransfer.effectAllowed = 'copy'
            }}
            onPointerDown={(e) => e.button === 0 && (has || pick) && pressPad(i)}
            onPointerUp={() => releasePad(i)}
            title={cut?.name}
          >
            <span className="pad-n">{i + 1}</span>
            {cut?.name && <span className="pad-name">{cut.name}</span>}
            {!has && pick && <span className="pad-plus">+</span>}
            <span className="pad-k">{padKeyLabel(layout, i)}</span>
          </div>
        )
      })}
    </div>
  )
}

/** Right of the pads: the selected pad's sound (or the song's sound). */
export function PadInspector() {
  const i = useStore((s) => s.selectedPad)
  const editing = useStore((s) => s.editing)
  const song = useSong()
  const media = useMedia()
  const pick = useStore((s) => s.options.chopStyle === 'pick')
  const { update, set, setPad } = useStore.getState()
  const cut = i === null || !song ? null : song.pads[i]

  if (!song) return null
  if (editing?.level === 'song') {
    return (
      <div className="inspector">
        <SoundEditor level="song" />
      </div>
    )
  }
  if (i === null || !cut) {
    return (
      <div className="inspector empty-state">
        <button className="btn ghost" onClick={() => set({ editing: { level: 'song' } })} title="Change how every pad from this song sounds">
          Song sound
        </button>
      </div>
    )
  }

  return (
    <div className="inspector">
      <div className="insp-head">
        <span className="swatch" style={{ background: PAD_COLORS[i] }} />
        <input
          className="name-input"
          value={cut.name ?? ''}
          placeholder={`Pad ${i + 1}`}
          onChange={(e) =>
            update((p) => {
              const c = p.songs.find((s) => s.id === song.id)?.pads[i]
              if (c) c.name = e.target.value || undefined
            }, `name-${song.id}-${i}`)
          }
        />
        <span className="muted mono">{(cut.end - cut.start).toFixed(2)}s</span>
      </div>

      <SoundEditor level="cut" pad={i} />

      <div className="insp-actions">
        {pick && (
          <button className="btn" onClick={() => set({ picking: i })}>
            Change part
          </button>
        )}
        <button
          className="btn ghost"
          onClick={() =>
            media &&
            renderForExport(media.buffer, cut, padSound(song, i), song.bpm, useStore.getState().project.bpm).then((b) =>
              download(wavBlob(b), `${song.name} - ${cut.name ?? `pad ${i + 1}`}.wav`),
            )
          }
        >
          Save chop
        </button>
        {pick && (
          <button
            className="btn ghost"
            onClick={() => {
              setPad(i, null)
              set({ selectedPad: null, editing: null })
            }}
          >
            Clear pad
          </button>
        )}
      </div>
    </div>
  )
}
