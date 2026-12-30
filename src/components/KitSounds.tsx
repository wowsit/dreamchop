import { useMemo, useState } from 'react'
import * as Tone from 'tone'
import { currentSong, useStore, type Id } from '../store'
import { getMaster, wake } from '../audio/engine'
import { SOUND_MIME, roleOfSound } from '../project/sampleKit'
import './KitSounds.css'

/** Hear one sound of an uploaded kit. */
let last: Tone.Player | null = null
async function preview(kitId: Id, start: number, end: number) {
  await wake()
  const media = useStore.getState().media[kitId]
  if (!media) return
  last?.stop()
  const p = new Tone.Player(new Tone.ToneAudioBuffer(media.buffer)).connect(getMaster().input)
  p.onstop = () => p.dispose()
  p.start(Tone.now(), start, end - start)
  last = p
}

const ROLE_FILTERS = [
  { k: '', l: 'All' },
  { k: 'kick', l: 'Kicks' },
  { k: 'snare', l: 'Snares' },
  { k: 'clap', l: 'Claps' },
  { k: 'hat', l: 'Hats' },
  { k: '808', l: '808s' },
  { k: 'perc', l: 'Perc' },
  { k: 'other', l: 'Other' },
]

/**
 * The sounds of an uploaded drum kit, to drag onto pads. Shown under the pads of that kit, and on
 * the Kit (with every uploaded kit to choose from).
 */
/** Every drum sound of your kits, for the Library window: pick a kit, filter, drag or click a sound. */
export function KitSounds() {
  const kitOpen = useStore((s) => s.kitOpen)
  const song = useStore((s) => currentSong(s))
  const songs = useStore((s) => s.project.songs)
  const kits = useMemo(() => songs.filter((x) => x.sounds?.length), [songs])
  const [chosen, setChosen] = useState<Id | null>(null)
  const [filter, setFilter] = useState('')
  const [q, setQ] = useState('')
  const kit = kits.find((k) => k.id === chosen) ?? (song?.sounds?.length && !kitOpen ? song : kits[0])
  if (!kit?.sounds) return null
  const shown = kit.sounds
    .map((s, i) => ({ ...s, i, role: roleOfSound(s) }))
    .filter((s) => {
      if (q && !s.name.toLowerCase().includes(q.toLowerCase())) return false
      if (!filter) return true
      if (filter === 'other') return !s.role || ['tom', 'rim', 'crash'].includes(s.role)
      if (filter === 'hat') return s.role === 'hat' || s.role === 'openhat'
      return s.role === filter
    })
  return (
    <div className="kit-sounds">
      <div className="kit-sounds-bar">
        {kits.length > 1 ? (
          <select value={kit.id} onChange={(e) => setChosen(e.target.value)} aria-label="Drum kit">
            {kits.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        ) : (
          <strong>{kit.name}</strong>
        )}
        <span className="muted mono">{kit.sounds.length}</span>
        <div className="seg">
          {ROLE_FILTERS.map((f) => (
            <button key={f.k} className={`ks-chip ${filter === f.k ? 'on' : ''}`} onClick={() => setFilter(f.k)}>
              {f.l}
            </button>
          ))}
        </div>
        <input className="kit-sounds-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search sounds" title="Search sounds" />
      </div>
      <div className="kit-sounds-list">
        {shown.map((s) => (
          <div
            key={s.i}
            className="kit-sound"
            draggable
            role="button"
            tabIndex={0}
            title={`${s.group ? `${s.group} / ` : ''}${s.name} · drag onto a pad`}
            onClick={() => preview(kit.id, s.start, s.end)}
            onKeyDown={(e) => e.key === 'Enter' && preview(kit.id, s.start, s.end)}
            onDragStart={(e) => {
              e.dataTransfer.setData(SOUND_MIME, JSON.stringify({ kitId: kit.id, index: s.i }))
              e.dataTransfer.effectAllowed = 'copy'
              preview(kit.id, s.start, s.end)
            }}
          >
            <i data-role={s.role ?? 'other'} />
            <span className="kit-sound-name">{s.name}</span>
            {s.group && <span className="kit-sound-group">{s.group}</span>}
            <span className="kit-sound-len">{(s.end - s.start).toFixed(1)}s</span>
          </div>
        ))}
      </div>
    </div>
  )
}
