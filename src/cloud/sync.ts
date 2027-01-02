import { create } from 'zustand'
import { newProject, useStore, type Id, type Project } from '../store'
import { storage } from '../platform/storage'
import { savingHere, saveNow } from '../project/persist'
import { joinBeats, projectName, showProject } from '../project/projectFile'
import { myBeats } from '../project/drums'
import { upgradeProject } from '../project/upgrade'
import { ACCOUNTS, AccountError, cloud, hasSession, signOut, watchUser, type Stored, type User } from './account'
import { hash, pack, unpack } from './sound'

/**
 * Keeps the open project in the account too, for people who are signed in. The browser's own copy
 * (project/persist.ts) always comes first and works the same with or without an account.
 */

/** Which project in the account the open one is. Kept in the browser next to the project. */
export type Link = {
  id: string
  user: string
  name: string
  /** The version this copy is based on. 0 = not in the account yet. */
  rev: number
  /** Changed since it was last saved there. */
  dirty: boolean
  /** Each song's file there, and the hash of the audio here it was made from. */
  audio: Record<Id, { hash: string; info: Stored }>
}
type Sync = {
  user: User | null
  link: Link | null
  state: 'idle' | 'saving' | 'saved' | 'failed'
}
export const useCloud = create<Sync>(() => ({ user: null, link: null, state: 'idle' }))
const now = () => useCloud.getState()
const app = () => useStore.getState()

const WAIT = 8000
const RETRY = 60000
let timer: ReturnType<typeof setTimeout> | undefined
/** Counts changes, to notice the ones made while a save is running. */
let edits = 0

async function setLink(link: Link | null) {
  useCloud.setState({ link })
  await storage.saveLink(link)
}

/** One thing at a time: a save never runs while another project is being opened. */
let line: Promise<unknown> = Promise.resolve()
function queue<T>(job: () => Promise<T>): Promise<T> {
  const p = line.then(job)
  line = p.catch(() => {})
  return p
}

const isEmpty = (p: Project) => !p.songs.length && !p.patterns.length
/** The open project belongs to someone else's account on this computer: it is left alone. */
export const isOthers = (s: Pick<Sync, 'user' | 'link'>) => !!s.user && !!s.link && s.link.user !== s.user.id

// ---------- saving ----------

function later(ms: number) {
  if (!now().user || isOthers(now())) return
  timer ??= setTimeout(() => void save(), ms)
}

/** Save now if something changed. Says whether everything is in the account. */
export function save(): Promise<boolean> {
  clearTimeout(timer)
  timer = undefined
  return queue(push)
}

let told = ''
async function push(): Promise<boolean> {
  const { user } = now()
  if (!user || !savingHere() || isOthers(now())) return false
  if (!now().link && isEmpty(app().project)) return true
  if (now().link?.dirty === false) return true
  useCloud.setState({ state: 'saving' })
  try {
    if (!now().link) await setLink({ id: crypto.randomUUID(), user: user.id, name: projectName(app().project), rev: 0, dirty: true, audio: {} })
    if (!(await write(user))) {
      // Changed on another device too: keep both.
      const old = now().link!
      const name = `${old.name.slice(0, 180)} (copy)`
      await setLink({ ...old, id: crypto.randomUUID(), name, rev: 0, audio: {} })
      await write(user)
      app().fail(`This project was also changed on another device. What you have here is now “${name}”.`)
    }
    told = ''
    useCloud.setState({ state: 'saved' })
    if (now().link?.dirty) later(WAIT)
    return true
  } catch (e) {
    useCloud.setState({ state: 'failed' })
    const text = e instanceof AccountError ? e.message : "Your project couldn't be saved to your account. It is still saved in this browser."
    if (!(e instanceof AccountError)) console.error(e)
    // Once, not every minute.
    if (text !== told) app().fail(text)
    told = text
    if (!(e instanceof AccountError && e.full)) later(RETRY)
    return false
  }
}

