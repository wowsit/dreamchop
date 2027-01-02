# DreamChop

A simple sampler for chopping up songs, for people with little or no music background.
Paste song links (or drop files) → press a pad and pick its part of the song → drag pads into
the playlist to build your own track → export it as WAV or MP3.

- Several songs in one project, each with its own pads. Key and tempo are detected, and a song can be
  shifted to match another song's key.
- Sound changes on three levels: the whole song, one pad, or one clip in the playlist.
- A playlist with tracks, snapping, loop, markers, copies (Ctrl+B) and "Make unique".
- Advanced tools (Settings → Sound & mixing): mixer with EQ, compressor, sidechain, saturation,
  bitcrusher and vinyl, automation lanes, stem export, and chop helpers.
- Stem splitting: turn a song into drums, bass, vocals and the rest (see below).

All keyboard shortcuts are listed in Settings → Shortcuts.
New features follow [docs/RULES.md](docs/RULES.md).

## Run it

```powershell
npm install
npm run dev
```

Then open http://localhost:5173.

## Pasting YouTube / SoundCloud links (Cobalt)

Link import uses [Cobalt](https://github.com/imputnet/cobalt), an open-source downloader.
The app sends links to `/cobalt`, and the dev server forwards them to the Cobalt
instance set in `.env` (copy `.env.example` to `.env`).

**Option A: run your own Cobalt (recommended).** Needs [Docker Desktop](https://www.docker.com/products/docker-desktop/):

```powershell
docker compose -f cobalt/docker-compose.yml up -d
```

That starts Cobalt on `http://localhost:9000`, which is the default `COBALT_URL`.

**Option B: use someone else's Cobalt server.** Put its address in `COBALT_URL`, and its key in
`COBALT_API_KEY` if it needs one. The key stays on the dev server and is never sent to the browser.
The official `api.cobalt.tools` does not allow other apps, so pick a community instance or host your own.

If Cobalt isn't running, you can still drop in an audio or video file.

**Backup downloader (yt-dlp).** When Cobalt fails or returns an empty file (YouTube blocks
some music videos for it), the app tries [yt-dlp](https://github.com/yt-dlp/yt-dlp) instead.
It runs in the stems server below (with Deno for YouTube's checks) and updates itself every
time that container starts. Start the stems server to have the backup.

> YouTube's terms forbid downloading, and most songs are copyrighted. Keep this for personal use,
> and get permission before releasing music that uses someone else's song.

## Splitting songs into stems

A song's menu (the "⋯" on its row) → Split into stems. It runs in the browser, also in the web version,
with [Demucs](https://github.com/adefossez/demucs) (htdemucs) on the graphics card (WebGPU). The first
time it loads the model (180 MB, from Hugging Face), which the browser then keeps. Your song never
leaves your computer.

- **Clean up** takes away quiet leftovers of the other instruments: off, light or strong.
  Clean up stem in a stem's menu makes a cleaner copy of a stem you already have.
- Without WebGPU it runs on the processor, which is a lot slower. In the local version the small
  Demucs server does it instead, if it runs (it needs Docker, the first build downloads about 2 GB):

```powershell
docker compose -f stems/docker-compose.yml up -d --build
```

It runs on `http://localhost:9100` (set `STEMS_URL` in `.env` to change it).
Settings → Connections shows whether it is running.

## Accounts

Optional. Without one, everything is saved in the browser. Signed in with Google, projects and their
songs are also saved to a private account and can be opened on any device. It runs on Supabase's free
plan; [docs/ACCOUNTS.md](docs/ACCOUNTS.md) has the setup. Not set up = the app has no Sign in button.

## Built with

| Job | Library |
| --- | --- |
| UI | React + TypeScript + Vite |
| Audio, timing, playlist, mixer, effects | [Tone.js](https://tonejs.github.io/) |
| Time-stretch, pitch-shift, formant | [signalsmith-stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) |
| Waveforms | [wavesurfer.js](https://wavesurfer.xyz/) + Regions plugin |
| Tempo detection | web-audio-beat-detector |
| Key detection | own (Krumhansl-Schmuckler on a chromagram) |
| State and undo | Zustand + Immer |
| Autosave | idb-keyval (IndexedDB) |
| WAV / MP3 encoding | audiobuffer-to-wav / @breezystack/lamejs |
| Link downloads | Cobalt, with yt-dlp as backup |
| Accounts | [Supabase](https://supabase.com/) |
| Stems | Demucs, with onnxruntime-web (or in Docker) |

## Where things are

- `src/project/`: the project data (`types.ts`), sound levels and timing math (`sound.ts`),
  playlist editing (`playlist.ts`), saving and loading (`persist.ts`)
- `src/platform/`: what changes in a desktop (Electron) version: storage, link downloads, stems
- `src/audio/engine.ts`: live pads; `renderSound.ts`: stretch/pitch/filters per sound
- `src/audio/transport.ts`: playlist playback; `mixer.ts`: track effects; `automation.ts`: automation
- `src/audio/exportMix.ts`: WAV/MP3/stem export; `key.ts`: key detection; `onsets.ts`: hit detection
- `src/components/`: Library (song tabs), Pads, Picker (big song view), Waveform ("Cut a section"),
  Playlist, SoundEditor, Mixer, Automation, Options (the Settings page), TopBar, Import
- `src/cloud/`: accounts: sign-in and storage (`account.ts`), keeping the project in the account (`sync.ts`);
  `supabase/schema.sql`: the database and who may see what
- `src/stems/`: splitting into stems in the browser and cleaning them
- `stems/`: the Demucs server (also the yt-dlp backup downloader); `cobalt/`: the Cobalt setup
- `PLAN.md`: the build plan and decisions
