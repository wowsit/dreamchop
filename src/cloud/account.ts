import type { SupabaseClient } from '@supabase/supabase-js'
import type { Id, Project } from '../project/types'
import type { MyBeat } from '../project/drums'

/**
 * The one file that talks to Supabase (sign-in, projects, audio files). The address and key are
 * public; who may see what is decided by the rules in supabase/schema.sql. Without them in the
 * build there are no accounts, and the app only saves in the browser.
 */
const URL_ = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_KEY
export const ACCOUNTS = !!(URL_ && KEY)

const SESSION = 'dreamchop.account'
const BUCKET = 'songs'

export type User = { id: string; email: string }
/** One song's audio in the account. frames and rate: stored as MP3, see sound.ts. */
export type Stored = { file: string; type: string; frames?: number; rate?: number }
export type CloudData = { version: 1; project: Project; audio: Record<Id, Stored>; beats: MyBeat[] }
export type Listed = { id: string; name: string; updated_at: string }
export type Save = { name: string; data: CloudData; rev: number; save_id: string }

/** Said to the person as it is. `full`: trying again won't help. */
export class AccountError extends Error {
  constructor(message: string, readonly full = false) {
    super(message)
  }
}
const OFFLINE = "Your account can't be reached right now. Your project is still saved in this browser."
const FULL = 'Your account is full. Delete a project you no longer need, or take a song out of this one.'
function check(error: unknown): void {
  if (!error) return
  console.error(error)
  const e = error as { code?: string; message?: string }
  const text = e.message ?? ''
  if (e.code === '42501' || /row-level security/i.test(text)) throw new AccountError(FULL, true)
  if (e.code === '23514' || /maximum allowed size/i.test(text)) throw new AccountError('This project is too big for your account. Use shorter songs.', true)
  throw new AccountError(OFFLINE)
}

let client: Promise<SupabaseClient> | undefined
/** Only downloaded by people who use an account. */
const sb = () =>
  (client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL_!, KEY!, { auth: { flowType: 'pkce', storageKey: SESSION, persistSession: true, detectSessionInUrl: true } }),
  ))

/** Signed in before, or just coming back from Google. */
export const hasSession = () => !!localStorage.getItem(SESSION) || /[?&](code|error)=/.test(location.search)

/** Calls back with who is signed in, now and after every change. */
export async function watchUser(change: (u: User | null) => void) {
  const c = await sb()
  let last: string | null | undefined
  c.auth.onAuthStateChange((_, session) => {
    const u = session?.user
    if ((u?.id ?? null) === last) return
    last = u?.id ?? null
    // Supabase can't be called from inside this callback.
    setTimeout(() => change(u ? { id: u.id, email: u.email ?? '' } : null), 0)
  })
}

/** Leaves the page to sign in with Google, which then comes back here. */
export async function signIn() {
  const { error } = await (await sb()).auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.origin + import.meta.env.BASE_URL, queryParams: { prompt: 'select_account' } },
  })
  check(error)
}
export async function signOut() {
  await (await sb()).auth.signOut({ scope: 'local' })
}

const table = async () => (await sb()).from('projects')
const files = async () => (await sb()).storage.from(BUCKET)

export const cloud = {
  async list(): Promise<Listed[]> {
    const { data, error } = await (await table()).select('id, name, updated_at').order('updated_at', { ascending: false })
    check(error)
    return data ?? []
  },
  async get(id: string): Promise<{ name: string; data: CloudData; rev: number } | null> {
    const { data, error } = await (await table()).select('name, data, rev').eq('id', id).maybeSingle()
    check(error)
    return data
  },
  async head(id: string): Promise<{ rev: number; save_id: string } | null> {
    const { data, error } = await (await table()).select('rev, save_id').eq('id', id).maybeSingle()
    check(error)
    return data
  },
  /** False when it is there already. */
  async add(id: string, save: Save): Promise<boolean> {
    const { error } = await (await table()).insert({ id, ...save })
    if (error?.code === '23505') return false
    check(error)
    return true
  },
  /** Saves over version `rev`. False when that isn't the newest one any more. */
  async change(id: string, rev: number, save: Save): Promise<boolean> {
    const { data, error } = await (await table()).update(save).eq('id', id).eq('rev', rev).select('id')
    check(error)
    return !!data?.length
  },
  async rename(id: string, name: string) {
    const { error } = await (await table()).update({ name }).eq('id', id)
    check(error)
  },
  async remove(id: string) {
    const { error } = await (await table()).delete().eq('id', id)
    check(error)
  },

  /** Files are named after what is in them: one that is there already is the same. */
  async upload(path: string, blob: Blob) {
    const body = new Blob([blob], { type: 'application/octet-stream' })
    const { error } = await (await files()).upload(path, body, { contentType: 'application/octet-stream', cacheControl: '31536000' })
    if (error && /already exists|duplicate/i.test(error.message)) return
    check(error)
  },
  async download(path: string): Promise<Blob> {
    const { data, error } = await (await files()).download(path)
    check(error)
    return data!
  },
  /** What is in a folder (at most 1000). */
  async folder(path: string): Promise<string[]> {
    const { data, error } = await (await files()).list(path, { limit: 1000 })
    check(error)
    return (data ?? []).map((f) => f.name)
  },
  async removeFiles(paths: string[]) {
    if (!paths.length) return
    const { error } = await (await files()).remove(paths)
    check(error)
  },
  async deleteAccount() {
    const { error } = await (await sb()).rpc('delete_account')
    check(error)
  },
}
