import { fileTypes } from '../platform/files'
import { useEffect, useRef, useState } from 'react'
import { openAdd, openKit, openSong } from '../project/open'
import { Menu, MenuItem, MenuLine } from '../ui/Menu'
import { confirm } from '../ui/Dialog'
import { Button, Dropdown, NameField, Swatches } from '../ui/parts'
import { droppedFiles, importDrumKit } from '../project/sampleKit'
import { kitFromSong, newBeat, newDrumKit } from '../project/drums'
import { openBass, startBass } from '../project/openBass'
import { copySong } from '../project/pads'
import { SONG_COLORS, useStore } from '../store'
import type { Draft, Song } from '../store'
import { importSong } from '../audio/load'
import { stepText, useStemJob } from '../platform/stems'
import { StemDialog } from './StemDialog'
import { semitonesBetween } from '../audio/key'
import { licenseHint } from '../platform/finder'
import { KEYS } from '../project/notes'
import './Library.css'
import { recall, remember } from '../project/remember'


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
  const [dropping, setDropping] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const job = useStemJob((s) => s.job)
  const [stemsOf, setStemsOf] = useState<Song | null>(null)
  const [folded, setFoldedState] = useState<string[]>(() => recall('dreamchop.libFolded', []))
  const setFolded = (v: string[]) => {
    setFoldedState(v)
    remember('dreamchop.libFolded', v)
  }

  const addButton = useRef<HTMLButtonElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const kitOpen = useStore((s) => s.kitOpen)

  const closeMenu = () => setMenu(null)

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
        onClick={openKit}
        aria-pressed={kitOpen}
        title="Your own pad bank: pads from any song"
      >
        <span className="kit-icon" aria-hidden>
          ▦
        </span>
        <span className="song-tab-name">Kit</span>
      </button>
      {section('songs', 'Songs', songs.filter((s) => !isKitSong(s) && !s.bass && (!s.stemOf || !songs.some((p) => p.id === s.stemOf))))}
      {section('kits', 'Drum kits', songs.filter((s) => isKitSong(s)))}
      {section('bass', 'Bass', songs.filter((s) => s.bass))}
      <Button ref={addButton} className="lib-add" chosen={addOpen} onClick={() => setAddOpen(!addOpen)} aria-expanded={addOpen} aria-haspopup="menu" title="Add a song or a drum kit">
        + Add
      </Button>
      {addOpen && (
        <Menu at={addButton} label="Add" onClose={() => setAddOpen(false)}>
          {(
            [
              ['Song', openAdd, undefined],
              ['New drums', () => newBeat(newDrumKit('kanyesoul'), 'kanyesoul'), 'A drum kit made in DreamChop, with a beat to start from'],
              ...(songs.length ? [['New bass', () => void startBass(), 'A bassline that fits the chop you are working on'] as const] : []),
              ['Drum kit folder', () => kitFolder.current?.click(), 'Choose a kit folder (sounds in it, or in folders like Kick, Snare, Hi Hat)'],
              ['Drum kit files / zip', () => kitFiles.current?.click(), 'Sound files or a .zip'],
            ] as const
          ).map(([name, run, title]) => (
            <MenuItem key={name} title={title} onClick={() => (setAddOpen(false), run())}>
              {name}
            </MenuItem>
          ))}
        </Menu>
      )}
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
      {stemsOf && <StemDialog song={stemsOf} onClose={() => setStemsOf(null)} />}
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
                  {stems.map((x) => item(x, `${STEM_LABEL[x.stem!] ?? x.name}${x.cleaned ? ' · clean' : ''}`))}
                </div>
              </div>
            )
          })}
      </div>
    )
  }

  function item(s: Song, stemLabel?: string) {
        const on = s.id === songId && !kitOpen
        const working = job?.songId === s.id ? job : null
        return (
          <div key={s.id} className={`lib-item ${on ? 'on' : ''} ${stemLabel ? 'stem' : ''}`} style={{ '--c': s.color } as React.CSSProperties}>
            {renaming === s.id ? (
              <NameField className="lib-rename" label="Song name" value={s.name} onSave={(v) => updateSong(s.id, (x) => void (x.name = v))} onDone={() => setRenaming(null)} />
            ) : (
              <button
                className={`song-tab ${on ? 'on' : ''}`}
                onClick={() => (s.bass ? openBass(s.id) : openSong(s.id))}
                onDoubleClick={() => {
                  if (!s.bass) openSong(s.id)
                  setRenaming(s.id)
                }}
                title={s.name}
              >
                <span className="dot" />
                <span className="song-tab-name">{stemLabel ?? s.name}</span>
                {working && <span className="muted mono">{stepText(working)}</span>}
                {!working && !stemLabel && (
                  <span className="muted mono">
                    {[s.bpm && `${Math.round(s.bpm)} BPM`, s.key].filter(Boolean).join(' · ')}
                  </span>
                )}
              </button>
            )}
            {on && renaming !== s.id && (
              <Button ref={more} look="quiet" size="small" className="more" chosen={menu === s.id} aria-label="Song menu" aria-expanded={menu === s.id} aria-haspopup="dialog" title="Song menu" onClick={() => setMenu(menu === s.id ? null : s.id)}>
                ···
              </Button>
            )}
            {on && menu === s.id && (
              <SongMenu
                song={s}
                others={songs.filter((o) => o.id !== s.id && !o.bass)}
                at={more}
                onRename={() => {
                  closeMenu()
                  setRenaming(s.id)
                }}
                onStems={() => {
                  closeMenu()
                  setStemsOf(s)
                }}
                onClose={closeMenu}
              />
            )}
            {working && <span className={`stem-bar ${working.done === null ? 'waiting' : ''}`} style={{ '--done': working.done ?? 1 } as React.CSSProperties} />}
          </div>
        )
  }
}

