import { crc32 } from 'node:zlib'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Web Audio doesn't exist in Node: "decoding" gives a stand-in buffer whose duration is the blob's
// size, and fails for blobs that start with "BAD" (unreadable audio).
vi.mock('../audio/load', () => ({
  decode: vi.fn(async (b: Blob) => {
    const text = await b.text()
    if (text.startsWith('BAD')) throw new Error('unreadable')
    return { duration: b.size, fake: true } as unknown as AudioBuffer
  }),
}))

import { decode } from '../audio/load'
import { openProject, packProject } from './projectFile'
import { useStore, type Arrangement, type Media, type Project, type Track } from '../store'
import { arr, makeProject, makeSong, project, resetStore, richProject, st } from '../test/helpers'

const media = (text: string): Media => ({ blob: new Blob([text]), buffer: { duration: text.length } as AudioBuffer })

function load(p: Project, m: Record<string, Media> = {}) {
  resetStore(p)
  useStore.setState({ media: m })
}

/** Read the entries of a zip the plain way (local headers), to check other tools can open it. */
function readZip(buf: Uint8Array) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const out: { name: string; method: number; crc: number; data: Uint8Array }[] = []
  let p = 0
  while (dv.getUint32(p, true) === 0x04034b50) {
    const method = dv.getUint16(p + 8, true)
    const crc = dv.getUint32(p + 14, true)
    const size = dv.getUint32(p + 18, true)
    const nlen = dv.getUint16(p + 26, true)
    const xlen = dv.getUint16(p + 28, true)
    const name = new TextDecoder().decode(buf.subarray(p + 30, p + 30 + nlen))
    const data = buf.subarray(p + 30 + nlen + xlen, p + 30 + nlen + xlen + size)
    out.push({ name, method, crc, data })
    p += 30 + nlen + xlen + size
  }
  return out
}

