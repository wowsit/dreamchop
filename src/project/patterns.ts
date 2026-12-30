import { useStore, PAD_COLORS, KIT_ID, type Hit, type Id, type Pattern } from '../store'
import { uid } from './sound'

const st = () => useStore.getState()

// ---------- Kit ----------

/** Put a song's pad on a Kit pad (linked by default). */
export function setKitPad(slot: number, songId: Id, pad: number) {
  st().update((p) => {
    p.kit.pads[slot] = { songId, pad, linked: true }
  })
}

export function clearKitPad(slot: number) {
  st().update((p) => {
    p.kit.pads[slot] = null
  })
}

/** Unlink: the Kit pad keeps its own copy, so edits no longer go to the song's pad. Link: points at the song pad again. */
export function setKitLinked(slot: number, linked: boolean) {
  st().update((p) => {
    const kp = p.kit.pads[slot]
    if (!kp) return
    if (!linked) {
      const src = p.songs.find((s) => s.id === kp.songId)?.pads[kp.pad]
      kp.cut = kp.cut ?? (src ? JSON.parse(JSON.stringify(src)) : undefined)
    }
    kp.linked = linked
  })
}

// ---------- Patterns ----------

export function newPattern(bank: Id, bars = 1, beatsPerBar = 4, kind = 'Take'): Id {
  const id = uid()
  st().update((p) => {
    const n = p.patterns.filter((x) => x.name.startsWith(kind + ' ')).length + 1
    p.patterns.push({ id, name: `${kind} ${n}`, color: PAD_COLORS[(n - 1) % PAD_COLORS.length], bank, length: bars * beatsPerBar, hits: [] })
  })
  st().set({ patternId: id })
  return id
}

/** A new piano take that plays one pad as notes, and opens it. */
export function newPianoTake(bank: Id, pad: number, bars = 2, beatsPerBar = 4): Id {
  const id = uid()
  st().update((p) => {
    const n = p.patterns.filter((x) => x.piano).length + 1
    p.patterns.push({ id, name: `Piano ${n}`, color: PAD_COLORS[pad % PAD_COLORS.length], bank, length: bars * beatsPerBar, hits: [], piano: { pad } })
  })
  st().set({ patternId: id, piano: id })
  return id
}

export function patternById(id: Id | null): Pattern | undefined {
  return id ? st().project.patterns.find((x) => x.id === id) : undefined
}

export function updatePattern(id: Id, recipe: (pat: Pattern) => void, key?: string) {
  st().update((p) => {
    const pat = p.patterns.find((x) => x.id === id)
    if (pat) recipe(pat)
  }, key)
}

export function addHit(id: Id, pad: number, beat: number, key?: string): Id {
  const hid = uid()
  updatePattern(id, (pat) => {
    // A new hit of the same pad cuts the one before it.
    for (const h of pat.hits) if (h.pad === pad && h.beat < beat && h.length && h.beat + h.length > beat) h.length = beat - h.beat
    pat.hits.push({ id: hid, pad, beat })
    pat.hits.sort((a, b) => a.beat - b.beat)
  }, key)
  return hid
}

export function removeHits(id: Id, ids: Id[], key?: string) {
  updatePattern(id, (pat) => {
    pat.hits = pat.hits.filter((h) => !ids.includes(h.id))
  }, key)
}

export function setHit(id: Id, hid: Id, patch: Partial<Hit>, key?: string) {
  updatePattern(id, (pat) => {
    const h = pat.hits.find((x) => x.id === hid)
    if (h) Object.assign(h, patch)
    pat.hits.sort((a, b) => a.beat - b.beat)
  }, key)
}

export function duplicatePattern(id: Id): Id | undefined {
  const src = patternById(id)
  if (!src) return
  const nid = uid()
  st().update((p) => {
    p.patterns.push({ ...JSON.parse(JSON.stringify(src)), id: nid, name: `${src.name} copy`, hits: src.hits.map((h) => ({ ...h, id: uid() })) })
  })
  st().set({ patternId: nid })
  return nid
}

/** Delete a pattern and every block of it in the playlist. */
export function deletePattern(id: Id) {
  st().update((p) => {
    p.patterns = p.patterns.filter((x) => x.id !== id)
    for (const a of p.arrangements) a.clips = a.clips.filter((c) => c.patternId !== id)
  })
  if (st().patternId === id) st().set({ patternId: st().project.patterns[0]?.id ?? null })
}

export const isKit = (bank: Id) => bank === KIT_ID
