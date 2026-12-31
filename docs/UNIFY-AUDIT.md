# DreamChop: unify audit (step 1)

**Done** on the branch `unify` (steps 1 to 13). The rules that came out of it are in [RULES.md](RULES.md); this list stays as the reason for them.

Every row names what differs today and the one standard to use.
"Seen" = tried in the running app. Everything else was read in the code.

Fixed rules: no features added or removed; sound, timing and the saved project format stay as they are;
Dream Deck style (pale pink, purple outlines, simple shapes, flat colors); no visible help text, only tooltips.
Chop and the pad chooser keep their own look and layout. They share only what is under it (colors, keys, closing, knob).

## 0. Bugs found on the way

| # | Problem | How sure | Fix in |
|---|---|---|---|
| B1 | Remove a song, then undo: the song comes back, but its audio is already deleted from the browser's storage. After a reload it is silent. | Seen | Library |
| B2 | In Chop, once a knob has the focus (you just turned Pitch), Chop ignores its own keys and the app behind it gets them: Delete removes the whole clip, and by the same code Space plays the playlist. | Seen for Delete (focus set by script) | Chop |
| B3 | Autosave waits 0.6 s and nothing saves when the tab closes, so the last change can be lost. | Code | Shared base |
| B4 | Typing the BPM of two songs one after another becomes one undo step (the key `song-bpm` has no song in it). | Code | Library |
| B5 | Settings > Shortcuts is a hand-written list: Ctrl+E, Ctrl+D and all keys of Chop, piano, takes, pad chooser and Song are missing. | Code | Shared base |

## 1. Design

| # | Today | Standard |
|---|---|---|
| D1 | Colors are variables in `styles.css`, but about 135 more are written directly in CSS and components, including old grays (`#26232F` as rgba, `#b4b0bd`, `#eee`, `#555`) and 3 reds, 2 greens, 2 oranges. | Only variables. New ones for shadow, backdrop, start, end, record, marker. Pad and song colors stay in `store.ts`. |
| D2 | `--ink-2` and `--ink-3` are the same color. | Keep `--ink-2`. |
| D3 | Corners: 12 different sizes (1 to 16 px) beside 4 variables. | Clip 4, control 6, card 8, window 14, round 50 %. |
| D4 | Text: 14 sizes, among them 9, 9.5, 10.5, 11.5 and 12.5 px. | 10 (tiny labels in clips), 11, 12, 13, 14, 22. The display keeps its own. |
| D5 | Button and field heights: about 14, from 20 to 48 px. | Small 24, normal 28, large 36. Play is its own size. |
| D6 | Layers (`z-index`): 0 to 60 chosen per file. A menu (50) can lie under a dialog or beside another menu (10, 30, 60). | Named levels: window 20, floating 30, dialog 50, menu 60. |
| D7 | Shadows: 7 versions. | One for menus and dialogs, one for windows. |
| D8 | Disabled: 0.35, 0.4 and 0.45 see-through. | 0.4. |
| D9 | About 70 classes are styled in `styles.css` and again in the window's own file, so the result depends on load order. 12 `!important`. | One place per class: shared parts in shared CSS, the rest in the window's file. |
| D10 | "On" has three looks: mint (`on`), dark (`chosen`, segmented), plus own ones for M/S, tabs, chips. | Mint = it is running or switched on. Dark = this one is chosen. |

## 2. Shared parts