/** Write the open project. False when the account has a newer version than this one is based on. */
async function write(user: User): Promise<boolean> {
  const link = now().link!
  const at = edits
  const { project, media } = app()
  const folder = `${user.id}/${link.id}`
  const audio: Link['audio'] = {}
  for (const song of project.songs) {
    const m = media[song.id]
    const known = link.audio[song.id]
    if (!m?.blob.size) {
      // Its audio couldn't be read here: the one in the account stays.
      if (known) audio[song.id] = known
      continue
    }
    const h = await hash(m.blob)
    if (known?.hash === h) {
      audio[song.id] = known
      continue
    }
    const packed = await pack(m.blob, m.buffer)
    const file = packed.info.frames ? `${h}-mp3` : h
    await cloud.upload(`${folder}/${file}`, packed.blob)
    audio[song.id] = { hash: h, info: { ...packed.info, file } }
  }
  const infos = Object.fromEntries(Object.entries(audio).map(([id, a]) => [id, a.info]))
  const save_id = crypto.randomUUID()
  // The name can be changed while this runs, so it is read only now.
  const row = { name: now().link!.name, data: { version: 1 as const, project, audio: infos, beats: myBeats() }, rev: link.rev + 1, save_id }
  const send = () => (link.rev ? cloud.change(link.id, link.rev, row) : cloud.add(link.id, row))
  // No answer doesn't mean it wasn't saved: try once more, then look who wrote the newest version.
  const ok = await send().catch((e) => {
    if (e instanceof AccountError && e.full) throw e
    return send()
  })
  if (!ok) {
    const head = await cloud.head(link.id)
    if (!head) {
      // Deleted on another device, but still being worked on here: it comes back.
      await setLink({ ...link, rev: 0, audio: {} })
      return write(user)
    }
    if (head.save_id !== save_id) return false
  }
  await setLink({ ...now().link!, rev: row.rev, audio, dirty: edits !== at })
  // Files nothing uses any more. If this fails, the next save does it.
  const used = new Set(Object.values(audio).map((a) => a.info.file))
  await cloud
    .folder(folder)
    .then((all) => cloud.removeFiles(all.filter((f) => !used.has(f)).map((f) => `${folder}/${f}`)))
    .catch(() => {})
  return true
}

// ---------- opening ----------

/** Put another project in place of the open one. The link is off meanwhile, so nothing can be saved over the wrong one. */
async function swap(project: Project, audio: Record<Id, Blob>, link: () => Promise<Link | null>) {
  await setLink(null)
  clearTimeout(timer)
  timer = undefined
  await showProject(project, audio)
  await saveNow()
  const next = await link()
  // Changes made while this was being stored count as changes.
  await setLink(next && { ...next, dirty: app().project !== project })
  useCloud.setState({ state: next ? 'saved' : 'idle' })
  if (now().link?.dirty) later(WAIT)
}

async function load(id: string, user: User) {
  const row = await cloud.get(id)
  if (!row) throw new AccountError('This project was deleted on another device.')
  const { project, audio, beats } = row.data
  upgradeProject(project)
  joinBeats(beats)
  const blobs: Record<Id, Blob> = {}
  for (const song of project.songs) {
    const info = audio[song.id]
    if (info) blobs[song.id] = await unpack(await cloud.download(`${user.id}/${id}/${info.file}`), info)
  }
  return {
    project,
    blobs,
    link: async (): Promise<Link> => {
      const known: Link['audio'] = {}
      for (const [song, blob] of Object.entries(blobs)) known[song] = { hash: await hash(blob), info: audio[song] }
      return { id, user: user.id, name: row.name, rev: row.rev, dirty: false, audio: known }
    },
  }
}

/** The open project is safe in the account (or there is nothing to lose). */
async function settle() {
  if (isOthers(now())) return // asked before (Account.tsx)
  if (!(await push())) throw new AccountError("The project that is open now couldn't be saved to your account, so it stays open.")
}

