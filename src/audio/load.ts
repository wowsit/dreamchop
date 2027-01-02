import * as Tone from 'tone'
import { useStore, type Song } from '../store'
import { suggestZone } from './onsets'

export async function decode(blob: Blob): Promise<AudioBuffer> {
  return Tone.getContext().rawContext.decodeAudioData(await blob.arrayBuffer())
}

/**
 * Find the tempo, folded into a normal 70-140 range (detectors often hear double or half time).
 * The detector already does its counting in its own worker (main thread blocked about 6 ms).
 */
async function detectBpm(buffer: AudioBuffer): Promise<number | null> {
  try {
    const { guess } = await import('web-audio-beat-detector') // only needed when a song is added
    let bpm = (await guess(buffer)).bpm
    while (bpm > 140) bpm /= 2
    while (bpm < 70) bpm *= 2
    return bpm
  } catch {
    return null // no clear beat: that's fine
  }
}

/** Decode any audio/video file the browser understands and add it as a new song. */
export async function importSong(blob: Blob, name: string, from?: Song['from']) {
  const st = useStore.getState()
  st.set({ busy: 'Reading the song…', error: null })
  try {
    const buffer = await decode(blob)
    let bpm = await detectBpm(buffer)
    st.set({ busy: 'Finding a good part…' })
    await new Promise((r) => setTimeout(r, 0)) // let the message paint
    const zone = suggestZone(buffer, bpm)
    if (bpm) {
      // The section is 4 bars ending on the next downbeat: its length gives an exact tempo.
      let exact = (16 * 60) / (zone.end - zone.start)
      while (exact > 140) exact /= 2
      while (exact < 70) exact *= 2
      if (Math.abs(exact - bpm) / bpm < 0.04) bpm = exact
    }
    const id = st.addSong({ blob, buffer }, name, bpm, zone, from)
    // Key detection runs after, so the song shows up right away.
    // Off the main thread, so the app keeps responding meanwhile.
    import('./keyAsync').then(async ({ detectKeyAsync }) => {
      const key = await detectKeyAsync(buffer)
      if (key) useStore.getState().update((p) => {
        const s = p.songs.find((x) => x.id === id)
        if (s) s.key = key
      })
    }).catch(() => {})
    return true
  } catch {
    st.fail("That file couldn't be read. Try an MP3, WAV or video file.")
    return false
  } finally {
    st.set({ busy: null })
  }
}
