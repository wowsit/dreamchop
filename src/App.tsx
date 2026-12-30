import { stopAllPads } from './audio/engine'
import { KitSounds } from './components/KitSounds'
import { backgroundPause } from './audio/pause'
import { KitChooser, KitInspector } from './components/Kit'
import { PatternStrip } from './components/Pattern'
import { TakeEditor } from './components/TakeEditor'
import { Suspense, lazy, useEffect } from 'react'
import { currentArrangement, padForKey, useStore } from './store'
import { TopBar } from './components/TopBar'
import { Import } from './components/Import'
import { Waveform } from './components/Waveform'
import { PadInspector, Pads, pressPad, releasePad } from './components/Pads'
import './components/Picker.css'
import { Library } from './components/Library'
import { MasterPanel } from './components/Modules'
import { ClipInspector, Playlist } from './components/Playlist'
import './components/Mixer.css'
import './components/Automation.css'
import * as pl from './project/playlist'
import { livePosition, togglePlaylist } from './audio/transport'
import { toggleRecording } from './audio/recorder'
import './components/ChopWindow.css'
import { Deck } from './components/Deck'
import './components/DreamDeck.css'
import { CLIP_WIN, PIANO_WIN, useDeck } from './ui/deck'
import './components/PianoRoll.css'

// Windows that aren't open at start load on demand (their CSS stays above, so styles and their order don't change).
const loadPicker = () => import('./components/Picker')
const loadMixer = () => import('./components/Mixer')
const loadAutomation = () => import('./components/Automation')
const loadChop = () => import('./components/ChopWindow')
const loadPiano = () => import('./components/PianoRoll')
const Picker = lazy(() => loadPicker().then((m) => ({ default: m.Picker })))
const Mixer = lazy(() => loadMixer().then((m) => ({ default: m.Mixer })))
const Automation = lazy(() => loadAutomation().then((m) => ({ default: m.Automation })))
const ChopWindow = lazy(() => loadChop().then((m) => ({ default: m.ChopWindow })))
const PianoRoll = lazy(() => loadPiano().then((m) => ({ default: m.PianoRoll })))
/** Fetch them once the app is idle, so opening one later is instant. */
function preloadWindows() {
  const stretcher = () => import('signalsmith-stretch') // used by the first pad render
  const go = () => [loadPicker, loadMixer, loadAutomation, loadChop, loadPiano, stretcher].forEach((f) => f().catch(() => {}))
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 4000 })
  else setTimeout(go, 1500)
}

const typing = (el: EventTarget | null) => {
  const e = el as HTMLInputElement | null
  if (!e) return false
  if (e.isContentEditable) return true
  return (e.tagName === 'INPUT' && e.type !== 'range' && e.type !== 'checkbox') || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT'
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

  // Pad keys play pads (key up = let go, for gate mode). Ctrl+Z / Ctrl+Shift+Z undo and redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return
      const st = useStore.getState()
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        return e.shiftKey ? st.redo() : st.undo()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        return st.redo()
      }
      if (st.picking !== null || st.adding) return
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      // Playlist shortcuts.
      if (e.shiftKey && !ctrl && k === 'r' && !e.repeat) {
        e.preventDefault()
        return void toggleRecording()
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault()
        return void togglePlaylist()
      }
      if (e.altKey && k === 't') {
        e.preventDefault()
        return pl.addMarker(pl.snap(livePosition()))
      }
      if (ctrl && k === 'e') {
        // Split at the playhead: the selected clips, or every clip under it.
        e.preventDefault()
        const at = pl.snap(livePosition())
        const under = currentArrangement(st).clips.filter((c) => c.start < at && at < c.start + c.length).map((c) => c.id)
        return void pl.splitClips(st.selectedClips.length ? st.selectedClips : under, at)
      }
      // Ctrl+D (like FL Studio): no time selection, so nothing loops.
      if (ctrl && k === 'd') {
        e.preventDefault()
        return pl.setLoop({ on: false })
      }
      if (ctrl && k === 'b') {
        e.preventDefault()
        return pl.duplicateClips(st.selectedClips)
      }
      if (ctrl && k === 'c' && st.selectedClips.length) return pl.copyClips(st.selectedClips)
      if (ctrl && k === 'v' && pl.hasClipboard()) {
        e.preventDefault()
        return pl.pasteClips(pl.snap(livePosition()))
      }
      if (ctrl && k === 'a') {
        e.preventDefault()
        return st.set({ selectedClips: currentArrangement(st).clips.map((c) => c.id) })
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedClips.length) {
        e.preventDefault()
        return pl.deleteClips(st.selectedClips)
      }
      if (e.key === 'Escape') return st.set({ selectedClips: [], editing: st.editing?.level === 'clip' ? null : st.editing })
      if (e.repeat || ctrl || e.metaKey || e.altKey) return
      if (!st.songId && !st.kitOpen) return
      const i = padForKey(st.options.layout, e.key)
      if (i >= 0) pressPad(i)
    }
    const onUp = (e: KeyboardEvent) => {
      const st = useStore.getState()
      const i = padForKey(st.options.layout, e.key)
      if (i >= 0) releasePad(i)
    }
    // Clicking an empty spot stops a pad that is still sounding.
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (e.button !== 0 || !t?.closest) return
      if (t.closest('.pad, button, input, select, textarea, a, label, [role="button"], [role="dialog"], [role="menu"], [draggable="true"], .dd-head, .dd-rs, .topdeck, .pl-scroll, .pattern, .picker, .inspector, .take-editor, .fx-rack, .pl-menu, .piano-roll')) return
      stopAllPads()
      backgroundPause()
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onUp)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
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
  // Whatever you open always shows: its window opens (into an empty space, or at the bottom) and scrolls into view.
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        const show = (id: string) => {
          const d = useDeck.getState()
          if (d.full && d.full !== id) d.toggleFull(d.full)
          if (!d.spots.some((x) => x.id === id)) d.open(id)
          requestAnimationFrame(() => document.querySelector(`[data-win="${id}"]`)?.scrollIntoView({ block: 'nearest' }))
        }
        if (s.takeEditor && s.takeEditor !== prev.takeEditor) show('beat')
        if ((s.selectedPad !== prev.selectedPad && s.selectedPad !== null) || (s.editing !== prev.editing && s.editing && s.editing.level !== 'clip')) show('padset')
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
          <div className="library-win">
            <Library />
            <KitSounds />
          </div>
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
            <MasterPanel />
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
          <Deck content={content} available={available} extra={pianoOpen ? { def: PIANO_WIN, node: (
                <Suspense fallback={null}>
                  <PianoRoll />
                </Suspense>
              ), h: 460, onClose: () => useStore.getState().set({ piano: null }) } : editingClip ? { def: CLIP_WIN, node: <ClipInspector />, h: 300, onClose: () => useStore.getState().set({ editing: null }) } : null} />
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
    </div>
  )
}