const isKitSong = (s: Song) => !!(s.drums || s.sounds)
const STEM_ORDER = ['drums', 'bass', 'vocals', 'other']
const STEM_LABEL: Record<string, string> = { drums: 'Drums', bass: 'Bass', vocals: 'Vocals', other: 'Melody & rest' }

const shownBpm = (s: Song) => (s.bpm == null ? null : Math.round(s.bpm * 100) / 100)

function SongMenu({
  song,
  others,
  at,
  onRename,
  onStems,
  onClose,
}: {
  song: Song
  others: Song[]
  at: React.RefObject<HTMLButtonElement | null>
  onRename: () => void
  onStems: () => void
  onClose: () => void
}) {
  const set = useStore((s) => s.set)
  const working = useStemJob((s) => !!s.job)
  const uses = useStore((s) =>
    s.project.arrangements.reduce((n, a) => n + a.clips.filter((c) => (c.own ?? c).songId === song.id).length, 0),
  )
  const [bpmText, setBpmText] = useState(String(shownBpm(song) ?? ''))
  const [matchTo, setMatchTo] = useState('')

  const commitBpm = () => {
    const t = bpmText.trim()
    if (t === '') return song.bpm == null ? undefined : updateSong(song.id, (x) => void (x.bpm = null))
    const n = Number(t)
    if (!Number.isFinite(n)) return setBpmText(song.bpm == null ? '' : String(song.bpm))
    const v = Math.min(240, Math.max(40, n))
    setBpmText(String(v))
    if (v !== shownBpm(song)) updateSong(song.id, (x) => void (x.bpm = v))
  }
  // Closing the menu keeps what was typed.
  const keep = useRef(commitBpm)
  keep.current = commitBpm
  useEffect(() => () => keep.current(), [])

  const other = others.find((o) => o.id === matchTo)
  const matchBlocked = !song.key ? 'This song has no key yet' : undefined
  const canMatch = !!(other && other.key && song.key)

  async function remove() {
    onClose()
    const used = uses ? ` ${uses === 1 ? 'The clip' : `The ${uses} clips`} of it in the playlist ${uses === 1 ? 'goes' : 'go'} too.` : ''
    if (await confirm(`Delete ${song.name}?${used}`, 'Delete', true)) useStore.getState().removeSong(song.id)
  }

  return (
    <Menu at={at} panel label="Song menu" className="lib-menu" onClose={onClose}>
      <div className="lib-row">
        <span className="lib-label">Color</span>
        <Swatches colors={SONG_COLORS} value={song.color} onPick={(c) => updateSong(song.id, (x) => void (x.color = c))} />
      </div>
      <div className="lib-fields">
        <label className="lib-field">
          <span className="lib-label">BPM</span>
          <input
            className="field"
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
          <Dropdown label="Key" value={song.key ?? ''} onChange={(e) => updateSong(song.id, (x) => void (x.key = e.target.value || null))}>
            <option value="">Unknown</option>
            {song.key && !KEYS.includes(song.key) && <option value={song.key}>{song.key}</option>}
            {KEYS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </Dropdown>
        </label>
      </div>
      <div className="lib-row">
        <span className="lib-label">Match key to…</span>
        <div className="lib-fields">
          <Dropdown
            label="Song to match"
            value={matchTo}
            onChange={(e) => setMatchTo(e.target.value)}
            disabled={!others.length || !!matchBlocked}
            title={matchBlocked ?? (others.length ? undefined : 'Add another song first')}
          >
            <option value="">Pick a song</option>
            {others.map((o) => (
              <option key={o.id} value={o.id} disabled={!o.key}>
                {o.name}
                {o.key ? ` (${o.key})` : ' (no key)'}
              </option>
            ))}
          </Dropdown>
          <Button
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
          </Button>
        </div>
      </div>
      <div className="lib-actions">
        <MenuItem onClick={onRename}>Rename</MenuItem>
        <MenuItem
          onClick={() => {
            set({ editing: { level: 'song' }, selectedPad: null })
            onClose()
          }}
        >
          Song sound
        </MenuItem>
        {!song.drums && (
          <MenuItem
            disabled={!!useStore.getState().busy}
            title="Find this song's own drum hits (from its drum stem if it has one) and make a kit of them"
            onClick={async () => {
              onClose()
              const id = await kitFromSong(song.id)
              if (!id) useStore.getState().set({ error: 'No clear drum hits found in this song.' })
            }}
          >
            Drum kit from song
          </MenuItem>
        )}
        {!song.drums && !song.sounds && (
          <MenuItem
            disabled={working}
            title={
              song.stem
                ? 'Make a cleaner copy of this stem, with less of the other instruments in it'
                : 'Split this song into drums, bass, vocals and the rest. Each part becomes its own song you can sample. The first time, the splitter is loaded (180 MB).'
            }
            onClick={onStems}
          >
            {song.stem ? 'Clean up stem' : 'Split into stems'}
          </MenuItem>
        )}
        {song.from && (
          <MenuItem
            title={[song.from.by, song.from.license && `${song.from.license}: ${licenseHint(song.from.license)}`].filter(Boolean).join(' · ') || song.from.url}
            onClick={() => {
              onClose()
              window.open(song.from!.url, '_blank', 'noopener')
            }}
          >
            Where it's from
          </MenuItem>
        )}
        <MenuItem
          title="A second copy of this song with empty pads, to chop it another way"
          onClick={() => {
            onClose()
            copySong(song.id)
          }}
        >
          Copy song
        </MenuItem>
        <MenuLine />
        <MenuItem danger onClick={remove}>
          Delete song
        </MenuItem>
      </div>
    </Menu>
  )
}
