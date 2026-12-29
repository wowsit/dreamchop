# DreamChop UI: answers from the code

Read from the code at commit `e678a0d`, plus the uncommitted changes in `src/audio/wheelZoom.ts`, `src/components/Picker.tsx` and `src/styles.css` that were there when this was written. Nothing was changed. Line numbers are for files that were stable at the time. For files the main session is still editing (`Picker.tsx`, `Playlist.tsx`, `Pads.tsx`, `Library.tsx`), use the function names; the lines will drift. "Not found" means I searched and found nothing.

Product rule from the user's notes: no visible hint or instruction text in the UI, tooltips (`title=`) only. A redesign must keep that.

---

## 1. Component tree of the main screen

Entry: `src/main.tsx` → `src/App.tsx`.

```
App                                   src/App.tsx          global keyboard shortcuts + "click empty space pauses"
├─ TopBar                             components/TopBar.tsx   logo, Undo/Redo, Export menu, Settings button
│   └─ Options                        components/Options.tsx  the Settings dialog (also the Shortcuts list)
├─ Import                             components/Import.tsx   only when there are no songs, or "Add song" is open: link field, Load, drop/browse
└─ <main class="workspace">           (only when there are songs)
    ├─ Library                        components/Library.tsx  Kit tab, one tab per song (stems grouped under their song), "···" song menu, + Add song
    ├─ Waveform                       components/Waveform.tsx "Cut a section" view; only when Settings → Choosing parts = "Cut a section"
    ├─ section.pad-panel
    │   ├─ Pads                       components/Pads.tsx     the pad grid (3×3 or 4×4)
    │   ├─ PadInspector               components/Pads.tsx     selected pad: name, length, SoundEditor, Change part / Save chop / Clear pad
    │   │    or KitInspector          components/Kit.tsx      when the Kit is open: source, "Linked" checkbox, Change pad / Remove
    │   └─ PatternStrip               components/Pattern.tsx  Record button + gear, Play take, take chips
    │        └─ RecordControls        components/Record.tsx   record button, RecordSettings popup
    ├─ TakeEditor                     components/TakeEditor.tsx  only when a take is opened
    ├─ Playlist                       components/Playlist.tsx toolbar, ruler (markers, loop, bars), track heads, lanes, ClipView, ContextMenu
    ├─ ClipInspector                  components/Playlist.tsx below the playlist when a clip's sound is being edited
    ├─ Automation                     components/Automation.tsx  advanced tools only
    ├─ Mixer                          components/Mixer.tsx    advanced tools only: one Strip per track + Master
    └─ "Output" panel (MasterPanel)   components/Modules.tsx  only when advanced tools are OFF: level meter + master volume
Overlays rendered by App (outside the workspace):
    ├─ Picker                         components/Picker.tsx   the big "choose a part for pad N" dialog (when a pad is being picked)
    └─ KitChooser                     components/Kit.tsx      dialog: choose a song pad for a Kit pad
Shared pieces:
    SoundEditor (components/SoundEditor.tsx) → Slider (same file), FxRack (components/FxRack.tsx)
    PlayIcon / PauseIcon / StopIcon are exported from components/Waveform.tsx
```

Leftover CSS with no component: `.seq-*`, `.cell`, `.fx`, `.addbar` in `styles.css` (the shelved beat-grid editor) and the `.knob*` rules in `components/Master.css` (the master knobs were retired; `MasterPanel` now draws only a meter and one slider). I found no JSX using them.

---

## 2. Styling

