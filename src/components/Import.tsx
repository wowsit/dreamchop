import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { fetchFromLink } from '../platform/downloader'
import { fileTypes } from '../platform/files'
import { STATIC_HOST } from '../platform/hosting'
import { importSong } from '../audio/load'
import { newBeat, newDrumKit } from '../project/drums'
import { Icon } from '../ui/icons'
import { Button } from '../ui/parts'
import { Finder } from './Finder'
import './Import.css'

/** The only thing on screen at the start: bring in a song. */
export function Import() {
  const busy = useStore((s) => s.busy)
  const error = useStore((s) => s.error)
  const { set, fail } = useStore.getState()
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  const [link, setLink] = useState('')
  const [over, setOver] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const progress = useFakeProgress(!!busy)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!link.trim() || busy) return
    set({ busy: 'Downloading…', error: null })
    try {
      const { blob, name } = await fetchFromLink(link)
      await importSong(blob, name)
    } catch (err) {
      fail((err as Error).message)
      set({ busy: null })
    }
  }

  function open(files: FileList | null) {
    const f = files?.[0]
    if (f) importSong(f, f.name.replace(/\.[^.]+$/, ''))
  }

  return (
    <div
      className={`import ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        open(e.dataTransfer.files)
      }}
    >
      <div className="import-box">
        <h1>{hasSongs ? 'Add another song' : 'Sample a song'}</h1>
        {!STATIC_HOST && <form onSubmit={submit} className="import-form">
          <input
            autoFocus
            className="field"
            aria-label="Song link"
            placeholder="Paste a YouTube or SoundCloud link"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            disabled={!!busy}
          />
          <Button type="submit" look="main" className={`load-btn ${busy ? 'loading' : ''}`} disabled={!!busy || !link.trim()} aria-busy={!!busy}>
            {busy ? (
              <>
                <span className="load-fill" style={{ transform: `scaleX(${progress / 100})` }} />
                <span className="load-text">
                  {busy.replace(/…$/, '')} <span className="mono">{Math.floor(progress)}%</span>
                </span>
              </>
            ) : (
              'Load'
            )}
          </Button>
        </form>}
        <button type="button" className="import-drop" onClick={() => file.current?.click()} disabled={!!busy} title="Drop an audio or video file here, or click to choose one" aria-label="Choose a file">
          <Icon d="M8 10V2.5M5 5.5l3-3 3 3M2.5 10v3.5h11V10" size={22} />
          {/* No link field on a static host, so the file button shows the loading progress. */}
          <span>{STATIC_HOST && busy ? `${busy.replace(/…$/, '')} ${Math.floor(progress)}%` : 'Choose a file'}</span>
        </button>
        <Finder />
        {error && <p className="error">{error}</p>}
        <div className="import-foot">
          <Button size="large" disabled={!!busy} onClick={() => newBeat(newDrumKit('kanyesoul'), 'kanyesoul')} title="A drum kit made in DreamChop, with a beat to start from">
            New drums
          </Button>
          {hasSongs && (
            <Button look="quiet" size="large" onClick={() => set({ adding: false, error: null })}>
              Back
            </Button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept={fileTypes('audio/*,video/*,.mp3,.wav,.m4a,.flac,.ogg')}
          hidden
          onChange={(e) => {
            open(e.target.files)
            e.target.value = '' // so the same file can be chosen again
          }}
        />
      </div>
    </div>
  )
}

/**
 * A loading bar that feels alive: quick at first, then slower and slower towards 95%,
 * so it never looks stuck and never claims to be done before it is.
 */
function useFakeProgress(active: boolean) {
  const [p, setP] = useState(0)
  useEffect(() => {
    if (!active) return setP(0)
    const t0 = performance.now()
    const id = setInterval(() => {
      const t = (performance.now() - t0) / 1000
      setP(95 * (1 - Math.exp(-t / 7)))
    }, 100)
    return () => clearInterval(id)
  }, [active])
  return p
}