/** A zip with deflated entries (like one made by another zip tool). */
async function deflatedZip(files: { name: string; data: Uint8Array }[]): Promise<Blob> {
  const enc = new TextEncoder()
  const local: Uint8Array[] = []
  const central: Uint8Array[] = []
  let off = 0
  for (const f of files) {
    const comp = new Uint8Array(await new Response(new Blob([f.data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    const name = enc.encode(f.name)
    const crc = crc32(f.data)
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true)
    lh.setUint16(4, 20, true)
    lh.setUint16(8, 8, true)
    lh.setUint32(14, crc, true)
    lh.setUint32(18, comp.length, true)
    lh.setUint32(22, f.data.length, true)
    lh.setUint16(26, name.length, true)
    local.push(new Uint8Array(lh.buffer), name, comp)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true)
    ch.setUint16(10, 8, true)
    ch.setUint32(16, crc, true)
    ch.setUint32(20, comp.length, true)
    ch.setUint32(24, f.data.length, true)
    ch.setUint16(28, name.length, true)
    ch.setUint32(42, off, true)
    central.push(new Uint8Array(ch.buffer), name)
    off += 30 + name.length + comp.length
  }
  const size = central.reduce((s, x) => s + x.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, off, true)
  return new Blob([...local, ...central, new Uint8Array(end.buffer)] as BlobPart[])
}

beforeEach(() => {
  vi.mocked(decode).mockClear()
})

describe('.dreamchop project file', () => {
  it('saving then opening gives the same project and audio back', async () => {
    const p = richProject()
    load(p, { s1: media('song one audio'), s2: media('drums stem'), kit1: media('kit') })
    const { blob, name } = await packProject()
    expect(name).toBe('Artist.dreamchop')

    resetStore()
    useStore.setState({ selectedClips: ['c1'], playhead: 9, kitOpen: true, selectedPad: 2, editing: { level: 'song' } })
    await openProject(blob)

    expect(project()).toEqual(p)
    expect(JSON.stringify(project())).toBe(JSON.stringify(p))
    expect(Object.keys(st().media).sort()).toEqual(['kit1', 's1', 's2'])
    expect(await st().media.s1.blob.text()).toBe('song one audio')
    expect(await st().media.s2.blob.text()).toBe('drums stem')
    expect(st().media.s1.buffer.duration).toBe('song one audio'.length)
    expect(decode).toHaveBeenCalledTimes(3)
    // opening starts fresh: first song open, nothing selected, no history
    expect(st()).toMatchObject({ songId: 's1', selectedClips: [], playhead: 0, kitOpen: false, selectedPad: null, editing: null, past: [], future: [] })
  })

  it('opening replaces the history, so undo can’t go back into the old project', async () => {
    load(richProject())
    const { blob } = await packProject()
    resetStore()
    st().update((x) => void (x.bpm = 140))
    await openProject(blob)
    st().undo()
    expect(project().bpm).toBe(96)
  })

  it('a song without audio stays, without sound', async () => {
    load(richProject(), { s1: media('audio') })
    const { blob } = await packProject()
    await openProject(blob)
    expect(project().songs).toHaveLength(3)
    expect(Object.keys(st().media)).toEqual(['s1'])
  })

  it('a song whose audio can’t be read stays, without sound', async () => {
    load(richProject(), { s1: media('BAD audio'), s2: media('ok') })
    const { blob } = await packProject()
    await openProject(blob)
    expect(project().songs).toHaveLength(3)
    expect(Object.keys(st().media)).toEqual(['s2'])
  })

  it('names the file after the first real song (not stems or kits)', async () => {
    load(makeProject([makeSong('k', [], { name: 'Kit - X', drums: [] }), makeSong('a', [], { name: 'Band - Song' })]))
    expect((await packProject()).name).toBe('Band.dreamchop')
    load(makeProject([]))
    expect((await packProject()).name).toBe('DreamChop project.dreamchop')
  })

  it('is a plain stored zip with correct CRCs and UTF-8 names', async () => {
    const p = makeProject([makeSong('s1', [], { name: 'Ünïcode – Sông' })])
    load(p, { s1: media('abc') })
    const { blob } = await packProject()
    expect(blob.type).toBe('application/zip')
    const entries = readZip(new Uint8Array(await blob.arrayBuffer()))
    expect(entries.map((e) => e.name)).toEqual(['project.json', 'audio/s1'])
    for (const e of entries) {
      expect(e.method).toBe(0)
      expect(e.crc).toBe(crc32(e.data))
    }
    const json = JSON.parse(new TextDecoder().decode(entries[0].data))
    expect(json).toEqual({ app: 'DreamChop', version: 1, project: p, beats: [] })
    expect(new TextDecoder().decode(entries[1].data)).toBe('abc')
  })

  it('opens zips with deflated entries too', async () => {
    const p = richProject()
    const enc = new TextEncoder()
    const blob = await deflatedZip([
      { name: 'project.json', data: enc.encode(JSON.stringify({ app: 'DreamChop', version: 1, project: p })) },
      { name: 'audio/s1', data: enc.encode('compressed audio '.repeat(50)) },
    ])
    await openProject(blob)
    expect(project()).toEqual(p)
    expect(await st().media.s1.blob.text()).toBe('compressed audio '.repeat(50))
  })

  it('carries the saved beats along; on opening yours win on the same name', async () => {
    const beat = (name: string, swing: number) => ({ name, res: 4, bars: 1, swing, human: 0, rows: [] })
    localStorage.setItem('dreamchop.myBeats', JSON.stringify([beat('Mine', 0.1), beat('Shared', 0.2)]))
    load(makeProject([]))
    const { blob } = await packProject()
    localStorage.setItem('dreamchop.myBeats', JSON.stringify([beat('Shared', 0.9), beat('Other', 0)]))
    await openProject(blob)
    expect(JSON.parse(localStorage.getItem('dreamchop.myBeats')!)).toEqual([beat('Shared', 0.9), beat('Other', 0), beat('Mine', 0.1)])
  })

  it('refuses files that are not DreamChop projects', async () => {
    const enc = new TextEncoder()
    const msg = "That file isn't a DreamChop project."
    await expect(openProject(new Blob(['just text, not a zip at all']))).rejects.toThrow(msg)
    await expect(openProject(await deflatedZip([{ name: 'other.txt', data: enc.encode('hi') }]))).rejects.toThrow(msg)
    await expect(openProject(await deflatedZip([{ name: 'project.json', data: enc.encode(JSON.stringify({ app: 'Other', project: { songs: [] } })) }]))).rejects.toThrow(msg)
    await expect(openProject(await deflatedZip([{ name: 'project.json', data: enc.encode(JSON.stringify({ app: 'DreamChop', project: {} })) }]))).rejects.toThrow(msg)
  })

  it('a refused file leaves the open project alone', async () => {
    const p = richProject()
    load(p)
    await openProject(new Blob(['nope'])).catch(() => {})
    expect(project()).toBe(p)
  })

  describe('older files are brought up to date (like restore)', () => {
    const fileOf = async (project: unknown) =>
      deflatedZip([{ name: 'project.json', data: new TextEncoder().encode(JSON.stringify({ app: 'DreamChop', version: 1, project })) }])

    it('a file without Kit or takes gets an empty Kit and no takes', async () => {
      const old = { ...makeProject([makeSong('a')]), kit: undefined, patterns: undefined }
      await openProject(await fileOf(old))
      expect(project().kit).toEqual({ pads: Array(16).fill(null) })
      expect(project().patterns).toEqual([])
      expect(project().songs.map((s) => s.id)).toEqual(['a'])
    })

    it('old master effects are dropped; a missing master gets volume 0', async () => {
      await openProject(await fileOf({ ...makeProject([]), master: { volume: -4, room: 0.3, tape: 0.2, glue: 1 } }))
      expect(project().master).toEqual({ volume: -4 })
      await openProject(await fileOf({ ...makeProject([]), master: undefined }))
      expect(project().master).toEqual({ volume: 0 })
    })

    it('arrangements missing time signatures, markers, loop or clip sounds get the defaults', async () => {
      const p = makeProject([])
      const a = p.arrangements[0] as Partial<Arrangement>
      delete a.timeSigs
      delete a.markers
      delete a.loop
      delete a.clipSounds
      await openProject(await fileOf(p))
      expect(arr()).toMatchObject({ timeSigs: [{ bar: 0, num: 4, den: 4 }], markers: [], loop: { start: 0, end: 16, on: false }, clipSounds: {}, clips: [] })
      expect(arr().tracks).toHaveLength(3)
    })

    it('tracks missing effects or automation get them', async () => {
      const p = makeProject([])
      const t = p.arrangements[0].tracks[0] as Partial<Track>
      delete t.automation
      delete (t.fx as Partial<Track['fx']>).sidechain
      delete (t.fx as Partial<Track['fx']>).distortion
      await openProject(await fileOf(p))
      expect(arr().tracks[0].automation).toEqual([])
      expect(arr().tracks[0].fx).toMatchObject({ sidechain: { from: null, amount: 0 }, distortion: 0 })
    })

    it('no arrangements, or an unknown open arrangement: the first one is opened', async () => {
      await openProject(await fileOf({ ...makeProject([]), arrangements: undefined, arrangementId: undefined }))
      expect(project().arrangements).toHaveLength(1)
      expect(project().arrangementId).toBe(project().arrangements[0].id)
      const p = makeProject([])
      p.arrangementId = 'gone'
      await openProject(await fileOf(p))
      expect(project().arrangementId).toBe(p.arrangements[0].id)
    })

    it('songs with short pad lists get 16 pads; stems from before grouping are grouped', async () => {
      const a = makeSong('a', [{ start: 0, end: 1, sound: {} }], { name: 'Band - Song' })
      a.pads = a.pads.slice(0, 9)
      const b = makeSong('b', [], { name: 'Band - Song (drums)' })
      await openProject(await fileOf(makeProject([a, b])))
      expect(project().songs[0].pads).toHaveLength(16)
      expect(project().songs[0].pads[0]).toEqual({ start: 0, end: 1, sound: {} })
      expect(project().songs[1]).toMatchObject({ stemOf: 'a', stem: 'drums', name: 'Band (drums)' })
    })

    it('the opened project works with editing and undo', async () => {
      await openProject(await fileOf({ ...makeProject([]), kit: undefined, patterns: undefined }))
      st().update((x) => void x.patterns.push({ id: 'p', name: 'P', color: '#fff', bank: 'kit', length: 4, hits: [] }))
      expect(project().patterns).toHaveLength(1)
      st().undo()
      expect(project().patterns).toEqual([])
    })

    it('songs must be a list', async () => {
      await expect(openProject(await fileOf({ songs: 'nope' }))).rejects.toThrow("That file isn't a DreamChop project.")
    })
  })
})
