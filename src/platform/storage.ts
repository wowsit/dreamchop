import { clear, del, get, set } from 'idb-keyval'
import type { Id, Project } from '../project/types'
import type { Link } from '../cloud/sync'
import { MODEL_CACHE } from '../stems/model'

/**
 * All saving and loading goes through here. In the browser it uses IndexedDB.
 * In a desktop app (Electron) this file is the only one that needs to change:
 * the project becomes a file on disk and each song's audio a file next to it.
 */
export interface ProjectStorage {
  loadProject(): Promise<Project | null>
  saveProject(p: Project): Promise<void>
  loadAudio(id: Id): Promise<Blob | null>
  saveAudio(id: Id, blob: Blob): Promise<void>
  deleteAudio(id: Id): Promise<void>
  /** Which project in the account this is (null = none). */
  loadLink(): Promise<Link | null>
  saveLink(link: Link | null): Promise<void>
  /** The old single-song format, for moving it over once. */
  loadLegacy(): Promise<unknown>
  clearLegacy(): Promise<void>
  /** Delete the project, every song's audio and the stem splitter. */
  clearAll(): Promise<void>
}

const PROJECT = 'dreamchop-project-v3'
const AUDIO = (id: Id) => `dreamchop-audio-${id}`
const LINK = 'dreamchop-account-link'
const LEGACY = 'dreamchop-project-v2'

export const storage: ProjectStorage = {
  loadProject: async () => (await get<Project>(PROJECT).catch(() => undefined)) ?? null,
  saveProject: (p) => set(PROJECT, p),
  loadAudio: async (id) => (await get<Blob>(AUDIO(id)).catch(() => undefined)) ?? null,
  saveAudio: (id, blob) => set(AUDIO(id), blob),
  deleteAudio: (id) => del(AUDIO(id)),
  loadLink: async () => (await get<Link>(LINK).catch(() => undefined)) ?? null,
  saveLink: (link) => (link ? set(LINK, link) : del(LINK)),
  loadLegacy: () => get(LEGACY).catch(() => undefined),
  clearLegacy: () => del(LEGACY),
  clearAll: () => Promise.all([clear(), import('../audio/renderCache').then((m) => m.clearRenders()), globalThis.caches?.delete(MODEL_CACHE)]).then(() => {}),
}

// Ask the browser not to clear our storage when space runs low.
navigator.storage?.persist?.().catch(() => {})
