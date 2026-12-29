# DreamChop

A simple sampler for chopping up songs, for people with little or no music background.
Paste a song link (or drop a file) → pick a section → chop it → play the chops on 16 pads.
Sequencer, drums and effects are hidden until you add them with the "+" buttons.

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

> YouTube's terms forbid downloading, and most songs are copyrighted. Keep this for personal use,
> and get permission before releasing music that uses someone else's song.

## Built with

| Job | Library |
| --- | --- |
| UI | React + TypeScript + Vite |
| Audio, timing, sequencer, effects, WAV rendering | [Tone.js](https://tonejs.github.io/) |
| Waveform + draggable cuts and zone | [wavesurfer.js](https://wavesurfer.xyz/) + Regions plugin |
| Tempo detection | web-audio-beat-detector |
| State | Zustand |
| Autosave | idb-keyval (IndexedDB) |
| WAV encoding | audiobuffer-to-wav |
| Link downloads | Cobalt |

## Where things are

- `src/audio/engine.ts`: live pads + 16-step sequencer
- `src/audio/onsets.ts`: Auto chop (spectral-flux hit detection, clean cut points, cut snapping, best-section pick) and Even slices
- `src/audio/render.ts`: WAV export
- `src/audio/cobalt.ts`: link downloads
- `src/components/Import.tsx`: the start screen (link or file)
- `src/components/Pads.tsx`: the pads (3x3 numpad or 4x4) and pad editor
- `src/components/Picker.tsx`: default chopping: press a pad, pick its part in the big song view
- `src/components/Waveform.tsx`: "Cut a section" chopping (in Options)
- `src/components/Options.tsx`: pad layout, chopping style, snapping
- `src/components/Modules.tsx`: add-later tools (sequencer, drums, effects)
