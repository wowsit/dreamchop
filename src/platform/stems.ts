import { songById, useStore, type Id } from '../store'
import { decode } from '../audio/load'

/**
 * Stem separation: split a song into drums, bass, vocals and other, each one a new song
 * you can sample. Uses the local Demucs server (stems/docker-compose.yml), reached
 * through /stems on our dev server. Later (Electron) this can call a bundled separator.
 */
const NAMES: Record<string, string> = { drums: 'drums', bass: 'bass', vocals: 'vocals', other: 'melody & rest' }

export async function splitIntoStems(songId: Id) {
  const st = useStore.getState()
  const song = songById(st, songId)
  const media = st.media[songId]
  if (!song || !media) return
  st.set({ busy: 'Sending the song to the stem splitter…', error: null })
  try {
    const form = new FormData()
    form.append('file', media.blob, `${song.name}.mp3`)
    let res: Response
    try {
      res = await fetch('/stems/jobs', { method: 'POST', body: form })
    } catch {
      throw new Error('stems-offline')
    }
    if (!res.ok) throw new Error('stems-offline')
    const { id } = (await res.json()) as { id: string }
    const t0 = Date.now()
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000))
      const s = (await (await fetch(`/stems/jobs/${id}`)).json()) as { status: string; stems: string[]; error?: string }
      const secs = Math.round((Date.now() - t0) / 1000)
      if (s.status === 'error') throw new Error(`The stem splitter failed: ${s.error ?? 'unknown error'}`)
      if (s.status === 'done') {
        useStore.getState().set({ busy: 'Loading the stems…' })
        for (const stem of s.stems) {
          const blob = await (await fetch(`/stems/jobs/${id}/${stem}.mp3`)).blob()
          const buffer = await decode(blob)
          const newId = useStore.getState().addSong({ blob, buffer }, `${song.name.split(' - ')[0]} (${NAMES[stem] ?? stem})`, song.bpm, song.section)
          useStore.getState().update((p) => {
            const x = p.songs.find((y) => y.id === newId)
            if (!x) return
            x.key = song.key
            x.stemOf = song.id
            x.stem = stem as NonNullable<typeof x.stem>
          })
        }
        useStore.getState().set({ songId })
        return
      }
      useStore.getState().set({ busy: `Splitting into stems… ${secs}s (about 1–2 min per song minute)` })
    }
  } catch (e) {
    const msg = (e as Error).message
    useStore.getState().fail(
      msg === 'stems-offline' ? "Couldn't reach the stem splitter. Start it with: docker compose -f stems/docker-compose.yml up -d (see README)" : msg,
    )
  } finally {
    useStore.getState().set({ busy: null })
  }
}
