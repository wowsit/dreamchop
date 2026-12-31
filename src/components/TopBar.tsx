import { fileTypes } from '../platform/files'
import { useEffect, useRef, useState } from 'react'
import { currentArrangement, useSong, useStore } from '../store'
import { encodeMp3Async, renderMix, renderStems, withBusy } from '../audio/exportMix'
import { download, wavBlob } from '../audio/render'
import { renderForExport } from '../audio/renderSound'
import { padSound } from '../project/sound'
import { Options } from './Options'
import { exportProject, openProject } from '../project/projectFile'
import { livePosition, togglePlaylist } from '../audio/transport'
import { peekMaster } from '../audio/engine'
import { setLoop, songEnd } from '../project/playlist'
import { beatToBar, beatsPerBar } from '../project/sound'
import { RecordControls } from './Record'
import { Knob } from './Knob'
import { useDeck } from '../ui/deck'
import { Icon, WindowList } from './Deck'

/** A menu that closes on an outside click or Escape. */
function useMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  return { open, setOpen, ref }
}

function ExportMenu() {
  const song = useSong()
  const advanced = useStore((s) => s.options.advanced)
  const hasClips = useStore((s) => currentArrangement(s).clips.length > 0)
  const loopOn = useStore((s) => currentArrangement(s).loop.on)
  const { open, setOpen, ref } = useMenu()
  const baseName = () => useStore.getState().project.songs[0]?.name ?? 'DreamChop'
  const empty = hasClips ? undefined : 'Put something in the playlist first'

  function exportChops() {
    setOpen(false)
    const st = useStore.getState()
    if (!song) return
    const media = st.media[song.id]
    if (!media) return
    song.pads.forEach((c, i) => {
      if (!c) return
      setTimeout(
        () => renderForExport(media.buffer, c, padSound(song, i), song.bpm, st.project.bpm).then((b) => download(wavBlob(b), `${song.name} - ${c.name ?? `pad ${i + 1}`}.wav`)),
        i * 250,
      )
    })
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
    <div className="menu" ref={ref}>
      <button className="btn solid tb-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        Export
      </button>
      {open && (
        <div className="menu-list">
          <button onClick={() => exportSong('wav')} disabled={!hasClips} title={empty}>
            Song (.wav)
          </button>
          <button onClick={() => exportSong('mp3')} disabled={!hasClips} title={empty}>
            Song (.mp3)
          </button>
          {loopOn && (
            <button onClick={() => exportSong('loop')} disabled={!hasClips} title={empty}>
              Loop only (.wav)
            </button>
          )}
          {advanced && (
            <button onClick={exportStems} disabled={!hasClips} title={empty}>
              Stems, one per track (.wav)
            </button>
          )}
          {song && <button onClick={exportChops}>This song's pads (.wav)</button>}
          <button onClick={() => (setOpen(false), withBusy(exportProject))} title="Everything in one file to send to someone">
            Whole project (.dreamchop)
          </button>
        </div>
      )}
    </div>
  )
}

function OpenButton() {
  const input = useRef<HTMLInputElement>(null)
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  return (
    <>
      <button className="btn ghost tb-btn" onClick={() => input.current?.click()} title="Open a project file (.dreamchop) someone sent you">
        Open
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept={fileTypes('.dreamchop,.zip')}
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          if (hasSongs && !window.confirm('Open this project? It replaces the project you have open now.')) return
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
  const { open, setOpen, ref } = useMenu()
  return (
    <div className="menu" ref={ref}>
      <button className={`btn ghost tb-btn ${open ? 'chosen' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} title="Open a window, or put them all back">
        Windows
      </button>
      {open && (
        <div className="menu-list tb-windows">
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
            <button className="btn small" onClick={() => (useDeck.getState().reset(), setOpen(false))} title="Put every window back where it was at the start">
              Reset layout
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Song tabs: the kit, then every song. */
function Tabs() {
  const songs = useStore((s) => s.project.songs)
  const songId = useStore((s) => s.songId)
  const kitOpen = useStore((s) => s.kitOpen)
  const hasKit = useStore((s) => !!s.project.kit)
  const set = useStore((s) => s.set)
  const pick = (id: string) => set({ songId: id, kitOpen: false, selectedPad: null, editing: null, picking: null })
  return (
    <>
      {hasKit && (
        <button className={`tb-tab kit ${kitOpen ? 'on' : ''}`} onClick={() => set({ kitOpen: true, selectedPad: null, editing: null, picking: null })} title="Your own pad bank: pads from any song">
          Kit
        </button>
      )}
    <nav className="tb-tabs" aria-label="Songs">
      {songs.map((s) => (
        <button key={s.id} className={`tb-tab ${!kitOpen && s.id === songId ? 'on' : ''}`} onClick={() => pick(s.id)} title={s.name}>
          {s.name.split(' - ')[0]}
        </button>
      ))}
    </nav>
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
          <path d="M0 70 C60 40 120 62 180 48 S270 30 300 44 V70Z" fill="#3E2E6B" />
          <circle ref={moon} cx="70" cy="30" r="13" fill="#F9CFE6" />
          <circle cx="160" cy="16" r="1.6" fill="#BBA6DE" />
          <circle cx="240" cy="38" r="1.6" fill="#BBA6DE" />
          <circle cx="210" cy="10" r="1.2" fill="#BBA6DE" />
        </svg>
      </div>
    </div>
  )
}

function OutputControl() {
  const vol = useStore((s) => s.project.master.volume)
  const bars = useRef<(HTMLElement | null)[]>([])
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const lv = peekMaster()?.level() ?? [-Infinity, -Infinity]
      lv.forEach((db, i) => bars.current[i]?.style.setProperty('--level', `${Math.max(0, Math.min(1, (db + 48) / 48)) * 100}%`))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div className="tb-output">
      <Knob
        label="Output"
        size={56}
        value={vol}
        min={-24}
        max={6}
        step={0.5}
        def={0}
        format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
        onChange={(v) => useStore.getState().update((p) => void (p.master.volume = v), 'master-volume')}
        onCommit={() => useStore.getState().endGesture()}
        title="How loud everything is"
      />
      <div className="tb-meters" title="How loud it is right now">
        {[0, 1].map((i) => (
          <span key={i} className="dd-meter" ref={(el) => void (bars.current[i] = el)}>
            <i />
          </span>
        ))}
      </div>
    </div>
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
        {hasSongs && (
          <button className="btn ghost tb-btn" onClick={() => useStore.getState().set({ adding: true, error: null })} title="Add a song or a drum kit">
            + Add song
          </button>
        )}
        <span className="spacer" />
        {hasSongs && (
          <>
            <button className="btn ghost tb-btn" onClick={() => useStore.getState().undo()} disabled={!canUndo} title="Undo (Ctrl+Z)">
              Undo
            </button>
            <button className="btn ghost tb-btn" onClick={() => useStore.getState().redo()} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">
              Redo
            </button>
            <button className={`btn ghost tb-btn ${locked ? 'chosen' : ''}`} onClick={() => useDeck.getState().setLocked(!locked)} aria-pressed={locked} title={locked ? 'Windows are locked. Click to move and resize them again' : 'Lock the windows where they are'}>
              Lock
            </button>
            <WindowsMenu available={available} />
          </>
        )}
        <OpenButton />
        <Options />
        {hasSongs && <ExportMenu />}
      </div>
      {hasSongs && (
        <div className="tb-row tb-main">
          <Display />
          <button className={`tb-play ${playing ? 'on' : ''}`} onClick={() => togglePlaylist()} aria-pressed={playing} aria-label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play (Space)'}>
            {playing ? (
              <Icon d="M4 4h8v8H4z" size={26} />
            ) : (
              <svg width="26" height="26" viewBox="0 0 34 34" aria-hidden="true">
                <path d="M9 3L30 17L9 31Z" fill="currentColor" />
              </svg>
            )}
          </button>
          <button className={`btn tb-loop ${loop.on ? 'on' : ''}`} onClick={toggleLoop} aria-pressed={loop.on} title="Loop the selected time in the playlist">
            Loop
          </button>
          <RecordControls />
          <OutputControl />
        </div>
      )}
    </header>
  )
}
