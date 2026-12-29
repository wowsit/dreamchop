import { get, set } from 'idb-keyval'
import { useStore } from '../store'
import { loadBlob } from './load'

/** Autosave the project to the browser (IndexedDB) and bring it back next visit. */
const KEY = 'dreamchop-project-v2'
type S = ReturnType<typeof useStore.getState>
const SAVED = ['zone', 'cuts', 'picks', 'chopMode', 'autoAmount', 'evenParts', 'pads', 'modules', 'pattern', 'bpm', 'swing', 'effects'] as const
type Saved = { name: string; blob: Blob } & Pick<S, (typeof SAVED)[number]>

export async function restore() {
  const saved = await get<Saved>(KEY).catch(() => undefined)
  if (!saved?.blob) return
  if (!(await loadBlob(saved.blob, saved.name))) return
  const { name: _n, blob: _b, ...rest } = saved
  useStore.getState().set(rest)
}

let timer: ReturnType<typeof setTimeout> | undefined
export function startAutosave() {
  useStore.subscribe((s, prev) => {
    if (!s.source) return
    if (s.source === prev.source && SAVED.every((k) => s[k] === prev[k])) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      const st = useStore.getState()
      if (!st.source) return
      const data = Object.fromEntries(SAVED.map((k) => [k, st[k]]))
      set(KEY, { name: st.source.name, blob: st.source.blob, ...data })
    }, 800)
  })
}
