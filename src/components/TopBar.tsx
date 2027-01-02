import { fileTypes } from '../platform/files'
import { useEffect, useRef, useState } from 'react'
import { currentArrangement, useSong, useStore } from '../store'
import { encodeMp3Async, exportPad, renderMix, renderStems, withBusy } from '../audio/exportMix'
import { download, wavBlob } from '../audio/render'
import { Settings } from './Settings'
import { exportProject, openProject } from '../project/projectFile'
import { livePosition, togglePlaylist } from '../audio/transport'
import { peekMaster } from '../audio/engine'
import { setLoop, songEnd } from '../project/playlist'
import { beatToBar, beatsPerBar } from '../project/sound'
import { RecordControls } from './Record'
import { ValueControl } from '../ui/ValueControl'
import { Button, Meter } from '../ui/parts'
import { Menu, MenuItem } from '../ui/Menu'
import { confirm } from '../ui/Dialog'
import { PlayIcon, StopIcon } from '../ui/icons'
import { tip } from '../ui/actions'
import { db } from '../ui/format'
import { openAdd, openKit, openSong } from '../project/open'
import { newBeat, newDrumKit } from '../project/drums'
import { openBass, startBass } from '../project/openBass'
import './TopBar.css'
import { isOpen, useDeck } from '../ui/deck'
import { WindowList } from './Deck'

function ExportMenu() {
  const song = useSong()
  const advanced = useStore((s) => s.options.advanced)
  const hasClips = useStore((s) => currentArrangement(s).clips.length > 0)
  const loopOn = useStore((s) => currentArrangement(s).loop.on)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const baseName = () => useStore.getState().project.songs.find((x) => !x.bass)?.name ?? 'DreamChop'
  const empty = hasClips ? undefined : 'Put something in the playlist first'

  function exportChops() {
    setOpen(false)
    song?.pads.forEach((c, i) => c && setTimeout(() => void exportPad(song.id, i), i * 250))
  }
  function exportSong(kind: 'wav' | 'mp3' | 'loop') {
    setOpen(false)
    void withBusy(async () => {
      const buf = await renderMix({ loopOnly: kind === 'loop' })
      if (kind === 'mp3') download(await encodeMp3Async(buf, useStore.getState().options.mp3Kbps), `${baseName()}.mp3`)
      else download(wavBlob(buf), `${baseName()}${kind === 'loop' ? ' - loop' : ''}.wav`)
    })
  }
  function exportStems() {
    setOpen(false)
    void withBusy(async () => {
      const stems = await renderStems()
      stems.forEach((s, i) => setTimeout(() => download(wavBlob(s.buffer), `${baseName()} - ${s.name}.wav`), i * 250))
    })
  }
  return (
    <>
      <Button ref={button} look="main" size="large" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu">
        Export
      </Button>
      {open && (
        <Menu at={button} right label="Export" onClose={() => setOpen(false)}>
          <MenuItem onClick={() => exportSong('wav')} disabled={!hasClips} title={empty}>Song (.wav)</MenuItem>
          <MenuItem onClick={() => exportSong('mp3')} disabled={!hasClips} title={empty}>Song (.mp3)</MenuItem>
          {loopOn && <MenuItem onClick={() => exportSong('loop')} disabled={!hasClips} title={empty}>Loop only (.wav)</MenuItem>}
          {advanced && <MenuItem onClick={exportStems} disabled={!hasClips} title={empty}>Stems, one per track (.wav)</MenuItem>}
          {song && <MenuItem onClick={exportChops}>This song's pads (.wav)</MenuItem>}
          <MenuItem onClick={() => (setOpen(false), withBusy(exportProject))} title="Everything in one file to send to someone">Whole project (.dreamchop)</MenuItem>
        </Menu>
      )}
    </>
  )
}

function OpenButton() {
  const input = useRef<HTMLInputElement>(null)
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  return (
    <>
      <Button look="quiet" size="large" onClick={() => input.current?.click()} title="Open a project file (.dreamchop) someone sent you">
        Open
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        accept={fileTypes('.dreamchop,.zip')}
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          if (hasSongs && !(await confirm('Replace the project that is open now?', 'Open'))) return
          useStore.getState().set({ busy: 'Opening project…', error: null })
          try {
            await openProject(f)
          } catch (err) {
            useStore.getState().fail((err as Error).message)
          } finally {
            useStore.getState().set({ busy: null })
          }
        }}
      />
    </>
  )
}

