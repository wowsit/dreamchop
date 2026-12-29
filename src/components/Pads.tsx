import { useEffect, useMemo, useState } from 'react'
import { DrumAdd, DrumDesigner } from './DrumDesigner'
import { setDrum } from '../project/drums'
import { copyPad } from '../project/pads'
import { SOUND_MIME, soundToPad } from '../project/sampleKit'
import { recordPress, recordRelease } from '../audio/recorder'
import { KIT_ID, NUMPAD_ORDER, PAD_COLORS, currentSong, padCount, padKeyLabel, usePadChops, useMedia, useSong, useStore } from '../store'
import { hit, onHit, padKey, release } from '../audio/engine'
import { bankPads, padSound, resolvePad } from '../project/sound'
import { download, wavBlob } from '../audio/render'
import { renderForExport } from '../audio/renderSound'
import { SoundEditor } from './SoundEditor'

/** A pad with a sound plays it. In pick mode an empty pad opens the song view to choose its part. */
export function pressPad(i: number) {
  const st = useStore.getState()
  if (i >= padCount(st.options.layout)) return
  if (st.kitOpen) {
    if (!st.project.kit.pads[i] || !resolvePad(st.project, KIT_ID, i)) return st.set({ kitPick: i, selectedPad: i })
    hit(KIT_ID, i)
    recordPress(KIT_ID, i)
    return st.set({ selectedPad: i })
  }
  const song = currentSong(st)
  if (!song) return
  if (!song.pads[i]) {
    if (song.drums) return st.set({ selectedPad: i, editing: null })
    if (st.options.chopStyle === 'pick') st.set({ picking: i, selectedPad: i })
    return
  }
  hit(song.id, i)
  recordPress(song.id, i)
  st.set({ selectedPad: i, editing: { level: 'cut', pad: i } })
}
export function releasePad(i: number) {
  const st = useStore.getState()
  // Recording with "hold for length": letting go stops the sound, so you hear what gets recorded.
  const force = st.recording && st.options.recHold
  if (st.kitOpen) {
    release(KIT_ID, i, force)
    return recordRelease(KIT_ID, i)
  }
  const song = currentSong(st)
  if (!song) return
  release(song.id, i, force)
  recordRelease(song.id, i)
}

export function Pads() {
  const songChops = usePadChops()
  const song = useSong()
  const kitOpen = useStore((s) => s.kitOpen)
  const project = useStore((s) => s.project)
  const bank = kitOpen ? KIT_ID : song?.id
  const kitPads = useMemo(() => (kitOpen ? bankPads(project, KIT_ID) : []), [kitOpen, project])
  const chops = kitOpen ? kitPads.map((x) => x?.cut ?? null) : songChops
  const selected = useStore((s) => s.selectedPad)
  const layout = useStore((s) => s.options.layout)
  const pickMode = useStore((s) => s.options.chopStyle === 'pick')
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
  if (!bank) return null
  const pick = pickMode || kitOpen || !!song?.drums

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
            className={`pad ${has ? '' : 'empty'} ${!has && !pick ? 'off' : ''} ${flash[padKey(bank, i)] ? 'hit' : ''} ${selected === i ? 'sel' : ''}`}
            style={{ '--c': PAD_COLORS[i] } as React.CSSProperties}
            draggable={has}
            data-pad={i}
            onDragOver={(e) => {
              // A drum sound from a kit's sound list: onto any pad (replaces what's there).
              if (e.dataTransfer.types.includes(SOUND_MIME)) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                e.currentTarget.classList.add('drop')
                return
              }
              // Drop a pad on an empty pad: a copy.
              if (has || !e.dataTransfer.types.includes('application/x-dreamchop-pad')) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
              e.currentTarget.classList.add('drop')
            }}
            onDragLeave={(e) => e.currentTarget.classList.remove('drop')}
            onDrop={(e) => {
              e.currentTarget.classList.remove('drop')
              const snd = e.dataTransfer.getData(SOUND_MIME)
              if (snd) {
                e.preventDefault()
                const d = JSON.parse(snd) as { kitId: string; index: number }
                if (soundToPad(d.kitId, d.index, bank, i)) hit(bank, i)
                return
              }
              if (has) return
              try {
                const d = JSON.parse(e.dataTransfer.getData('application/x-dreamchop-pad')) as { songId: string; pad: number }
                if (d.songId === bank) copyPad(bank, d.pad, i)
              } catch {
                /* not a pad */
              }
            }}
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
              e.dataTransfer.setData('application/x-dreamchop-pad', JSON.stringify({ songId: bank, pad: i }))
              e.dataTransfer.effectAllowed = 'copy'
            }}
            onPointerDown={(e) => e.button === 0 && (has || pick) && pressPad(i)}
            onPointerUp={() => releasePad(i)}
            title={kitOpen && kitPads[i] ? `${cut?.name ?? `Pad ${(project.kit.pads[i]?.pad ?? 0) + 1}`} · from ${kitPads[i]!.song.name}` : cut?.name}
          >
            <span className="pad-n">{i + 1}</span>
            {cut?.name && <span className="pad-name">{cut.name}</span>}
            {kitOpen && kitPads[i] && (
              <span className="pad-from" style={{ '--sc': kitPads[i]!.song.color } as React.CSSProperties}>
                {project.kit.pads[i]?.linked ? '' : '◇ '}
                {kitPads[i]!.song.name.split(' - ')[0]}
              </span>
            )}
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
  if (i !== null && !cut && song.drums) {
    return (
      <div className="inspector">
        <DrumAdd songId={song.id} pad={i} />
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

      {song.drums?.[i] && <DrumDesigner songId={song.id} pad={i} voice={song.drums[i]!} />}
      <SoundEditor level="cut" pad={i} />

      <div className="insp-actions">
        {pick && !song.drums && (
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
        {(pick || song.drums) && (
          <button
            className="btn ghost"
            onClick={() => {
              if (song.drums) setDrum(song.id, i, null)
              else setPad(i, null)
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