| # | Today | Standard |
|---|---|---|
| P1 | **Windows**: `Window` in `Deck.tsx` is good. But Beat, Take and Clip draw a second header or Close button inside it. | `Window` only. Title and tools go into its header (`WinTools`). |
| P2 | **Menus**: 7 (Export, Windows, song, library "+ Add", clip, track, effects) plus the recording panel. 4 looks. Clip and track menus have a thin pale line, the others a 2 px purple outline. | One `Menu`: 2 px outline, paper background, 28 px rows, optional shortcut on the right. Always kept on screen. |
| P3 | **Closing a menu**: 6 copies of the code. "+ Add" in the Library doesn't close on Esc or a click outside. Esc in Export and Windows also clears your clip selection; in the others it doesn't. | Click outside, Esc, resize and scrolling close it. Esc closes only the topmost thing. |
| P4 | **Dialogs**: Settings, Kit chooser, pad chooser and Chop each have their own backdrop and closing code. Only Settings keeps Tab inside and gives the focus back. | One `Dialog` (backdrop, Esc, click outside, Tab stays inside, focus goes back). Chop and pad chooser use it without its look. |
| P5 | **Asking first**: browser box (open project), text in the menu (remove song), two-step button (settings). **Asking a name**: browser box (save and delete a beat). | One `Dialog` for confirm and name. |
| P6 | **Buttons**: `.btn`, `.icon-btn`, `.chop-btn`, `.mx-btn`, `.pl-ms`, `.pl-more`, `.lib-more`, `.fx-x`, `.rec-gear`, `.lib-match-btn`, `.add`, plain ones. | `Button`: normal, main, quiet, danger; small, normal, large; icon only. Chop keeps its look. |
| P7 | **Mute / Solo**: two versions (mixer, playlist), only one tells screen readers its state. | One `MuteSolo`. |
| P8 | **Choice rows**: `segmented` built by hand in 6 files, `Segmented` in Settings, `seg()` in Record, `chop-seg`, chips. | One `Segmented`. |
| P9 | **On/off**: switch in Settings, checkboxes with 4 looks elsewhere. | One `Toggle`. |
| P10 | **Dropdowns**: 26 `select`s, about 6 looks. | One `Dropdown` around the browser's own list (works on phones and with keys). |
| P11 | **Color pickers**: 4 (song, clip menu, clip window, Chop). | One `Swatches`. |
| P12 | **Knobs**: `Knob`, a second `Knob` in the mixer, `Slider` in the sound editor (which is a knob), and the mixer's volume fader, which has no wheel, no fine step and ignores Overdrive. Playlist volume and beat knobs calculate Overdrive by hand. | One `ValueControl` with `look: knob, slider, fader`. Drag, wheel, Shift = fine, arrow keys, double-click = reset, Overdrive and one undo step per drag are built in. |
| P13 | Sliders already exist as a setting ("Controls"). | Stays. `ValueControl` draws them, so a new look needs one new drawing part only. |
| P14 | **Icons**: `Icon` 3 times, gear 3 times, close cross 4 times, play/stop inside `Waveform.tsx`. | One `icons.tsx`. |
| P15 | **Level meters**: 3 (display, mixer, tracks), same formula 3 times. | One `Meter`. |
| P16 | **Rename in place**: 5 (song, take, track, clip, marker). Esc cancels in some and saves in others. | One `NameField`: Enter or click away saves, Esc cancels. |
| P17 | **Sound windows**: a pad has its name, length, Reset, Export, Change part and Clear in the window's header. Kit pads, the song's sound and clips have only some of these, in other places. | One `SoundHeader` for all four: color, name and length left, the buttons right, in the same order. |

## 3. Behavior

| # | Today | Standard |
|---|---|---|
| H1 | 14 separate key listeners. Which one wins depends on the order they were added. | One central list of actions (`name, keys, where, run`). The topmost window gets the key first. Settings shows the list from it. |
| H2 | **Duplicate**: Ctrl+B in playlist and piano, Ctrl+D in Chop and takes. In the playlist and the piano Ctrl+D removes the loop. | Ctrl+B = duplicate everywhere. Ctrl+D = loop off, only in the playlist. |
| H3 | **Space**: plays the pad or take in Chop, pad chooser and takes, but in the piano it plays the playlist. | Space plays what you are working in, else the playlist. |
| H4 | **Cut in two**: Ctrl+E in the playlist, S in Chop. | Both stay (S is quick in Chop), both in the list under one name: Split. |
| H5 | **Cut (Ctrl+X)** works in piano and takes, not in playlist and Chop. | Stays as it is: adding it would be a new feature. |
| H6 | **"Am I typing?"** exists 4 times, with different answers for knobs and checkboxes (the reason for B2). | One `isTyping`. Knobs never count as typing. |
| H7 | **Mouse wheel**: zooms in playlist, automation and song views; scrolls in piano, takes and Chop, where Ctrl + wheel zooms. Settings says wheel = zoom. | Wheel = zoom, Shift = sideways, Ctrl = up and down, middle-drag = move around. |
| H8 | **Right-click**: opens a menu on clips, deletes notes, hits, steps, points and markers. On the save-beat button it deletes a saved beat. | Clips and other big things: menu. Small marks: delete. Buttons: nothing hidden, so deleting a saved beat goes into the `Dialog`. |
| H9 | **Double-click**: edits a clip, renames a song, track, take or marker, fills a window, resets a knob. | Stays. Names: rename. Knobs: reset. |
| H10 | **Undo**: all project changes go through `update()`. But each control must end its own step (`endGesture`, 12 files); forgotten ones join two edits. | `ValueControl` and `NameField` end the step themselves. Every key has the id of the thing it changes. |
| H11 | **Autosave** covers the project. Window layout, zoom, folded lists and saved beats are stored in 8 places with 2 name styles. | One `remember()` helper. The stored names stay, so nothing is lost. |
| H12 | Settings, window layout and saved beats are not part of undo. | Stays: they aren't the project. |

