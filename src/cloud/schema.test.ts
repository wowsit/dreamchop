import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

/** Runs supabase/schema.sql in a real Postgres, next to a small stand-in for Supabase's own tables. */
const SUPABASE = `
  create role anon; create role authenticated;
  create schema auth; create schema storage;
  grant usage on schema public, auth, storage to anon, authenticated;
  -- Supabase gives both roles everything on new tables and functions: our script has to take it away.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb, unique (bucket_id, name));
  alter table storage.objects enable row level security;
  grant all on storage.objects, storage.buckets to anon, authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`
const ANN = '00000000-0000-4000-8000-00000000000a'
const BOB = '00000000-0000-4000-8000-00000000000b'
const P = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const schema = readFileSync('supabase/schema.sql', 'utf8')
let db: PGlite

/** One query as this person (null = not signed in), like Supabase's API runs it. */
async function as(uid: string | null, sql: string) {
  await db.exec(`reset role; select set_config('request.uid', '${uid ?? ''}', false); set role ${uid ? 'authenticated' : 'anon'}`)
  try {
    return await db.query<Record<string, unknown>>(sql)
  } finally {
    await db.exec('reset role')
  }
}
const add = (n: number) => `insert into public.projects (id, name, data, save_id) values ('${P(n)}', 'Song', '{}', '${P(0)}')`
const file = (path: string, size = 10) => `insert into storage.objects (bucket_id, name, metadata) values ('songs', '${path}', '{"size": ${size}}')`

beforeAll(async () => {
  db = new PGlite()
  await db.exec(SUPABASE)
  await db.exec(schema)
  await db.exec(schema) // running it twice is fine
}, 60000)
beforeEach(async () => {
  await db.exec(`truncate auth.users cascade; truncate storage.objects; insert into auth.users values ('${ANN}'), ('${BOB}')`)
  await as(ANN, add(1))
  await as(ANN, file(`${ANN}/${P(1)}/a`))
})

describe('account rules', () => {
  it('shows people only their own projects and files', async () => {
    expect((await as(ANN, 'select * from public.projects')).rows).toHaveLength(1)
    expect((await as(BOB, 'select * from public.projects')).rows).toHaveLength(0)
    expect((await as(ANN, 'select * from storage.objects')).rows).toHaveLength(1)
    expect((await as(BOB, 'select * from storage.objects')).rows).toHaveLength(0)
  })

  it('lets nobody in without signing in', async () => {
    await expect(as(null, 'select * from public.projects')).rejects.toThrow(/permission denied/)
    await expect(as(null, add(2))).rejects.toThrow(/permission denied/)
    await expect(as(null, 'select public.delete_account()')).rejects.toThrow(/permission denied/)
    expect((await as(null, 'select * from storage.objects')).rows).toHaveLength(0)
    await expect(as(null, file(`${ANN}/x/b`))).rejects.toThrow(/row-level security/)
  })

  it("doesn't let anyone change, delete or give away a project", async () => {
    expect((await as(BOB, `update public.projects set name = 'Mine' returning id`)).rows).toHaveLength(0)
    expect((await as(BOB, 'delete from public.projects returning id')).rows).toHaveLength(0)
    await expect(as(ANN, `update public.projects set user_id = '${BOB}'`)).rejects.toThrow(/permission denied/)
    await expect(as(BOB, `insert into public.projects (id, name, data, save_id, user_id) values ('${P(3)}', 'x', '{}', '${P(0)}', '${ANN}')`)).rejects.toThrow(/permission denied/)
  })

  it("doesn't let anyone put, change or delete files in someone else's folder", async () => {
    await expect(as(BOB, file(`${ANN}/${P(1)}/b`))).rejects.toThrow(/row-level security/)
    await expect(as(BOB, file('loose'))).rejects.toThrow(/row-level security/)
    expect((await as(BOB, 'delete from storage.objects returning id')).rows).toHaveLength(0)
    expect((await as(ANN, `update storage.objects set name = 'x' returning id`)).rows).toHaveLength(0)
  })

  it('keeps the bucket private, and limits projects and space', async () => {
    expect((await db.query('select public from storage.buckets')).rows).toEqual([{ public: false }])
    for (let i = 2; i <= 50; i++) await as(ANN, add(i))
    await expect(as(ANN, add(51))).rejects.toThrow(/row-level security/)
    await as(ANN, file(`${ANN}/${P(1)}/big`, 104857600))
    await expect(as(ANN, file(`${ANN}/${P(1)}/more`))).rejects.toThrow(/row-level security/)
    await as(BOB, file(`${BOB}/${P(1)}/fine`))
  })

  it('deletes only your own account, and only once its files are gone', async () => {
    await expect(as(ANN, 'select public.delete_account()')).rejects.toThrow(/files left/)
    await as(ANN, 'delete from storage.objects')
    await as(ANN, 'select public.delete_account()')
    expect((await db.query('select id from auth.users')).rows).toEqual([{ id: BOB }])
    expect((await db.query('select id from public.projects')).rows).toHaveLength(0)
  })
})
