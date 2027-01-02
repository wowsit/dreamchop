import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  get: vi.fn(async (k: string) => structuredClone(db.get(k))),
  set: vi.fn(async (k: string, v: unknown) => void db.set(k, structuredClone(v))),
  del: vi.fn(async (k: string) => void db.delete(k)),
  clear: vi.fn(async () => db.clear()),
}))
vi.mock('../audio/load', () => ({ decode: vi.fn(async (b: Blob) => ({ duration: b.size }) as AudioBuffer) }))
vi.mock('../audio/exportMix', () => ({ encodeMp3Async: vi.fn() }))

// The account: what supabase/schema.sql does, in memory.
type Row = { name: string; data: unknown; rev: number; save_id: string }
const server = vi.hoisted(() => ({ rows: new Map<string, unknown>(), files: new Map<string, Blob>(), down: false, loseAnswer: false, uploads: 0, user: (_: unknown) => {} }))
const rows = server.rows as Map<string, Row>
vi.mock('./account', () => {
  class AccountError extends Error {
    constructor(m: string, readonly full = false) {
      super(m)
    }
  }
  const up = () => {
    if (server.down) throw new AccountError('offline')
  }
  const sent = (ok: boolean) => {
    if (server.loseAnswer) {
      server.loseAnswer = false
      throw new AccountError('offline')
    }
    return ok
  }
  const rows = server.rows as Map<string, Row>
  return {
    ACCOUNTS: true,
    AccountError,
    hasSession: () => false,
    signOut: async () => {},
    watchUser: async (f: (u: unknown) => void) => void (server.user = f),
    cloud: {
      get: async (id: string) => (up(), structuredClone(rows.get(id)) ?? null),
      head: async (id: string) => (up(), rows.get(id) ?? null),
      add: async (id: string, s: Row) => {
        up()
        if (rows.has(id)) return sent(false)
        rows.set(id, structuredClone(s))
        return sent(true)
      },
      change: async (id: string, rev: number, s: Row) => {
        up()
        if (rows.get(id)?.rev !== rev) return sent(false)
        rows.set(id, structuredClone(s))
        return sent(true)
      },
      remove: async (id: string) => void rows.delete(id),
      upload: async (p: string, b: Blob) => (up(), server.uploads++, void server.files.set(p, b)),
      download: async (p: string) => {
        up()
        if (!server.files.has(p)) throw new AccountError('gone')
        return server.files.get(p)!
      },
      folder: async (p: string) => [...new Set([...server.files.keys()].filter((f) => f.startsWith(`${p}/`)).map((f) => f.slice(p.length + 1).split('/')[0]))],
      removeFiles: async (ps: string[]) => ps.forEach((p) => server.files.delete(p)),
      deleteAccount: async () => rows.clear(),
    },
  }
})

vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' })
import { storage } from '../platform/storage'
import { makeProject, makeSong, project, resetStore, st } from '../test/helpers'
import { connect, deleteAccount, leaveProject, openFromAccount, removeProject, save, startCloud, startNew, useCloud } from './sync'

const ANN = { id: 'ann', email: 'ann@example.com' }
const link = () => useCloud.getState().link
const song = (id: string, text: string) => {
  const s = makeSong(id, [{ start: 1, end: 2, sound: {} }])
  return { s, media: { [id]: { blob: new Blob([text]), buffer: { duration: text.length } as AudioBuffer } } }
}
/** Work on a project with these songs. */
function work(...songs: ReturnType<typeof song>[]) {
  resetStore(makeProject(songs.map((x) => x.s)))
  st().set({ media: Object.assign({}, ...songs.map((x) => x.media)) })
}
const edit = (bpm: number) => st().update((p) => void (p.bpm = bpm))
const bpmIn = (id: string) => (rows.get(id)!.data as { project: { bpm: number } }).project.bpm

await startCloud()
await connect()
beforeEach(async () => {
  await save()
  rows.clear()
  server.files.clear()
  Object.assign(server, { down: false, loseAnswer: false, uploads: 0 })
  useCloud.setState({ user: ANN, link: null, state: 'idle' })
  resetStore()
})