export const openFromAccount = (id: string) =>
  queue(async () => {
    const user = now().user
    if (!user) return
    if (now().link?.id === id && !isOthers(now())) return
    const next = await load(id, user)
    await settle()
    await swap(next.project, next.blobs, next.link)
  })

export const startNew = () =>
  queue(async () => {
    await settle()
    await swap(newProject(), {}, async () => null)
  })

/** Before a project file replaces the open project: that one stays as it is in the account. */
export const leaveProject = () =>
  queue(async () => {
    if (now().user) await push()
    await setLink(null)
  })

/** Take over a project someone else left in this browser. */
export const adopt = async () => {
  await queue(() => setLink(null))
  return save()
}

// ---------- the account ----------

export const rename = (id: string, name: string) =>
  queue(async () => {
    await cloud.rename(id, name)
    const { link } = now()
    if (link?.id === id) await setLink({ ...link, name })
  })

export const removeProject = (id: string) =>
  queue(async () => {
    const { user, link } = now()
    if (!user) return
    await cloud.removeFiles((await cloud.folder(`${user.id}/${id}`)).map((f) => `${user.id}/${id}/${f}`))
    await cloud.remove(id)
    if (link?.id === id) await swap(newProject(), {}, async () => null)
  })

/** keep: the open project stays in this browser. */
export const leaveAccount = (keep: boolean) =>
  queue(async () => {
    if (!keep) await settle()
    await signOut()
    useCloud.setState({ user: null, state: 'idle' })
    if (!keep) await swap(newProject(), {}, async () => null)
  })

/** Delete the account with everything in it. The open project stays in this browser. */
export const deleteAccount = () =>
  queue(async () => {
    const { user } = now()
    if (!user) return
    for (const folder of await cloud.folder(user.id)) {
      const all = await cloud.folder(`${user.id}/${folder}`)
      await cloud.removeFiles(all.map((f) => `${user.id}/${folder}/${f}`))
    }
    await cloud.deleteAccount()
    if (!isOthers(now())) await setLink(null)
    await signOut()
    useCloud.setState({ user: null, state: 'idle' })
  })

/** After signing in, and when the app opens: bring this copy and the account together. */
const meet = (user: User) =>
  queue(async () => {
    const { link } = now()
    if (link && link.user === user.id && link.rev && !link.dirty && savingHere()) {
      const head = await cloud.head(link.id)
      const at = edits
      if (head && head.rev > link.rev) {
        app().set({ busy: 'Opening your project…' })
        try {
          const next = await load(link.id, user)
          // Worked on meanwhile: then saving sorts it out, and nothing is lost.
          if (edits === at) await swap(next.project, next.blobs, next.link)
        } finally {
          app().set({ busy: null })
        }
      }
      useCloud.setState({ state: 'saved' })
    }
    await push()
  })

let watching: Promise<void> | undefined
/** Loads what accounts need (only for people who use one). */
export const connect = () =>
  (watching ??= watchUser((user) => {
    useCloud.setState({ user, state: 'idle' })
    if (user) meet(user).catch((e) => app().fail((e as Error).message))
  }).catch((e) => {
    watching = undefined
    throw e
  }))

/** Once the project is back from the browser's storage. */
export async function startCloud() {
  if (!ACCOUNTS) return
  useCloud.setState({ link: await storage.loadLink() })
  useStore.subscribe((s, prev) => {
    const sound = s.media !== prev.media && s.project.songs.some((x) => s.media[x.id]?.blob !== prev.media[x.id]?.blob)
    if (s.project === prev.project && !sound) return
    edits++
    const { link } = now()
    if (link && !link.dirty) void setLink({ ...link, dirty: true })
    later(WAIT)
  })
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && timer !== undefined && void save())
  if (!hasSession()) return
  const q = new URLSearchParams(location.search)
  await connect().catch(() => app().fail("Your account can't be reached right now. Your project is still saved in this browser."))
  if (q.has('error')) {
    history.replaceState(null, '', location.pathname)
    if (q.get('error') !== 'access_denied') app().fail("Signing in didn't work. Please try again.")
  }
}
