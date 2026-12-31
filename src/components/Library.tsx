import { fileTypes } from '../platform/files'
import { useEffect, useRef, useState } from 'react'
import { droppedFiles, importDrumKit } from '../project/sampleKit'
import { kitFromSong, newBeat, newDrumKit } from '../project/drums'
import { copySong } from '../project/pads'
import { SONG_COLORS, useStore } from '../store'
import type { Draft, Song } from '../store'
import { importSong } from '../audio/load'
import { splitIntoStems } from '../platform/stems'
import { STATIC_HOST } from '../platform/hosting'
import { semitonesBetween } from '../audio/key'
import './Library.css'

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const KEYS = NOTES.flatMap((n) => [`${n} major`, `${n} minor`])

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

function updateSong(id: string, fn: (s: Draft<Song>) => void, key?: string) {
  useStore.getState().update((p) => {
    const s = p.songs.find((x) => x.id === id)
    if (s) fn(s)
  }, key)
}

/** The songs you are sampling. Pick one to see and play its pads. */
export function Library() {
  const songs = useStore((s) => s.project.songs)
  const songId = useStore((s) => s.songId)
  const set = useStore((s) => s.set)
  const [menu, setMenu] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [folded, setFoldedState] = useState<string[]>(() => JSON.parse(localStorage.getItem('dreamchop.libFolded') ?? '[]'))
  const setFolded = (v: string[]) => {
    setFoldedState(v)
    localStorage.setItem('dreamchop.libFolded', JSON.stringify(v))
  }

  const pick = (id: string) => set({ songId: id, kitOpen: false, selectedPad: null, editing: null, picking: null })
  const kitOpen = useStore((s) => s.kitOpen)

  // Alt+Left / Alt+Right: previous / next song.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      if (isTyping(e.target)) return
      const st = useStore.getState()
      const list = st.project.songs
      if (list.length < 2) return
      const i = list.findIndex((s) => s.id === st.songId)
      const next = list[(i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length]
      e.preventDefault()
      st.set({ songId: next.id, kitOpen: false, selectedPad: null, editing: null, picking: null })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const closeMenu = () => {
    setMenu(null)
    setConfirming(false)
  }

  // Close the menu on outside click or Escape.
  useEffect(() => {
    if (!menu) return
    const down = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.('.lib-item.on')) closeMenu()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isTyping(e.target)) closeMenu()
    }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
    }
  }, [menu])

  const kitFiles = useRef<HTMLInputElement>(null)
  const kitFolder = useRef<HTMLInputElement>(null)
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDropping(false)
    // A folder or a zip is a drum kit; single audio files are songs.
    const isFolder = [...e.dataTransfer.items].some((it) => it.webkitGetAsEntry?.()?.isDirectory)
    const isZip = [...e.dataTransfer.files].some((f) => /\.zip$/i.test(f.name))
    if (isFolder || isZip) return uploadKit(await droppedFiles(e.dataTransfer))
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('audio/') || f.type.startsWith('video/'))
    for (const f of files) await importSong(f, f.name.replace(/\.[^.]+$/, ''))
  }

  async function uploadKit(files: File[]) {
    if (!files.length) return
    set({ busy: 'Loading drum kit…', error: null })
    try {
      await importDrumKit(files)
    } catch (err) {
      useStore.getState().fail((err as Error).message)
    } finally {
      set({ busy: null })
    }
  }

  return (
    <nav
      className={`library list ${dropping ? 'drop' : ''}`}
      aria-label="Songs"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDropping(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false)
      }}
      onDrop={onDrop}
    >
      <button
        className={`song-tab kit-tab ${kitOpen ? 'on' : ''}`}
        onClick={() => set({ kitOpen: true, selectedPad: null, editing: null, picking: null })}
        title="Your own pad bank: pads from any song"
      >
        <span className="kit-icon" aria-hidden>
          ▦
        </span>
        <span className="song-tab-name">Kit</span>
      </button>
      {section('songs', 'Songs', songs.filter((s) => !isKitSong(s) && (!s.stemOf || !songs.some((p) => p.id === s.stemOf))))}
      {section('kits', 'Drum kits', songs.filter((s) => isKitSong(s)))}
      <div className="lib-add">
        <button className="add" onClick={() => setAddOpen(!addOpen)} aria-expanded={addOpen} title="Add a song or a drum kit">
          <span className="plus">+</span> Add
        </button>
        {addOpen && (
          <div className="lib-add-menu" role="menu" onClick={() => setAddOpen(false)}>
            <button role="menuitem" onClick={() => set({ adding: true, error: null })}>
              Song
            </button>
            <button role="menuitem" onClick={() => newBeat(newDrumKit('kanyesoul'), 'kanyesoul')} title="A drum kit made in DreamChop, with a beat to start from">
              New drums
            </button>
            <button role="menuitem" onClick={() => kitFolder.current?.click()} title="Choose a kit folder (sounds in it, or in folders like Kick, Snare, Hi Hat)">
              Drum kit folder
            </button>
            <button role="menuitem" onClick={() => kitFiles.current?.click()} title="Sound files or a .zip">
              Drum kit files / zip
            </button>
          </div>
        )}
      </div>
      <input
        ref={kitFiles}
        type="file"
        hidden
        multiple
        accept={fileTypes('audio/*,.wav,.mp3,.ogg,.flac,.aif,.aiff,.zip')}
        onChange={(e) => {
          void uploadKit([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      <input
        ref={kitFolder}
        type="file"
        hidden
        {...({ webkitdirectory: '', directory: '', mozdirectory: '' } as Record<string, string>)}
        onChange={(e) => {
          void uploadKit([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
    </nav>
  )

  function section(id: string, title: string, list: Song[]) {
    if (!list.length) return null
    const open = !folded.includes(id)
    return (
      <div className="lib-section">
        <button className="lib-section-head" onClick={() => setFolded(open ? [...folded, id] : folded.filter((x) => x !== id))} aria-expanded={open}>
          <span className="lib-caret">{open ? '▾' : '▸'}</span>
          {title}
          <span className="lib-count">{list.length}</span>
        </button>
        {open &&
          list.map((s) => {
            const stems = songs.filter((x) => x.stemOf === s.id).sort((a, b) => STEM_ORDER.indexOf(a.stem!) - STEM_ORDER.indexOf(b.stem!))
            if (!stems.length) return item(s)
            return (
              <div key={s.id} className={`lib-group ${!kitOpen && (s.id === songId || stems.some((x) => x.id === songId)) ? 'on' : ''}`} style={{ '--c': s.color } as React.CSSProperties}>
                {item(s)}
                <div className="lib-stems" role="group" aria-label={`Stems of ${s.name}`}>
                  {stems.map((x) => item(x, STEM_LABEL[x.stem!] ?? x.name))}
                </div>
              </div>
            )
          })}
      </div>
    )
  }

  function item(s: Song, stemLabel?: string) {
        const on = s.id === songId && !kitOpen
        return (
          <div key={s.id} className={`lib-item ${on ? 'on' : ''} ${stemLabel ? 'stem' : ''}`} style={{ '--c': s.color } as React.CSSProperties}>
            {renaming === s.id ? (
              <input
                className="lib-rename"
                autoFocus
                defaultValue={s.name}
                aria-label="Song name"
                onFocus={(e) => e.currentTarget.select()}
                onBlur={() => setRenaming(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setRenaming(null)
                  if (e.key === 'Enter') {
                    const v = e.currentTarget.value.trim()
                    if (v) updateSong(s.id, (x) => void (x.name = v))
                    setRenaming(null)
                  }
                }}
              />
            ) : (
              <button
                className={`song-tab ${on ? 'on' : ''}`}
                onClick={() => pick(s.id)}
                onDoubleClick={() => {
                  pick(s.id)
                  setRenaming(s.id)
                }}
                title={s.name}
              >
                <span className="dot" />
                <span className="song-tab-name">{stemLabel ?? s.name}</span>
                {!stemLabel && (
                  <span className="muted mono">
                    {s.bpm ? `${Math.round(s.bpm)} BPM` : ''}
                    {s.key ? ` · ${s.key}` : ''}
                  </span>
                )}
              </button>
            )}
            {on && renaming !== s.id && (
              <button
                className={`lib-more ${menu === s.id ? 'open' : ''}`}
                aria-label="Song menu"
                aria-expanded={menu === s.id}
                title="Song options"
                onClick={() => (menu === s.id ? closeMenu() : setMenu(s.id))}
              >
                ···
              </button>
            )}
            {on && menu === s.id && (
              <SongMenu
                song={s}
                others={songs.filter((o) => o.id !== s.id)}
                confirming={confirming}
                setConfirming={setConfirming}
                onRename={() => {
                  closeMenu()
                  setRenaming(s.id)
                }}
                onClose={closeMenu}
              />
            )}
          </div>
        )
  }
}

const isKitSong = (s: Song) => !!(s.drums || s.sounds)
const STEM_ORDER = ['drums', 'bass', 'vocals', 'other']
const STEM_LABEL: Record<string, string> = { drums: 'Drums', bass: 'Bass', vocals: 'Vocals', other: 'Melody & rest' }

function SongMenu({
  song,
  others,
  confirming,
  setConfirming,
  onRename,
  onClose,
}: {
  song: Song
  others: Song[]
  confirming: boolean
  setConfirming: (v: boolean) => void
  onRename: () => void
  onClose: () => void
}) {
  const set = useStore((s) => s.set)
  const uses = useStore((s) =>
    s.project.arrangements.reduce((n, a) => n + a.clips.filter((c) => c.songId === song.id).length, 0),
  )
  const [bpmText, setBpmText] = useState(song.bpm == null ? '' : String(Math.round(song.bpm * 100) / 100))
  const [matchTo, setMatchTo] = useState('')

  const commitBpm = () => {
    const t = bpmText.trim()
    if (t === '') return updateSong(song.id, (x) => void (x.bpm = null), 'song-bpm')
    const n = Number(t)
    if (!Number.isFinite(n)) return setBpmText(song.bpm == null ? '' : String(song.bpm))
    const v = Math.min(240, Math.max(40, n))
    setBpmText(String(v))
    updateSong(song.id, (x) => void (x.bpm = v), 'song-bpm')
  }

  const other = others.find((o) => o.id === matchTo)
  const matchBlocked = !song.key ? 'This song has no key yet' : undefined
  const canMatch = !!(other && other.key && song.key)

  if (confirming) {
    return (
      <div className="lib-menu" role="dialog" aria-label="Remove song">
        <div className="lib-confirm">
          <div>
            Remove <b>{song.name}</b>?{' '}
            {uses > 0
              ? `${uses} ${uses === 1 ? 'clip' : 'clips'} in the playlist ${uses === 1 ? 'uses' : 'use'} it and will be removed too.`
              : 'No playlist clips use it.'}
          </div>
          <div className="lib-confirm-btns">
            <button
              className="danger"
              onClick={() => {
                onClose()
                useStore.getState().removeSong(song.id)
              }}
            >
              Remove
            </button>
            <button onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="lib-menu" role="menu" aria-label="Song options">
      <div className="lib-row">
        <span className="lib-label">Color</span>
        <div className="lib-swatches">
          {SONG_COLORS.map((c) => (
            <button
              key={c}
              className={`lib-swatch ${song.color === c ? 'on' : ''}`}
              style={{ '--c': c } as React.CSSProperties}
              aria-label={`Color ${c}`}
              onClick={() => updateSong(song.id, (x) => void (x.color = c))}
            />
          ))}
        </div>
      </div>
      <div className="lib-fields">
        <label className="lib-field">
          <span className="lib-label">BPM</span>
          <input
            type="number"
            min={40}
            max={240}
            placeholder="Unknown"
            value={bpmText}
            onChange={(e) => setBpmText(e.target.value)}
            onBlur={commitBpm}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </label>
        <label className="lib-field">
          <span className="lib-label">Key</span>
          <select value={song.key ?? ''} onChange={(e) => updateSong(song.id, (x) => void (x.key = e.target.value || null))}>
            <option value="">Unknown</option>
            {song.key && !KEYS.includes(song.key) && <option value={song.key}>{song.key}</option>}
            {KEYS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="lib-row">
        <span className="lib-label">Match key to…</span>
        <div className="lib-fields">
          <select
            value={matchTo}
            onChange={(e) => setMatchTo(e.target.value)}
            disabled={!others.length || !!matchBlocked}
            title={matchBlocked ?? (others.length ? undefined : 'Add another song first')}
            aria-label="Song to match"
          >
            <option value="">Pick a song</option>
            {others.map((o) => (
              <option key={o.id} value={o.id} disabled={!o.key}>
                {o.name}
                {o.key ? ` (${o.key})` : ' (no key)'}
              </option>
            ))}
          </select>
          <button
            className="lib-match-btn"
            disabled={!canMatch}
            title={
              canMatch
                ? `Shifts this song by ${semitonesBetween(song.key!, other!.key!)} semitones`
                : 'Both songs need a known key'
            }
            onClick={() => {
              const n = semitonesBetween(song.key!, other!.key!)
              updateSong(song.id, (x) => void (x.sound.pitch = n))
              onClose()
            }}
          >
            Match
          </button>
        </div>
      </div>
      <div className="lib-actions">
        <button onClick={onRename}>Rename</button>
        <button
          onClick={() => {
            set({ editing: { level: 'song' }, selectedPad: null })
            onClose()
          }}
        >
          Song sound
        </button>
        {!song.drums && (
          <button
            disabled={!!useStore.getState().busy}
            title="Find this song's own drum hits (from its drum stem if it has one) and make a kit of them"
            onClick={async () => {
              onClose()
              const id = await kitFromSong(song.id)
              if (!id) useStore.getState().set({ error: 'No clear drum hits found in this song.' })
            }}
          >
            Drum kit from song
          </button>
        )}
        {!STATIC_HOST && !song.stemOf && !song.drums && <button
          disabled={!!useStore.getState().busy}
          title="Split this song into drums, bass, vocals and the rest. Each part becomes its own song you can sample."
          onClick={() => {
            onClose()
            splitIntoStems(song.id)
          }}
        >
          Split into stems
        </button>}
        <button
          title="A second copy of this song with empty pads, to chop it another way"
          onClick={() => {
            onClose()
            copySong(song.id)
          }}
        >
          Copy song
        </button>
        <button className="danger" onClick={() => setConfirming(true)}>
          Remove song
        </button>
      </div>
    </div>
  )
}
