import { useRef, useState } from 'react'
import { useStore } from '../store'
import { fetchFromLink } from '../platform/downloader'
import { importSong } from '../audio/load'

/** The only thing on screen at the start: bring in a song. */
export function Import() {
  const busy = useStore((s) => s.busy)
  const error = useStore((s) => s.error)
  const { set, fail } = useStore.getState()
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  const [link, setLink] = useState('')
  const [over, setOver] = useState(false)
  const file = useRef<HTMLInputElement>(null)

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
        <form onSubmit={submit} className="import-form">
          <input
            autoFocus
            className="field"
            placeholder="Paste a YouTube or SoundCloud link"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            disabled={!!busy}
          />
          <button className="btn solid" disabled={!!busy || !link.trim()}>
            {busy ?? 'Load'}
          </button>
        </form>
        <p className="muted">
          or drop an audio or video file here ·{' '}
          <button className="link" onClick={() => file.current?.click()}>
            browse
          </button>
        </p>
        {error && <p className="error">{error}</p>}
        {hasSongs && (
          <button className="btn ghost" onClick={() => set({ adding: false, error: null })}>
            Back
          </button>
        )}
        <input ref={file} type="file" accept="audio/*,video/*" hidden onChange={(e) => open(e.target.files)} />
      </div>
    </div>
  )
}