- **Plain CSS, global class names.** Not CSS modules, not Tailwind, no CSS-in-JS. Searched `package.json`, `src/` and `vite.config.ts`: no Tailwind, no PostCSS config.
- Files: one global `src/styles.css` (loaded in `main.tsx`) plus one CSS file per feature, each imported by its component: `Automation`, `FxRack`, `Kit`, `Library`, `Master`, `Mixer`, `Pattern`, `Playlist`, `Record`, `Settings`, `SoundEditor`, `TakeEditor` (all in `src/components/*.css`). About 810 lines in total.
- **Colors, radius, base font** are CSS variables on `:root` in `src/styles.css:2-16`: `--bg #f5f4f1`, `--surface #fff`, `--line`, `--line-strong`, `--ink`, `--ink-2`, `--ink-3`, `--accent #7c6cdc`, `--danger`, `--r: 10px`. Font: `14px/1.45 'Inter', system-ui…`; Inter is loaded from Google Fonts by a `<link>` in `index.html`.
- **Not tokenised:** spacing (raw px everywhere), font sizes, shadows, and about 87 hard-coded hex colors in the CSS files (for example `#ebe9e4`, `#3a3646`, `#1d9e75`, `#d85a30`, `#d79a4a`). `var(--mono)` is used in `.flag` but never defined (the fallback `ui-monospace` is always used).
- **Colors that live in TypeScript:** `PAD_COLORS` (16 pastels) and `SONG_COLORS` (8) in `src/store.ts:17-23`. They reach the CSS as an inline `--c` variable on pads, song tabs, takes and clips. Canvas drawing (clip waveforms, take hit waveforms, the Picker's stretch strip) and wavesurfer options (`waveColor` etc. in `Waveform.tsx`, `Picker.tsx`) also use hard-coded colors.
- **Theme / dark mode:** not found. There is one light theme. No `prefers-color-scheme`, no `data-theme`, no theme store.
- Responsive: a few `@media` rules only (`styles.css` at 760px and 480px, `Pattern.css` 640px, `Settings.css` 640px, `TakeEditor.css` 760px). `.app` is `max-width: 1040px` centered.

---

## 3. State (Zustand store)

File: `src/store.ts` (the store, options, selectors) and `src/project/types.ts` (the saved data). The store uses Zustand with Immer (`produce`).

Saved project data (`src/project/types.ts`):

```ts
Project = { version: 3; bpm; songs: Song[]; arrangements: Arrangement[]; arrangementId;
            master: MasterFx; kit: Kit; patterns: Pattern[] }          // patterns = "takes"

Song = { id; name; duration; bpm|null; key|null; color; sound: SoundPatch;
         pads: (Cut|null)[16]; section:{start,end}; sectionCuts: number[];
         stemOf?: Id; stem?: 'drums'|'bass'|'vocals'|'other' }
Cut  = { start; end; name?; sound: SoundPatch }                        // a pad

SoundSettings = { gain; pan; pitch; stretch; repitch; formant; reverse; fadeIn; fadeOut;
                  lowCut; highCut; fx: FxSlot[]; mode:'oneshot'|'gate'; matchTempo }
SoundPatch = Partial<SoundSettings>        // each level (song → pad → clip) stores only what it changes
FxSlot = { id; type: FxType; on: boolean; p: Record<string, number> }  // effects (15 types)

Arrangement = { id; name; tracks: Track[]; clips: Clip[]; clipSounds: Record<Id,SoundPatch>;
                markers: {id,beat,name}[]; timeSigs; loop:{start,end,on} }   // loop in beats
Track = { id; name; color; volume(dB); pan; mute; solo; fx: TrackFx; automation: AutomationLane[] }
Clip  = { id; trackId; songId; pad; patternId?; start; length; offset; soundRef; name?; color?; groupId? }
                                       // positions in beats; patternId set = a take block; soundRef shared by Ctrl+B copies

Kit = { pads: (KitPad|null)[16] }   KitPad = { songId; pad; linked; cut? }
Pattern (take) = { id; name; color; bank (song id or 'kit'); length(beats); hits: Hit[] }
Hit = { id; pad; beat; length?; gain?; pitch?; trim?; fadeIn?; fadeOut?; ext? }
```

Screen state in the same store (not saved, not undoable), `store.ts:150-183`: `songId`, `selectedPad`, `picking`, `adding`, `selectedClips`, `editing` (`{level:'song'} | {level:'cut',pad} | {level:'clip',clipId}`), `playing`, `recording`, `kitOpen`, `kitPick`, `patternId`, `takeEditor`, `countIn`, `playhead`, `busy`, `error`, `options`, `chopMode`, `autoAmount`, `evenParts`. Selection inside the take editor (selected hits) is local React state in `TakeEditor.tsx`, not in the store.

**Undo/redo:** `update(recipe, key?)` (`store.ts:236`) is the only way the project changes. It pushes the old project to `past` (limit 200, `HISTORY`), and calls with the same `key` in a row merge into one step (drags, slider moves); `endGesture()` ends a run. Everything that goes through `update` is undoable: songs and pads, section and cuts, playlist edits (`project/playlist.ts`), Kit and takes (`project/patterns.ts`), pad copies (`project/pads.ts`), sound and effect changes, track settings, automation, markers and loop, BPM, master volume. A whole recording is one undo step (`takeKey` in `audio/recorder.ts`). Not undoable: options/settings, selection, playhead, playing/recording state, and zoom. Undo/redo: `undo()`, `redo()`; buttons in `TopBar.tsx`; Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y in `App.tsx`.

---

## 4. Sliders

**There is one shared component, but it is not used everywhere.**

`Slider` in `src/components/SoundEditor.tsx:243`. Props: `label`, `min`, `max`, `step`, `value`, `unit?`, `onChange(v)`, `onEnd?()` (runs on pointer up, after `endGesture()`), `reset?()` (runs on double-click), `title?` (tooltip), `format?(v)` (custom value text; when set, `unit` is ignored), `disabled?`. It renders `<label class="field-row">` (grid `64px 1fr 52px`, `styles.css:~130`) with a native `<input type="range">` and a value text. There is no separate "default" prop: the default is whatever `reset` sets. All native range inputs get only `accent-color: var(--ink)` (`styles.css`, `input[type='range']`).

**Uses of `Slider`:**

| Where | Label | min | max | step | Reset to | Unit / format |
|---|---|---|---|---|---|---|
| SoundEditor.tsx:138 | Volume | -24 | 12 | 1 | 0 | ` dB` |
| :139 | Pitch | -12 | 12 | 1 | 0 | none (signed) |
| :140 | Fade in | 0 | 2 | 0.01 | 0 | `s` |
| :141 | Fade out | 0 | 2 | 0.01 | 0 | `s` |
| :159 (advanced) | Pan | -1 | 1 | 0.01 | 0 | L/C/R |
| :160 (advanced) | Stretch | -2 | 2 (log2) | 0.01 | 1× | `1.50×`; within ±0.03 snaps to 1 |
| :177 (advanced) | Formant | -12 | 12 | 1 | 0 | disabled while Tape style is on |
| :191 (advanced) | Low cut | 0 | 100 (log scale to Hz) | 1 | off | Hz / kHz, 0 = off |
| :203 (advanced) | High cut | 0 | 100 (log scale to Hz) | 1 | off | Hz / kHz, 100 = off |
| FxRack.tsx:127 | each effect param (table below) | per effect | per effect | 0.1 if range/100 ≥ 0.1, else 0.01 | the effect's default | `%`, `÷n`, or plain |
| TakeEditor.tsx:564 | Strength | 0 | 1 | 0.05 | 1 | `%` |
| :567 | Swing | 0 | 0.75 | 0.05 | 0 | `%` |
| :693 | Volume (hit) | -24 | 12 | 0.5 | 0 | ` dB` |
| :696 | Pitch (hit) | -12 | 12 | 1 | 0 | |
| :699 | Start (hit) | 0 | pad length − 0.05 s | 0.005 | 0 | ` ms` |
| :702 | Fade in (hit) | 0 | 0.5 | 0.005 | 0 | ` ms` |
| :705 | Fade out (hit) | 0 | 1 | 0.005 | 0 | ` ms` |

**Effect params** (`src/project/fxList.ts`): Saturation: Drive 0–1 (.35), Mix 0–1 (1). Bitcrush: Bits 3–16 (8), Rate 1–24 (4, shown ÷n), Mix (1). Tape: Wobble, Warmth 0–1 (.4). Lo-fi radio: Amount (.6). Vinyl: Noise (.4), Crackle (.5). Compression: Amount (.5). Sidechain pump: Depth (.6), Every = buttons 1/16, 1/8, 1/4, 1/2 (1/4). Stutter: Every = buttons 1/16, 1/8, 1/4 (1/16), Gap 0–.9 (.5). Tape stop: Length = buttons ½ beat, 1 beat, 2 beats, 1 bar (1 beat). Reverb: Size (.4), Mix (.35). Echo: Time = buttons 1/16, 1/8, 1/8., 1/4, 1/2 (1/8.), Repeats 0–.9 (.4), Mix (.3). Stereo width: Width 0–2 (1.5). Chorus: Speed (.3), Depth (.6), Mix (.5). Phaser: (.25, .6, .5). Flanger: (.2, .7, .5). Params with `steps` are drawn as button groups, not sliders.

**Raw `<input type="range">` that do not use `Slider`:**

| Where | What | min / max / step | Reset (double-click) |
|---|---|---|---|
| Mixer.tsx:33 (`Knob` row, used for Pan, Bass, Mids, Treble, Comp, Saturate, Crush, Vinyl, Duck amount) | pan −1…1 (.01); EQ −12…12 (.5); comp/saturation/crush/vinyl/amount 0…1 (.01) | | 0 |
| Mixer.tsx:65 | track fader | −30 … 6, .5 | 0 dB |
| Modules.tsx:57 | master volume | −24 … 6, .5 | 0 |
| Playlist.tsx (`TrackHead`) | track volume | −30 … 6, 1 | 0 |
| Record.tsx:111 | Timing (Exact → Loose) | 0…1, .05 | 0 |
| Waveform.tsx:219 | Auto chop Fewer ↔ More | 0…1, .01 | no reset |
| Picker.tsx (toolbar `speed-ctl`) | listening speed | .25…1, .05 | 1 |

Note: the mixer `Knob` function and the `.knob*` CSS names are misleading. They are sliders; no round knob exists in the code now.

---

## 5. Takes

"Take" is the UI word; in code it is a `Pattern` (`types.ts`) in `project.patterns`.

- **Record:** Record button or Shift+R (`components/Record.tsx`, `audio/recorder.ts` `toggleRecording`). Recording settings (gear): Play along with (Nothing / The playlist / any song or stem), Length (1/2/4/8 bars = loop, or Free), Count-in (Off/1/2 bars), Metronome, Snap to (1/4, 1/8, 1/16, Off), Timing (Exact…Loose), Hold for length. These are saved in `options` (`rec*` fields). Pad presses call `recordPress` (from `pressPad` in `Pads.tsx`) which adds a `Hit` at the heard beat (snapped; Timing blends snapped and raw). Loop mode adds a layer to the open take each pass; Free mode starts a fresh take and is as long as you played, rounded up to whole bars. At the end the take is shifted so the first hit is at its start. One undo step per recording.
- **Stored:** `project.patterns`, a `Pattern` per take (`bank` = the song id or `'kit'`, `length` in beats, `hits[]`). Saved with the project in IndexedDB. A take plays pads of its own bank only.
- **Edited:** click a take chip in `PatternStrip` → `TakeEditor` (`components/TakeEditor.tsx`): one lane per pad, hits as blocks with waveforms; move (also to another pad's lane), lengthen/shorten (right edge; past the pad's end the song carries on, and the take grows), trim start, fades, volume and pitch per hit (Settings), box select, copy/paste/duplicate, nudge, Fix timing (Strength, Swing), Trim silence, Length, Snap, Copy take, Reset, zoom, play from the ruler. Helpers are in `project/patterns.ts` (`addHit`, `setHit`, `removeHits`, `duplicatePattern`, `deletePattern`) and `project/hits.ts`.
- **Placed in the playlist:** drag the take chip onto a track (`PATTERN_MIME` in `Playlist.tsx` `onDrop`) → `addPatternClip` (`project/playlist.ts`). It becomes a `Clip` with `patternId`, as long as the take. The block stays linked to the take: editing the take changes every block. Stretching a block repeats the pattern; its left edge trims (`offset`). Splitting a block keeps a hit that rings across the cut. Blocks play via `clipEvents` in `project/events.ts` (a new hit of a pad cuts that pad's previous hit). Deleting a take deletes its blocks. A take block cannot be turned into a pad.

---

## 6. Pads

- **Not always 9.** Data: every song and the Kit always have 16 pad slots (`PAD_COUNT = 16`, `store.ts:10`). The visible layout is an option: `numpad` (default, 9 pads, keys 1–9, laid out like a numpad with 7 8 9 on top, `NUMPAD_ORDER`) or `grid` (16 pads, keys `1234 / QWER / ASDF / ZXCV`, `PAD_KEYS`). Set in Settings → Pads & chopping → Pad layout. `padForKey` maps keys.
- **Banks:** each song (and each stem, which is its own song) has its own 16 pads. There is exactly **one Kit** (`project.kit`, 16 slots) that holds pads from any song, linked (edits go to the song's pad) or unlinked (its own copy). There is no way to have several Kits or several banks per song; "Copy song" (`project/pads.ts`) makes a second copy of a song with empty pads to chop another way.
- Making pads: press an empty pad → Picker (pick mode), or "Cut a section" mode with Waveform; drag a pad onto an empty pad to copy it; drag a playlist clip onto an empty pad to make a pad from it (`project/pads.ts`).

---

## 7. Playback: every play control

| Control | Where | What it plays |
|---|---|---|
| Play/Stop | Playlist toolbar (`Playlist.tsx`); Space anywhere | the whole playlist from the playhead (`togglePlaylist` in `audio/transport.ts`) |
| Play take | `PatternStrip` (`Pattern.tsx`) | the selected take on a loop (`togglePatternPlay`); with what Record → Play along with says |
| Play (take editor) | `TakeEditor.tsx` bar, ruler click, Space inside the editor | the take from the marker (`playFrom` → `togglePatternPlay`); alone unless "Play along" is on |
| Record | `Record.tsx`; Shift+R | playlist/song/nothing underneath + the take as it grows |
| Pads (click or key) | `Pads.tsx` `pressPad` | one pad (`hit` in `audio/engine.ts`) |
| Play section | `Waveform.tsx` toolbar (and Tap mode's Start/Tap, Space) | the chosen section of the song (wavesurfer) |
| Play (Picker) and Space | `Picker.tsx` | the song or the part, via wavesurfer; listening speed slider |
| "Hear it at this length" | `Picker.tsx` toolbar | the part stretched to the chosen Length (Tone player) |
| Play this clip | clip right-click menu (`previewClip` in `Playlist.tsx`) | one clip once |
| Hear a lane | click a pad name in the take editor | that pad once |
| Clicking empty space | `App.tsx` + `audio/pause.ts` | pauses whatever plays (playlist or take); a second click resumes; also stops sounding pads |
| Slider release, Reverse, add effect | `SoundEditor` / `FxRack` | a preview of that pad |

Two engines: the Tone.js transport (playlist, takes, pads) and wavesurfer (Waveform, Picker). They do not share a clock.

---

## 8. Timeline drawing

- **Playlist** (`Playlist.tsx`): DOM. Each clip is an absolutely-positioned `div` (`ClipView`) with a small `<canvas>` for its waveform (or its hits for a take block), an SVG for fade shading, and handles. Grid lines are one SVG (`GridLines`). Ruler rows: markers, loop, bars. Playhead is one `div` moved with `transform: translateX()` on every animation frame from `livePosition()`, so it never re-renders React. Constants: `TRACK_H = 56`, `HEAD_W = 172`.
- **Zoom:** state `ppb` (pixels per beat). Mouse wheel zooms around the pointer (2–400); Shift+wheel scrolls sideways; Ctrl+wheel scrolls vertically; middle-drag pans. The take editor uses `ppb` 12–640 (Ctrl+wheel, +/− buttons). The Automation panel has its own zoom.
- **Snap:** `options.grid`: 0 = bar, 1 = beat, .5, .25, −1 = off. `pl.snap(beat)` → `snapBeat` in `project/sound.ts` (time signatures supported). Used for moving, resizing, dropping, marker moves, pasting at the playhead. The take editor has its own Snap (1/4, 1/8, 1/16, 1/32, Off; Alt = free).
- **Loop:** `arrangement.loop = {start, end, on}` in beats. Drag in the ruler's loop row sets it and turns it on; a click toggles; the Loop button toggles. `applyLoop` copies it to the Tone transport. Export has "Loop only (.wav)" when it is on.
- **Waveform and Picker:** wavesurfer.js + its Regions plugin. wavesurfer renders in a shadow DOM, so the Picker injects its own CSS (`BAR_CSS`) and styles region handles with `::part(...)` in `styles.css`. Zoom is in `audio/wheelZoom.ts`. Fine grid, flags, repeat point and edge strips are DOM overlays; the stretch strip is a canvas.
- **Automation:** DOM and SVG: a polyline plus draggable points (add on click, drag, right-click or double-click removes).

---

## 9. Settings

- **Stored in** `localStorage` key `dreamchop-options` (`store.ts`, `OPTIONS_KEY`, written by `setOption`). Merged over `DEFAULT_OPTIONS` on load, so new fields are safe for old saves. The project is separate: IndexedDB (`platform/storage.ts`, key `dreamchop-project-v3`, audio under `dreamchop-audio-<id>`), autosaved 600 ms after a change (`project/persist.ts`). Not saved at all: `chopMode`, `autoAmount`, `evenParts` (kept in memory only).
- **Where edited:** `components/Options.tsx` (Settings dialog) for most; Record gear for `rec*`; Playlist Snap select for `grid`; take editor for `teAlong`, `teAdvanced`.
- **How to add a "knobs or sliders" option:**
  1. `store.ts`: add `controlStyle: 'sliders' | 'knobs'` to `Options` and `DEFAULT_OPTIONS`.
  2. `Options.tsx`: add a `Row` in a category (existing "Sound & mixing", or a new "Look" category) with `<Segmented>`, calling `change({ controlStyle: v })`.
  3. Make one `Control`/`Slider` render knobs when the option is `knobs`. Today `Slider` is used for sound/effects/take editor, but the mixer, track volume, master, Record timing, Picker speed and Waveform amount are raw `<input type="range">` (see section 4). They would have to switch to the shared component for the option to apply everywhere.
  4. Reset settings (`change(DEFAULT_OPTIONS)`) and the settings search (`keywords`) pick the new row up automatically.

---

## 10. Everything in the UI

**Top bar:** DreamChop wordmark; Undo, Redo; **Export** menu: Song (.wav), Song (.mp3), Loop only (.wav) (only when Loop is on), Stems, one per track (.wav) (advanced), This song's pads (.wav) (one file per pad); **Settings**.

**Settings dialog** (`Options.tsx`): search; categories: Pads & chopping (Pad layout, Choosing parts, Snap cuts to sounds); Playlist (Snap clips to, Follow the playhead); Sound & mixing (Advanced tools, MP3 quality); Connections (Song links / Cobalt status, Stem splitter status, each with the Docker command if off); Your data (storage used, Reset settings…, Delete project…, both with a confirm step). A **Shortcuts** page. Esc closes; Tab stays inside; app shortcuts pause while it is open.

**Import** (`Import.tsx`): link field + Load (button becomes a progress bar), "or drop a file · browse", error text, Back (when songs exist). Drop files on the Library tabs bar also imports.

**Library:** Kit tab; song tabs (name, BPM, key); stems grouped under their song (Drums, Bass, Vocals, Melody & rest); double-click renames; **"···" menu** on the selected song: Color (8 swatches), BPM, Key, Match key to… + Match, Rename, Song sound, Split into stems, Copy song, Remove song (confirm); + Add song; Alt+←/→ previous/next song.

**Waveform / Cut a section:** play section; Whole song / Zoom to section; modes Auto (Fewer…More), Even (4, 8, 16), Tap (Start/Tap, Clear); drag the section region; click adds a cut, drag moves, double-click removes; chop counter (with "unused").

**Pads:** press or key; drag a pad to the playlist or onto an empty pad; names; Kit pads show their source song (◇ = unlinked). **PadInspector:** name, length, SoundEditor (This pad), Change part, Save chop (.wav), Clear pad; "Song sound" button when no pad is selected. **KitInspector:** source, "Linked to the song's pad" checkbox, SoundEditor, Change pad, Remove. **KitChooser** dialog: song tabs, pad grid (hover to hear, click to use).

**Picker** (big dialog): zoom (Whole song, 4×, 16×, Part), strips above/below the waveform (start/end), waveform drag to scroll, right-click repeat point (draggable), flags, fine grid, stretch view, play, listening speed, range readout, Length − / + / hear / As is, advanced: Snap to beats, Fit to sounds; Cancel; Use for pad N. Keys: Space, Enter, Esc.

**Sound editor** (song / pad / clip): Volume, Pitch, Fade in, Fade out, Reverse, Effects rack (+ Add menu in groups Color, Punch, Space, Motion; per effect on/off, move up, remove, params), advanced: Pan, Stretch, Tape style, Formant, Low cut, High cut, Play mode (One-shot/Gate), Match project tempo (song level only); Reset; a line listing what the levels above add.

**Pattern strip:** Record, recording settings gear (Play along with, Length, Count-in, Metronome, Snap to, Timing, Hold for length), Play take, take chips (click = edit, drag to playlist, double-click rename, × delete).

**Take editor:** Play, take name, zoom −/+, Play along, Reset, Settings toggle, Close; Settings rows: Length, Trim silence, Snap, Copy take, Fix timing + Strength + Swing; hit inspector (Pad, Volume, Pitch, Start, Fade in, Fade out, Reset); lanes with "+ Lane"; ruler; cursor marker and playhead; hit handles: right edge always, left edge trim and corner fades only with Settings on.

**Playlist:** Play/Stop, position, BPM field (40–240), Loop, Snap select; ruler rows: markers (double-click add; drag; double-click rename; right-click remove), loop, bars (click or drag to seek); track heads (double-click rename, M, S, volume, ×), + Track; clips (drag, resize edges, fade handles, gain line, Alt+drag gain, double-click edit sound, linked ∞ badge, rename); box select; **right-click menu** on a clip: Play this clip, Edit sound, Rename, Color (16 swatches), Copy effects, Paste effects, Split here, Duplicate, Copy, Make unique, Delete; on empty space: Paste here, Add marker here; middle-click deletes a clip. **ClipInspector:** name, Make unique, SoundEditor (This clip), Close.

**Automation** (advanced): track select, parameter buttons (Volume, Pan, Filter, Saturation), Add lane / Clear / Remove lane, click to add a point, drag, right-click or double-click removes, hover value, wheel zoom.

**Mixer** (advanced): per track strip: fader, M, S, Pan, Bass/Mids/Treble, Comp, Saturate, Crush, Vinyl, Duck for + Amount; Master strip. **Output panel** (non-advanced): meter + master volume.

**Keyboard** (`App.tsx` unless noted; all ignored while typing in a field):
- Pad keys (down plays, up releases/gate); Space = play/stop playlist; Shift+R = record; Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y.
- Playlist: Ctrl+B duplicate, Ctrl+C / Ctrl+V copy/paste at playhead, Ctrl+A select all, Delete/Backspace delete, Ctrl+E split at playhead, Alt+T marker, Esc deselect, Ctrl/Shift-click add to selection.
- Library: Alt+← / Alt+→.
- Take editor (when focused): Delete/Backspace, Ctrl+A/C/X/V/D, Esc, Space, ←/→ nudge (Alt = fine), ↑/↓ change lane; Shift/Ctrl-click multi-select; Alt-drag = no snap; Ctrl+wheel zoom; double-click empty lane adds a hit; right-click deletes a hit.
- Picker: Space, Enter, Esc. Waveform in Tap mode: Space. Dialogs/menus: Esc.
- The Settings → Shortcuts page is out of date: it still says "Right-click hit: remove a hit in the pattern grid" (the grid was shelved) and lacks Ctrl+E, the take editor keys and the Picker keys. Rebuild it from the list above.

---

## 11. Risky or slow to restyle

1. **Pixel math in TypeScript that must match the CSS.** `Playlist.tsx` hit-tests with `TRACK_H = 56`, `HEAD_W = 172` and a hard-coded `48` for the ruler height (functions `at`, `onLanesDown`). `TakeEditor.tsx` uses `LANE = 64`; `Automation.tsx` uses `LANE_H = 150`. Changing a row or header size in CSS without changing these breaks dragging, selecting and dropping.
2. **wavesurfer.js in a shadow DOM** (`Waveform.tsx`, `Picker.tsx`): normal CSS does not reach inside. Waveform colors are JS options; bar-grid styles are a CSS string injected into the shadow root; region handles use `::part()` in `styles.css`. Restyling the waveforms means editing TypeScript, not just CSS.
3. **Canvas drawing with hard-coded colors:** clip waveforms (`ClipView`), take-hit waveforms (`HitWave`), and the Picker's stretch strip. (The take chips are DOM dots colored by `PAD_COLORS`.) A new palette or dark mode will not reach them without code changes.
4. **No theme layer:** ~87 hard-coded hex colors in CSS plus `PAD_COLORS` / `SONG_COLORS` in `store.ts`, no spacing or type tokens. Dark mode needs all of them replaced first.
5. **Behavior tied to class names:** `App.tsx`'s "click empty space pauses" uses `closest('.pad, button, input, …, .pl-scroll, .pattern, .picker, .inspector, .take-editor, .fx-rack, .pl-menu')`; the playlist's drop onto pads uses `.pad.empty[data-pad]`; `Pads.tsx` toggles `.drop` imperatively; clips use `[data-clip-id]`. Renaming these classes silently breaks behavior.
6. **Native sliders are used in about 9 places** with only `accent-color` styling. A knob or custom slider look means replacing `Slider` plus the raw `<input type="range">` spots (section 4), and keeping double-click reset, `endGesture` on release and `onEnd` previews.
7. **Playheads move outside React** (direct `style.transform` in a requestAnimationFrame loop in `Playlist`, `TakeEditor`, `Automation`). Keep that when redesigning, or playback will lag.
8. **Pads are `div`s on purpose** (Firefox cannot drag a `<button>`); keep `draggable`, role and key handling if you swap the element.
9. **Large screens:** the playlist is a very wide scroller; the layout is a single column at `max-width: 1040px` with fixed-width columns (pad panel `320px` inspector, Picker `min(1200px, 94vw)`). A multi-column redesign touches `.app`, `.workspace`, `.pad-panel`, `.picker` and the panels' internal assumptions.
10. **Tooltip-only help** is a product rule here; many controls rely on `title=` for their only explanation, so a redesign must not drop tooltips or replace them with visible text.
11. **Cheap to restyle:** buttons, segmented controls, panels, menus and the Settings dialog; they all use shared classes (`.btn`, `.segmented`, `.panel`, `.menu-list`) and the `:root` variables.
