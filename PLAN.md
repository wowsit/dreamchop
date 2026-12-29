# DreamChop: multi-song sampler with a playlist (build plan)

Goal: sample several songs, cut each into pads, then arrange the cuts on one shared
playlist. Sound can be changed at three levels, and each level only affects itself and
what sits on top of it:

    Song sound  →  Cut sound  →  Clip sound (in the playlist)

- **Song:** changes every cut from that song, for example pitch the whole song down by 2.
- **Cut:** changes that pad and every clip of it.
- **Clip:** changes only that item in the playlist. The edits stay with the item.

Simple first: the default screen shows the easy controls only. **Options → Show advanced
tools** turns on the rest: the mixer, automation, extra effects and the extra playlist tools.

## What's in and what's out

**Left out:** making your own sounds (recording, synths, instrument sounds, drum kits,
piano roll, vocoder, pitch correction) and playing live (MIDI, velocity, note repeat,
choke groups, mono, ADSR, looping with crossfade, step sequencer, quantize, resampling).
Sample clearance is legal work, so the app only shows a note about it.

**In:**

| Area | Simple (default) | Advanced (toggle) |
|---|---|---|
| Songs | Several songs, BPM, **key detection**, pads per song, pick-per-pad, cut-a-section | Chop by beats / by sounds helpers, stem separation (last phase) |
| Sound (song / cut / clip) | Volume, pitch, reverse, fade in/out | Pan, time-stretch, independent pitch, formant, filters, one-shot/gate |
| Playlist | Tracks, drag pads in, move, resize, copy, Ctrl+B, delete, snap to grid, clip gain, fades, rename/recolor, Make unique, markers (Alt+T), loop a section | Group clips (Shift+G), crossfades, insert/delete space, time signature changes, several arrangements |
| Mixing | Volume, mute and solo per track. Room / Tape / Muffle and limiter on the master | Mixer view, pan, EQ, compressor, sidechain, saturation, bitcrusher, vinyl noise, automation lanes |
| Export | Whole song as WAV or MP3 | Stems (one file per track) |

## Phases

Each phase ends with: typecheck, build, a click-through in the browser, and a review.

### Phase 0: Prep (main session)
1. `git init` and commit the current app. Agents need git to work in separate copies
   (worktrees), and it lets us undo any step.
2. **Research, using agents (in parallel, read-only).** Check the libraries, so we use
   existing ones instead of writing our own:
   - time-stretch and pitch-shift with formant (Rubber Band WASM vs SoundTouch)
   - key detection (essentia.js)
   - playlist/timeline UI (react-timeline-editor or similar, vs building our own)
   - MP3 encoder (lamejs)
   - undo/redo for zustand (zundo)
   - stem separation (Demucs in Docker, like Cobalt)

   Each agent reports the license, size, API and a short working example.

### Phase 1: Data model (main session, no agents)
Everything else depends on this, so it's done by one session.
- **Electron-ready:** all saving and loading goes through one storage file (browser
  storage now, real files later), and all link downloads go through one downloader file
  (Cobalt now, a bundled yt-dlp later). The project format is plain data plus audio
  files, so it can be saved as a file on disk later.
- A project holds songs, cuts per song, tracks, clips, markers and arrangements.
- One shared `SoundSettings` type is used at song, cut and clip level. The sound a clip
  plays is song + cut + clip settings combined.
- Ctrl+B duplicates share their clip settings until **Make unique** is pressed.
- Undo/redo for everything.
- Saved projects move over to the new format, so the current one keeps working.

### Phase 2: Songs and sounds (3 agents in parallel, each in its own worktree)
- **A. Song library:** add or remove songs, switch songs, each song with its own pads,
  and the picker working per song.
- **B. Sound engine:** turn `SoundSettings` into sound, with fades, gain, pan, reverse,
  pitch, time-stretch and filters. Sounds are cached, and it works both live and in export.
- **C. Sound editor panel:** one panel used for Song, Cut and Clip, with simple fields
  first and advanced fields behind the toggle.

These only touch their own files. The main session merges them and tests them together.

### Phase 3: Playlist core (main session, plus 1 agent)
- **Main session:** timeline with tracks and a bar ruler, dragging pads in, move, resize
  and trim, snap with a choice of resolution, selection, playback scheduled on the
  Tone.js transport, looping a section.
- **Agent:** keyboard shortcuts (Ctrl+C/V, Ctrl+B, Delete, Alt+T), the right-click menu,
  rename/recolor, Make unique, fade and gain handles on clips.

### Phase 4: Extras (4 agents in parallel)
- **D. Advanced playlist tools:** groups, crossfades, insert/delete space, time
  signature changes, several arrangements.
- **E. Mixing:** track volume, mute and solo first. Behind the toggle: mixer view, pan,
  EQ, compressor, sidechain, saturation, bitcrusher, vinyl noise.
- **F. Automation:** automation lanes for volume, pan, filter and effect amounts.
- **G. Analysis and export:** key detection, chop-by-beats and chop-by-sounds helpers in
  the picker, WAV/MP3 export, stem export.

### Phase 5: Stem separation (1 agent)
A Demucs container, set up like Cobalt, and a proxy route. "Split into stems" turns a
song into drums, bass, vocals and other, each one a song you can sample.

### Later: Desktop app (Electron)
Wrap the same app in Electron, save projects as real files, and bundle yt-dlp and the
stem separator so Docker is no longer needed.

### Phase 6: Final check
A code review of the whole app, a full browser test with 2 songs, and a README update.

## Agents and models

| Job | Model | Why |
|---|---|---|
| Main session: data model, playlist timing, merging, final say on reviews | **Opus 5.5** | Hardest design choices, and it has the whole context |
| Agents A–G, Phase 3 shortcuts agent, Phase 5 stems agent | **Sonnet 5.5** | Clear, well-defined pieces with a fixed interface: good quality, faster and cheaper than Opus |
| Phase 0 research, searching the code, checking licenses | **Haiku 5.5** | Read-only lookups: quick and cheap |
| Review after each phase | **Sonnet 5.5** review agent, then Opus checks what it found | A second pair of eyes before merging |

Rules for agents:
- Each one gets this plan, the Phase 1 types and a short brief of its own.
- Only one agent edits a given file at a time. Parallel agents each work in their own
  git worktree.
- An agent's work is only "done" once the main session has merged it and tested it in
  the browser.

## Decisions (defaults if nobody says otherwise)
1. Editing a cut also changes clips of it that are already in the playlist. Clip edits
   sit on top. (Default: yes.)
2. The step sequencer is replaced by the playlist. Existing sequencer patterns are not
   carried over.
3. Each song has its own pad bank (9 or 16 pads), and you switch songs with tabs.