## 4. Names

| # | Today | Standard |
|---|---|---|
| N1 | Take, pattern, beat and block for the same thing. | **Take** (played or piano), **beat** (drum steps). In the playlist everything is a **clip**. In the code and the saved file it stays `pattern`. |
| N2 | Part, chop, section, piece. | **Part** = what a pad plays. **Section** = the marked area in the Song window. **Piece** = inside Chop. |
| N3 | Remove, Delete, Clear, Empty, Reset. | **Delete** = gone. **Clear** = empty it. **Reset** = back to how it was. |
| N4 | Close, Done, ×. | Windows and dialogs: the round close button. **Done** and **Cancel** only where something is confirmed. |
| N5 | Same effect, other name: Comp / Compression, Saturate / Saturation, Distort / Distortion, Crush / Bitcrush, Mids / Middle. | The effect list's names. Middle. |
| N6 | Snap, Grid, Snap to, Snap clips to. | **Snap**. |
| N7 | Values: percent with and without %, dB with and without unit, + sometimes missing. | One `format.ts`: `+3 dB`, `35 %`, `L20`, `C`, `1.50×`. |
| N8 | "Save chop" on a pad and "Export" for the rest, both download a file. | **Export**. |
| N9 | Code: `takeEditor`, `editing`, `picking`, `kitPick`, `adding` for "what is open"; `Modules.tsx` holds the output, `DreamDeck.css` the windows. | Files named after what they show: `Output.tsx`, `Window.css`. The state names change with their module. |

## 5. Duplicate code

| What | Copies | Goes to |
|---|---|---|
| Close on click outside / Esc | TopBar, Record, FxRack, Playlist (2), Library | `Menu` |
| Keep a menu on screen | Playlist (2), FxRack | `Menu` |
| `typing` / `isTyping` | App, PianoRoll, Library, ChopWindow | `ui/keys.ts` |
| `Icon`, gear, cross | ChopWindow, Deck, Playlist, Record, BeatEditor, DrumDesigner, TakeEditor, Kit, Options | `ui/icons.tsx` |
| Note names | piano, drumSynth, key, Library | `project/notes.ts` |
| `fmtBeats`, `db`, `pct`, pan, `signed`, bars | ChopWindow, Picker, Mixer, SoundEditor, TakeEditor, fxList, Modules, Pattern | `ui/format.ts` |
| `arrOf` (3), `clone` (2), `st` (7), `clamp` | project files, Automation, TakeEditor | `project/util.ts` |
| `unzip` | projectFile, sampleKit | one, with the same limits |
| Beats per bar | recorder, Pattern, PianoRoll, TakeEditor | one constant |
| Zoom with the wheel | Playlist, Automation, PianoRoll, ChopWindow, TakeEditor, wheelZoom | `ui/zoom.ts` |
| Copy / paste of notes | PianoRoll, TakeEditor | stays apart: the piano pastes at the playhead or after the selection, a take at its cursor |
| "Go to this song" (clears 5 things) | Library, TopBar, drums, pads, sampleKit | one `openSong()` |
| Master volume | TopBar, Modules | one `OutputVolume` |
| Song list | Library and the tabs in the top bar | Both stay, but share `openSong()` |

Same name, different job, so they stay apart but get clearer names: `songEnd` (playlist / export), `keyRoot`, `peaks`, `GAP`, `EPS`.

## 6. Not used any more

- CSS: `.take-edit`, `.swatches`.
- Code: `clampPitch` (only its test uses it).
- About 45 functions and types are `export`ed but only used in their own file or in tests.
- Old Dream Deck predecessors in `styles.css` that the window files overwrite (part of D9).

## 7. Order for steps 2 and 3

Branch `unify`, one commit per line. After each: type check, tests, build, and trying it in the app.

1. Shared base: variables, `Window`, `Menu`, `Dialog`, `Button`, `Dropdown`, `Segmented`, `Toggle`, `ValueControl`, icons, formats, actions and shortcuts, B3, B5
2. Top bar and Settings
3. Library and import (B1, B4)
4. Pads, Kit, recording
5. Pad settings, sound editor, effects
6. Mixer and Output
7. Automation
8. Song window and pad chooser (own look stays)
9. Beat editor, drum designer, take editor
10. Piano
11. Chop (own look stays, B2)
12. Playlist and clip window
13. Remove what is left over, write `docs/RULES.md`

## 8. Decided

1. Ctrl+B duplicates everywhere. Ctrl+D only turns the playlist's loop off.
2. The mouse wheel zooms everywhere. Shift: sideways. Ctrl: up and down.
