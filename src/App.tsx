import { stopAllPads } from './audio/engine'
import { backgroundPause } from './audio/pause'
import { KitChooser, KitInspector } from './components/Kit'
import { PatternStrip } from './components/Pattern'
import { TakeEditor } from './components/TakeEditor'
import { Suspense, lazy, useEffect } from 'react'
import { Status } from './components/Status'
import { AskHost } from './ui/Dialog'
import { isTyping, useKeys } from './ui/keys'
import { stepSong } from './project/open'
import { currentArrangement, padForKey, useStore } from './store'
import { TopBar } from './components/TopBar'
import { Import } from './components/Import'
import { Waveform } from './components/Waveform'
import { PadInspector, Pads, pressPad, releasePad } from './components/Pads'
import './components/Picker.css'
import { LibraryWindow } from './components/LibraryWindow'
import { Output } from './components/Output'
import { ClipInspector, Playlist } from './components/Playlist'
import './components/Mixer.css'
import './components/Automation.css'
import * as pl from './project/playlist'
import { livePosition, togglePlaylist } from './audio/transport'
import { toggleRecording } from './audio/recorder'
import './components/ChopWindow.css'
import { Deck } from './components/Deck'
import { CLIP_WIN, PIANO_WIN, isOpen, useDeck } from './ui/deck'
import './components/PianoRoll.css'
import './components/Bass.css'

// Windows that aren't open at start load on demand (their CSS stays above, so styles and their order don't change).
const loadPicker = () => import('./components/Picker')
const loadMixer = () => import('./components/Mixer')
const loadAutomation = () => import('./components/Automation')
const loadChop = () => import('./components/ChopWindow')
const loadPiano = () => import('./components/PianoRoll')
const loadBass = () => import('./components/Bass')
const Bass = lazy(() => loadBass().then((m) => ({ default: m.Bass })))
const Picker = lazy(() => loadPicker().then((m) => ({ default: m.Picker })))
const Mixer = lazy(() => loadMixer().then((m) => ({ default: m.Mixer })))
const Automation = lazy(() => loadAutomation().then((m) => ({ default: m.Automation })))
const ChopWindow = lazy(() => loadChop().then((m) => ({ default: m.ChopWindow })))
const PianoRoll = lazy(() => loadPiano().then((m) => ({ default: m.PianoRoll })))
/** Fetch them once the app is idle, so opening one later is instant. */
function preloadWindows() {
  const stretcher = () => import('signalsmith-stretch') // used by the first pad render
  const go = () => [loadPicker, loadMixer, loadAutomation, loadChop, loadPiano, loadBass, stretcher].forEach((f) => f().catch(() => {}))
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 4000 })
  else setTimeout(go, 1500)
}