function WindowsMenu({ available }: { available: (id: string) => boolean }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Button ref={button} look="quiet" size="large" chosen={open} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" title="Open a window, or put them all back">
        Windows
      </Button>
      {open && (
        <Menu at={button} right label="Windows" className="tb-windows" onClose={() => setOpen(false)}>
          <WindowList
            available={available}
            onPick={(id) => {
              const d = useDeck.getState()
              if (d.full && d.full !== id) d.toggleFull(d.full)
              d.open(id)
              setOpen(false)
            }}
          />
          <div className="tb-windows-foot">
            <Button onClick={() => (useDeck.getState().reset(), setOpen(false))} title="Put every window back where it was at the start">
              Reset layout
            </Button>
          </div>
        </Menu>
      )}
    </>
  )
}

/** Song tabs: the kit, then every song and drum kit, then the buttons for a new one. */
function Tabs() {
  const songs = useStore((s) => s.project.songs)
  const adding = useStore((s) => s.adding)
  const songId = useStore((s) => (s.adding || s.kitOpen ? null : s.songId))
  const kitOpen = useStore((s) => s.kitOpen && !s.adding)
  const bass = useStore((s) => s.bass)
  const bassOpen = useDeck((d) => isOpen(d, 'bass'))
  return (
    <>
      <button className={`tb-tab kit ${kitOpen ? 'chosen' : ''}`} aria-pressed={kitOpen} onClick={openKit} title="Your own pad bank: pads from any song">
        Kit
      </button>
      <nav className="tb-tabs" aria-label="Songs">
        {songs.map((s) => (
          <button
            key={s.id}
            className={`tb-tab ${s.id === songId || (bassOpen && s.id === bass) ? 'chosen' : ''}`}
            aria-pressed={s.id === songId || (bassOpen && s.id === bass)}
            onClick={() => (s.bass ? openBass(s.id) : openSong(s.id))}
            title={s.name}
          >
            {s.name.split(' - ')[0]}
          </button>
        ))}
      </nav>
      <Button look="quiet" size="large" chosen={adding} onClick={openAdd} title="Add a song">
        + Song
      </Button>
      <Button look="quiet" size="large" onClick={() => newBeat(newDrumKit('kanyesoul'), 'kanyesoul')} title="New drums: a drum kit with a beat to start from">
        + Drums
      </Button>
      {songs.length > 0 && (
        <Button look="quiet" size="large" onClick={() => void startBass()} title="New bass: a bassline that fits the chop you are working on">
          + Bass
        </Button>
      )}
    </>
  )
}