describe('projects in the account', () => {
  it('saves nothing without an account, or while the project is empty', async () => {
    await save()
    expect(rows.size).toBe(0)
    useCloud.setState({ user: null })
    work(song('a', 'sound'))
    await save()
    expect(rows.size + server.files.size).toBe(0)
  })

  it('brings a project made before signing in into the account, and back on another device', async () => {
    work(song('a', 'sound a'), song('b', 'sound b'))
    edit(123)
    await save()
    const id = link()!.id
    const made = project()
    expect(server.files.size).toBe(2)
    // Another device.
    await storage.clearAll()
    useCloud.setState({ link: null })
    resetStore()
    await openFromAccount(id)
    expect(project()).toEqual(made)
    expect(await st().media.b.blob.text()).toBe('sound b')
    expect(link()).toMatchObject({ id, rev: 1, dirty: false })
    expect((await storage.loadProject())!.bpm).toBe(123)
    // Going on there saves without sending the audio again.
    edit(124)
    await save()
    expect(bpmIn(id)).toBe(124)
    expect(server.uploads).toBe(2)
  })

  it('removes the files of a deleted song, and sends them again after undo', async () => {
    work(song('a', 'sound a'), song('b', 'sound b'))
    edit(100)
    await save()
    st().removeSong('b')
    await save()
    expect(server.files.size).toBe(1)
    st().undo()
    await save()
    expect(server.files.size).toBe(2)
  })

  it('keeps both versions when another device saved in between', async () => {
    work(song('a', 'sound'))
    edit(100)
    await save()
    const id = link()!.id
    rows.set(id, { ...rows.get(id)!, rev: 2, save_id: 'other device' })
    edit(111)
    await save()
    expect(bpmIn(id)).toBe(100)
    expect(link()!.id).not.toBe(id)
    expect(bpmIn(link()!.id)).toBe(111)
    expect(st().error).toMatch(/another device/)
  })

  it('does not take its own save for another device when the answer got lost', async () => {
    work(song('a', 'sound'))
    server.loseAnswer = true
    edit(100)
    expect(await save()).toBe(true)
    server.loseAnswer = true
    edit(101)
    expect(await save()).toBe(true)
    expect(rows.size).toBe(1)
    expect(bpmIn(link()!.id)).toBe(101)
  })

  it('keeps changes for later when the account is away, and never opens something else over them', async () => {
    work(song('a', 'sound'))
    edit(100)
    await save()
    const first = link()!.id
    await startNew()
    expect(project().songs).toHaveLength(0)
    work(song('c', 'sound c'))
    edit(90.5)
    server.down = true
    expect(await save()).toBe(false)
    expect(link()!.dirty).toBe(true)
    await expect(openFromAccount(first)).rejects.toThrow()
    expect(project().songs[0].id).toBe('c')
    server.down = false
    await openFromAccount(first)
    expect(project().songs[0].id).toBe('a')
    expect(rows.size).toBe(2)
  })

  it("leaves someone else's project on this computer alone", async () => {
    work(song('a', 'sound'))
    edit(100)
    await save()
    const id = link()!.id
    useCloud.setState({ user: { id: 'bob', email: '' } })
    edit(50)
    await save()
    expect(rows.size).toBe(1)
    expect(bpmIn(id)).toBe(100)
  })

  it('opens the newer version after signing in, unless this copy was changed', async () => {
    work(song('a', 'sound'))
    edit(100)
    await save()
    const id = link()!.id
    const newer = structuredClone(rows.get(id)!)
    ;(newer.data as { project: { bpm: number } }).project.bpm = 77
    rows.set(id, { ...newer, rev: 2, save_id: 'x' })
    server.user(ANN)
    await vi.waitFor(() => expect(project().bpm).toBe(77))
    expect(rows.size).toBe(1)
  })

  it('a project file opened over it becomes its own project', async () => {
    work(song('a', 'sound'))
    edit(100)
    await save()
    const id = link()!.id
    await leaveProject()
    work(song('z', 'other'))
    edit(60)
    await save()
    expect(bpmIn(id)).toBe(100)
    expect(rows.size).toBe(2)
  })

  it('does not open a project with missing audio', async () => {
    work(song('a', 'sound'))
    edit(100)
    await save()
    const id = link()!.id
    await startNew()
    server.files.clear()
    await expect(openFromAccount(id)).rejects.toThrow('gone')
    expect(link()).toBeNull()
  })

  it('deletes a project, and the whole account, with their files', async () => {
    work(song('a', 'sound'))
    edit(100)
    await save()
    await removeProject(link()!.id)
    expect(rows.size + server.files.size + project().songs.length).toBe(0)
    work(song('a', 'sound'))
    edit(100)
    await save()
    await deleteAccount()
    expect(rows.size + server.files.size).toBe(0)
    expect(project().songs).toHaveLength(1)
    expect(useCloud.getState()).toMatchObject({ user: null, link: null })
  })
})
