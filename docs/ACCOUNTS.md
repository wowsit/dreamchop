# Setting up accounts

Accounts run on [Supabase](https://supabase.com), on the free plan, with Google sign-in. Until the two
values in step 4 are set, the app simply has no Sign in button.

## Setup (once)

1. **Supabase project.** Sign up, create a project (free plan, a region near you, for example Frankfurt).
   Open **SQL Editor**, paste all of [`supabase/schema.sql`](../supabase/schema.sql), press **Run**.
2. **Google.** In the [Google Cloud console](https://console.cloud.google.com/auth/clients) create a project and
   an OAuth client of type **Web application**. As **Authorized redirect URI** enter
   `https://<your-project>.supabase.co/auth/v1/callback`. Under **Audience** press **Publish app**,
   otherwise only test users can sign in. No billing is needed.
3. **Supabase > Authentication.**
   - **Sign In / Providers**: turn on **Google** and paste the client ID and client secret there (only there).
     Turn **Email** off, and leave anonymous sign-ins off.
   - **URL Configuration**: Site URL = the app's address, for example `https://<you>.github.io/dreamchop/`.
     Add the same address under Redirect URLs, and `http://localhost:5173/` to try it on your computer.
4. **The app.** In Supabase, copy the **Project URL** and the **publishable** key. On GitHub, add them under
   Settings > Secrets and variables > Actions > **Variables**:
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`. Then run the "Deploy to GitHub Pages" action again.
   For your own computer, put the same two lines in `.env`.

The publishable key is meant to be public. The **secret** key (`sb_secret_…` or `service_role`) skips every
rule: never put it in the app, on GitHub or in a chat. The build stops if it finds it.

## What the free plan means

- 1 GB for everyone together. Each person gets about 100 MB and 50 projects (`supabase/schema.sql`), so about ten
  people can fill it completely. A song is often 5 to 10 MB, a song with its four stems about 30 MB.
- 5 GB of downloads a month. Opening a project on another device downloads its songs.
- After a week in which nobody uses it, Supabase pauses the project. Start it again in their dashboard.
  Until then nobody can sign in, but the app and everything saved in the browser keeps working.

## How it is kept safe

- No passwords: Google checks who someone is.
- The database itself checks every request: people only reach rows and files with their own user ID.
  `src/cloud/schema.test.ts` tests that, also as a stranger and as another user. Change the rules only together with it.
- Audio is in a private bucket, without public links.
- The built page only runs its own scripts (`vite.config.ts`).
- People can delete single projects or their whole account in the app.

## Before many people use it

- Use an address of your own. All GitHub Pages projects of one person share one address, so a hole in another
  one could reach the sign-in of this one.
- Add a privacy page: what is saved (email address, projects, songs), where, and how to delete it.

## How saving works

The browser's copy always comes first. Signed in, changes go to the account a few seconds later. Every save
has a number: if another device saved in between, this copy becomes a second project, and nothing is overwritten.
Big WAVs, like stems, are stored as 192 kbps MP3; on another device they sound slightly different from the original.
