# Rules for new features

How every window, menu, control and function in DreamChop is built. The reasons are in [UNIFY-AUDIT.md](UNIFY-AUDIT.md).

## Always

- The sound, the timing and the saved project format don't change by accident. A new field in the project is optional, and old projects open as before (`project/upgrade.ts`).
- Every change to the project goes through `useStore.getState().update(recipe, key)`. That gives undo and autosave for free.
- No visible help text. Explanations go into tooltips (`title`), icon buttons also need a name (`aria-label`; `Button` with only an `icon` uses its title).
- After each change: `npx tsc --noEmit`, `npx vitest run`, `npm run build`, and try it in the app. Say honestly what you didn't try.

## Look (Dream Deck)

Pale pink, purple outlines, simple shapes, flat colors.

- Colors, sizes, shadows, layers: only variables from `src/ui/tokens.css`. A see-through one is `color-mix(in srgb, var(--ink) 10%, transparent)`. Pad and song colors, and the colors for canvas drawing (`DREAM_CANVAS`), are in `store.ts`.
- Corners: `--r-clip` 4, `--r-control` 6, `--r-card` 8, `--r` 14 (windows). Text: `--t-tiny` 10 to `--t-title` 14, `--t-large` 22. Heights: `--h-small` 24, `--h` 28, `--h-large` 36.
- **Mint** = it is running or switched on (`on`). **Dark** = this one is chosen, or its menu is open (`chosen`).
- Shared parts are styled in `src/ui/ui.css`, a window only in its own file next to it. A class is never styled in two files. `!important` only against a library's own look, for the drag cursor and for reduced motion.
- Animations: under 300 ms, and off with `prefers-reduced-motion`.
- Chop and the pad chooser keep their own look. Their buttons, knobs, keys and closing are the shared ones.

## Parts (`src/ui`)

| You need | Use |
|---|---|
| A window | An entry in `WINDOWS` (`deck.ts`) and its component in `Deck.tsx`. Its title and tools go into the header with `WinTools`, never a second header. |
| A dialog | `Dialog`. To ask: `confirm`, `askName`, `askWhich`. Never the browser's own boxes. |
| A menu | `Menu` with `MenuItem` and `MenuLine`. `panel` when it holds settings. |
| A button | `Button`: `look` main, quiet or danger; `size` small or large; `on`, `chosen`, `icon`. |
| A few choices | `Segmented`. Many: `Dropdown`. |
| On or off | `Toggle`, `LabeledToggle` |
| A number to turn | `ValueControl`. The Controls setting decides knob or slider, `look="fader"` is always a fader. |
| To say what the app is doing, or what went wrong | `set({ busy })` and `fail()`; `Status` shows both at the bottom. Long work also shows how far it is, on the thing itself, and has Stop. |
| A color, a name in place | `Swatches`, `NameField` |
| Mute and solo, a level | `MuteSolo`, `Meter` |
| The settings of a sound | `SoundHeader` on top, then `SoundEditor` |
| An icon | A line in `ICONS` (`icons.tsx`), 16 × 16 |
| A value as text | `format.ts`: `+3 dB`, `35%`, `L20`, `1.50×`, `2 bars` |

`ValueControl` has dragging, the wheel (Shift: fine), arrow keys, double-click to reset, Overdrive (`over`) and one undo step per turn built in. **A new look** (another slider, for example) is one small component that takes `LookProps`, like `KnobLook`; nothing else changes.

## Actions and keys

- Every action with a key is a line in `ACTIONS` (`actions.ts`). Settings > Shortcuts, menus and tooltips read it from there: `tip('Undo', 'app.undo')`, `<MenuItem action="playlist.copy">`.
- What a key does is said with `useKeys(level, handlers)`. Levels from bottom to top: `app`, `window`, `float`, `dialog`, `menu`. The topmost one gets the key; a handler that returns `false` passes it on.
- No own `keydown` listeners on the window. An `onKeyDown` on an element is fine for that element (Enter on a pad).

The same everywhere:

| | |
|---|---|
| Ctrl+B | Duplicate |
| Ctrl+D | Loop off, only in the playlist |
| Space | Play what you are working in, else the playlist |
| Esc | Close only the topmost thing |
| Wheel | Zoom (`useWheelZoom`; the two song waves: `audio/wheelZoom.ts`). Shift: sideways. Ctrl: up and down |
| Right-click | Menu on big things (clips), delete on small marks (notes, points, markers) |
| Double-click | Rename a name, reset a knob, edit a clip |

## Undo

- `key` joins changes into one step, so it names the thing and what changes: `trackvol-${id}`. Without a key every call is its own step.
- A drag is one step: `drag(move, up)` from `ui/drag.ts` ends it by itself. Where you don't use it, call `endGesture()` at the end.
- Things found out by themselves (tempo, key, the note of a sound) are not undo steps.

## Saving

- The project saves itself (`project/persist.ts`), also when the tab closes.
- Signed in, the project is also saved to the account (`cloud/sync.ts`). Replacing the open project goes through `showProject`, after `leaveProject`, so nothing is saved over the wrong one.
- Everything else a browser remembers goes through `recall` and `remember` (`project/remember.ts`). Names start with `dreamchop.`. Names and formats in use never change.

## Words

| Word | Means |
|---|---|
| Part | What a pad plays |
| Section | The marked area in the Song window |
| Piece | Inside Chop |
| Take | Played notes, or piano |
| Beat | Drum steps |
| Clip | Anything in the playlist |
| Delete / Clear / Reset | Gone / emptied / back to how it was |
| Split / Duplicate / Export / Snap | Never "cut in two", "repeat", "save as file", "grid" |

In the code and in saved files a take or beat is a `pattern`.

## Code

- One place per job. Before writing a helper, look in `project/util.ts` (`clamp`, `clone`, `arrOf`, `BPB`), `project/notes.ts`, `project/open.ts` (`openSong`), `project/zip.ts`, `ui/drag.ts`, `ui/zoom.ts`.
- `export` only what another file uses. Delete old code once nothing uses it.
- Files are named after what they show.
