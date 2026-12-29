import * as Tone from 'tone'
import { guess } from 'web-audio-beat-detector'
import { useStore } from '../store'
import { suggestZone } from './onsets'

/** Decode any audio/video file the browser understands and make it the current song. */
export async function loadBlob(blob: Blob, name: string) {
  const st = useStore.getState()
  st.set({ busy: 'Reading the song…', error: null })
  try {
    const buffer = await Tone.getContext().rawContext.decodeAudioData(await blob.arrayBuffer())
    let bpm: number | null = null
    try {
      bpm = (await guess(buffer)).bpm
      // Detectors often hear double or half time: keep it in a normal 70-140 range.
      while (bpm > 140) bpm /= 2
      while (bpm < 70) bpm *= 2
    } catch {
      bpm = null // no clear beat: that's fine
    }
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
    st.setSource({ name, blob, buffer }, bpm, zone)
    return true
  } catch {
    st.fail("That file couldn't be read. Try an MP3, WAV or video file.")
    return false
  } finally {
    st.set({ busy: null })
  }
}