export default function App() {
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  const isKit = useStore((s) => !!s.project.songs.find((x) => x.id === s.songId)?.drums)
  const adding = useStore((s) => s.adding)
  const hasSong = useStore((s) => !!s.songId && !!s.media[s.songId])
  const picking = useStore((s) => s.picking !== null)
  const kitOpen = useStore((s) => s.kitOpen)
  const chopOpen = useStore((s) => !!s.chopClip)

  useEffect(preloadWindows, [])

  // The app's own keys (the list is in ui/actions.ts). Undo also works while a song is being added.
  const at = () => pl.snap(livePosition())
  const selected = () => useStore.getState().selectedClips
  /** Not while a song is being added. */
  const go = (f: (e: KeyboardEvent) => unknown) => (e: KeyboardEvent) => (useStore.getState().adding ? false : f(e))
  useKeys(
    'app',
    {
      'app.undo': () => useStore.getState().undo(),
      'app.redo': () => useStore.getState().redo(),
      'app.play': go(() => void togglePlaylist()),
      'app.record': go(() => void toggleRecording()),
      'app.prevSong': () => stepSong(-1),
      'app.nextSong': () => stepSong(1),
      'app.close': go((e) => {
        if (isTyping(e.target)) return false
        const st = useStore.getState()
        st.set({ selectedClips: [], editing: st.editing?.level === 'clip' ? null : st.editing })
      }),
      'playlist.marker': go(() => pl.addMarker(at())),
      // Split at the playhead: the selected clips, or every clip under it.
      'playlist.split': go(() => {
        const under = currentArrangement(useStore.getState()).clips.filter((c) => c.start < at() && at() < c.start + c.length).map((c) => c.id)
        pl.splitClips(selected().length ? selected() : under, at())
      }),
      // No time selection, so nothing loops.
      'playlist.loopOff': go(() => pl.setLoop({ on: false })),
      'playlist.duplicate': go(() => pl.duplicateClips(selected())),
      'playlist.copy': go(() => (selected().length ? pl.copyClips(selected()) : false)),
      'playlist.paste': go(() => (pl.hasClipboard() ? pl.pasteClips(at()) : false)),
      'playlist.all': go(() => useStore.getState().set({ selectedClips: currentArrangement(useStore.getState()).clips.map((c) => c.id) })),
      'playlist.delete': go(() => (selected().length ? pl.deleteClips(selected()) : false)),
    },
    {
      // Pad keys play pads (key up = let go, for gate mode).
      other: (e) => {
        const st = useStore.getState()
        if (st.adding || e.repeat || e.ctrlKey || e.metaKey || e.altKey || (!st.songId && !st.kitOpen)) return false
        const i = padForKey(st.options.layout, e.key)
        if (i < 0) return false
        pressPad(i)
        return true
      },
    },
  )
  useEffect(() => {
    const onUp = (e: KeyboardEvent) => {
      const st = useStore.getState()
      const i = padForKey(st.options.layout, e.key)
      if (i >= 0) releasePad(i)
    }
    // Clicking an empty spot stops a pad that is still sounding.
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (e.button !== 0 || !t?.closest) return
      if (t.closest('.pad, button, input, select, textarea, a, label, [role="button"], [role="dialog"], [role="menu"], [draggable="true"], .dd-head, .dd-rs, .topdeck, .pl-scroll, .pattern, .picker, .inspector, .take-editor, .fx-rack, .piano-roll, .bass')) return
      stopAllPads()
      backgroundPause()
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keyup', onUp)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keyup', onUp)
    }
  }, [])

  const editingClip = useStore((s) => s.editing?.level === 'clip')
  const pianoOpen = useStore((s) => !!s.piano && s.project.patterns.some((x) => x.id === s.piano && x.piano))
  // A button clicked with the mouse lets go of focus, so Enter or Space later doesn't press it again
  // (Enter used to restart the song after clicking Play). Keyboard users still Tab to buttons as before.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (e.detail === 0) return // keyboard press
      const b = (e.target as HTMLElement | null)?.closest('button, [role="button"], input[type="checkbox"]') as HTMLElement | null
      if (b && document.activeElement === b) b.blur()
    }
    document.addEventListener('click', click, true)
    return () => document.removeEventListener('click', click, true)
  }, [])
  // Opening a take or a song's sound shows its window. Pressing a pad doesn't bring back a closed one.
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        const id = s.takeEditor && !prev.takeEditor ? 'beat' : s.editing?.level === 'song' && s.editing !== prev.editing ? 'padset' : null
        if (!id) return
        const d = useDeck.getState()
        if (d.full && d.full !== id) d.toggleFull(d.full)
        d.open(id)
      }),
    [],
  )
  // Closing the beat editor's window closes the take in it, so opening a take again brings the window back.
  useEffect(
    () => useDeck.subscribe((d, prev) => {
      if (isOpen(prev, 'beat') && !isOpen(d, 'beat')) useStore.setState({ takeEditor: false })
    }),
    [],
  )
  const hasBank = hasSong || kitOpen
  // Which windows have something to show right now.
  const available = (id: string) => {
    if (id === 'song') return hasSong && !kitOpen && !isKit
    return true
  }
  const content = (id: string) => {
    switch (id) {
      case 'library':
        return (
          <LibraryWindow />
        )
      case 'song':
        return hasSong && !kitOpen && !isKit ? <Waveform /> : null
      case 'pads':
        return hasBank ? (
          <section className="panel pads-win">
            <Pads />
            <PatternStrip />
          </section>
        ) : null
      case 'padset':
        return hasBank ? <section className="panel padset-win">{kitOpen ? <KitInspector /> : <PadInspector />}</section> : null
      case 'beat':
        return hasBank ? <TakeEditor /> : null
      case 'bass':
        return (
          <Suspense fallback={null}>
            <Bass />
          </Suspense>
        )
      case 'playlist':
        return <Playlist />
      case 'mixer':
        return (
          <Suspense fallback={null}>
            <Mixer />
          </Suspense>
        )
      case 'automation':
        return (
          <Suspense fallback={null}>
            <Automation />
          </Suspense>
        )
      case 'output':
        return (
          <section className="panel">
            <Output />
          </section>
        )
    }
    return null
  }

  return (
    <div className="app">
      <TopBar available={available} />
      {!hasSongs || adding ? (
        <Import />
      ) : (
        <>
          <Deck content={content} extra={pianoOpen ? { def: PIANO_WIN, node: (
                <Suspense fallback={null}>
                  <PianoRoll />
                </Suspense>
              ), onClose: () => useStore.getState().set({ piano: null }) } : editingClip ? { def: CLIP_WIN, node: <ClipInspector />, onClose: () => useStore.getState().set({ editing: null }) } : null} />
          {chopOpen && (
            <Suspense fallback={null}>
              <ChopWindow />
            </Suspense>
          )}
        </>
      )}
      {hasSong && picking && (
        <Suspense fallback={null}>
          <Picker />
        </Suspense>
      )}
      <KitChooser />
      {hasSongs && !adding && <Status />}
      <AskHost />
    </div>
  )
}