/** The dark display: song, live position, tempo, key, the beat lights and a little moving picture. */
function Display() {
  const song = useSong()
  const kitOpen = useStore((s) => s.kitOpen)
  const bpm = useStore((s) => s.project.bpm)
  const playing = useStore((s) => s.playing)
  const pos = useRef<HTMLSpanElement>(null)
  const dots = useRef<HTMLSpanElement>(null)
  const moon = useRef<SVGCircleElement>(null)
  useEffect(() => {
    let raf = 0
    let last = ''
    const tick = () => {
      const s = useStore.getState()
      const arr = currentArrangement(s)
      const beat = s.playing ? livePosition() : s.playhead
      const { bar, sig } = beatToBar(arr, beat)
      const b = Math.floor(bar)
      const per = beatsPerBar(sig)
      const inBar = (bar - b) * per
      const txt = `${b + 1}.${Math.floor(inBar) + 1}.${Math.floor((inBar % 1) * 4) + 1}`
      if (txt !== last && pos.current) {
        last = txt
        // One slot per character: the font's digits differ in width, and the numbers must not jump around.
        pos.current.replaceChildren(
          ...[...txt].map((c) => {
            const el = document.createElement(c === '.' ? 'b' : 'i')
            el.textContent = c
            return el
          }),
        )
      }
      dots.current?.querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', s.playing && i === Math.floor(inBar) % 4))
      // The moon drifts slowly with the song.
      if (moon.current) moon.current.setAttribute('cx', String(60 + ((beat * 3) % 220)))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div className="dd-lcd tb-lcd" aria-live="off">
      <div className="tb-lcd-song">
        <small>Song</small>
        <span>{kitOpen ? 'Kit' : (song?.name.split(' - ')[0] ?? '—')}</span>
      </div>
      <div className="tb-lcd-pos">
        <small>Position</small>
        <span className={playing ? 'live' : ''} ref={pos} />
      </div>
      <div className="tb-lcd-bpm">
        <small>BPM</small>
        <span>{Math.round(bpm)}</span>
      </div>
      <div className="tb-lcd-key">
        <small>Key</small>
        <span>{song?.key ?? '—'}</span>
      </div>
      <div>
        <small>Beat</small>
        <span className="tb-dots" ref={dots}>
          <i />
          <i />
          <i />
          <i />
        </span>
      </div>
      <div className="tb-art" aria-hidden>
        <svg viewBox="0 0 300 70" preserveAspectRatio="xMidYMid slice">
          <path d="M0 70 C60 40 120 62 180 48 S270 30 300 44 V70Z" className="hill" />
          <circle ref={moon} cx="70" cy="30" r="13" className="moon" />
          <circle cx="160" cy="16" r="1.6" className="star" />
          <circle cx="240" cy="38" r="1.6" className="star" />
          <circle cx="210" cy="10" r="1.2" className="star" />
        </svg>
      </div>
    </div>
  )
}

const outputLevel = () => peekMaster()?.level() ?? [-Infinity, -Infinity]
/** How loud everything is, and its level. Also in the Output window and the mixer. */
export function OutputVolume({ light }: { light?: boolean }) {
  const vol = useStore((s) => s.project.master.volume)
  return (
    <>
      <ValueControl
        label="Output"
        size={56}
        value={vol}
        min={-24}
        max={6}
        step={0.5}
        def={0}
        over
        format={db}
        onChange={(v) => useStore.getState().update((p) => void (p.master.volume = v), 'master-volume')}
        title="How loud everything is"
      />
      <Meter read={outputLevel} light={light} title={light ? 'How loud it is right now. If the light turns red, turn the volume down a little.' : undefined} />
    </>
  )
}

/**
 * The top deck: name, song tabs and the app's buttons on top; the display, play, loop, record and
 * output below. Without a song yet, only the top row.
 */
export function TopBar({ available = () => true }: { available?: (id: string) => boolean }) {
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const playing = useStore((s) => s.playing)
  const loop = useStore((s) => currentArrangement(s).loop)
  const locked = useDeck((s) => s.locked)

  function toggleLoop() {
    if (!loop.on && !(loop.end > loop.start)) {
      const arr = currentArrangement(useStore.getState())
      setLoop({ on: true, start: 0, end: Math.max(4, Math.ceil(songEnd(arr) / 4) * 4) })
    } else setLoop({ on: !loop.on })
  }

  return (
    <header className={`topdeck ${hasSongs ? '' : 'slim'}`}>
      <div className="tb-row">
        <span className="wordmark">DreamChop</span>
        {hasSongs && <Tabs />}
        <span className="spacer" />
        {hasSongs && (
          <>
            <Button look="quiet" size="large" onClick={() => useStore.getState().undo()} disabled={!canUndo} title={tip('Undo', 'app.undo')}>
              Undo
            </Button>
            <Button look="quiet" size="large" onClick={() => useStore.getState().redo()} disabled={!canRedo} title={tip('Redo', 'app.redo')}>
              Redo
            </Button>
            <Button look="quiet" size="large" chosen={locked} onClick={() => useDeck.getState().setLocked(!locked)} title={locked ? 'Windows are locked. Click to move and resize them again' : 'Lock the windows where they are'}>
              Lock
            </Button>
            <WindowsMenu available={available} />
          </>
        )}
        <OpenButton />
        <Settings />
        {hasSongs && <ExportMenu />}
      </div>
      {hasSongs && (
        <div className="tb-row tb-main">
          <Display />
          <button className={`tb-play ${playing ? 'on' : ''}`} onClick={() => togglePlaylist()} aria-pressed={playing} aria-label={playing ? 'Stop' : 'Play'} title={tip(playing ? 'Stop' : 'Play', 'app.play')}>
            {playing ? <StopIcon size={24} /> : <PlayIcon size={24} />}
          </button>
          <Button size="large" on={loop.on} onClick={toggleLoop} title="Loop the selected time in the playlist">
            Loop
          </Button>
          <RecordControls named />
          <div className="tb-output">
            <OutputVolume />
          </div>
        </div>
      )}
    </header>
  )
}
