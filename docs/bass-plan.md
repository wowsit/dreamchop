# Bass: the plan

## From a chopped sample to a good bassline

What someone without music knowledge runs into today: they have a chop on a pad, maybe a beat. For bass
they need an 808 row in the beat editor (no lengths, no slides, blind to the sample), or a piano take (which
notes?). Nothing knows what the sample plays.

The new way:

1. Press **+ Bass**. DreamChop takes the chop you are working on, listens to it (key, the root note of every
   half bar, where the kick hits) and opens the Bass window with a bassline already in it.
2. Press play: chop, beat and bass loop together.
3. Press **Reroll** until you like one. Turn *Simple … Wild*. Lock the beats you want to keep.
4. Pick a sound, turn a knob or two, drag a note if you like.
5. **Add to playlist**. The bass lands under the chop.

That is under a minute, and every step leaves normal notes and settings behind.

## Three designs

**A. A smarter 808 row in the beat editor.** Smallest change. But steps have no lengths and no slides, every
step is a separate sound (so no real glide), and the chop isn't in view. It stays what it is: drums.

**B. A bass mode in the piano roll.** Reuses the roll. But the piano plays a *pad* at other pitches: each note
is its own stretched sample, notes ring together, and glide between notes is impossible. The roll is also made
for chords, with many tools a beginner doesn't need here.

**C. A bass is its own instrument, with one window for everything.** The notes and knobs are the project data,
the audio is made from them as one continuous line, like drum kits are made from their knobs.

**Chosen: C.** Real glide needs one voice that plays the whole line. One window lets you see *why* a note fits:
chop on top, kicks behind the notes, key marked in the grid. And because the line becomes the audio of a song
entry, the playlist, effects, mixer, export and project file work with it without knowing about it.

## How it is built

| Layer | New | Reused |
|---|---|---|
| project | `types.ts`: optional `Song.bass` (notes, sound, knobs, key, chop, kick, duck, locks). `bass.ts`: every change. `bassIdeas.ts`, `happyAccident.ts`, `duck.ts`: the three plugins, pure functions | `piano.ts` scales, `parseKey`, `snapToScale`, `seeded`; `update()` for undo and autosave; `upgrade.ts` |
| audio | `bassSynth.ts`: notes to audio. `bassMix.ts`: chop, beat and bass as loops, and listening to the chop. `bassPlay.ts`: plays the loops. `eventSound.ts`: one event's sound, with duck | `renderSound`, `clipEvents`, key detection, FFT from `onsets.ts`, `getMaster` |
| store / ui | `bass` (which one is open), a `WINDOWS` entry, `bass.*` actions | Deck windows, `Button`, `Segmented`, `Dropdown`, `ValueControl`, `useKeys`, `drag`, `useWheelZoom`, tokens |
| components | `Bass.tsx`, `BassRoll.tsx`, `BassPlugins.tsx`, `Bass.css` | `WinTools`, playlist clips, Library sections, top tabs |

Decisions:

- **A bass is a song with `bass` set**, like a drum kit is a song with `drums` set. Its clip repeats the line as
  far as you stretch it. Its audio is never the source of truth: it is made again when a note, a knob or the
  tempo changes, and after loading. So undo, autosave and project files only carry a few numbers.
- **Monophonic**: placing a note cuts the one before it. Notes that touch slide into each other when Glide is up.
- **The chop** is a pad, or a clip you cut up in the Chop window. Its key is the song's key moved by the pad's
  pitch, or found in the chop itself. Correcting the key moves the notes with it.
- **The kicks** come from a beat, or are found in the chop. Clicking the kick row changes the beat itself.

### The plugins

- **Bassline Ideas.** The first note of each bar is the chop's root there, notes prefer the kicks, and
  the second half answers the first. *Simple … Wild* adds off-beats, octaves, fifths, walking notes and slides.
  The same seed gives the same line. Locked beats stay. Changing the knob only rewrites a line you haven't touched.
- **Duck.** Not a compressor that listens, but exact: it knows where the kicks are, so it also works for quiet
  kicks, sounds the same in playback and export, and is two amounts and a time you can turn back to zero.
- **Happy Accident.** One to a few small changes that stay in the key: an octave jump, a neighbour note, a
  sixteenth early or late, a pickup, a slide, a rest. Changed notes light up. Locked beats stay.

Built as asked; no better three were needed. The one addition is listening to the chop's root notes, because a
bassline that follows the sample's chords is what makes it sound right.

## What could go wrong

- Old projects: every new field is optional, and `upgradeProject` doesn't touch projects without a bass.
- Bars have four beats in the Bass window (as in beats and takes).
- Key detection can be wrong, above all for short or noisy chops. That's why the key is a visible control.

## Going live, and back

Work happens on the branch `bass`; a push to `main` publishes (GitHub Pages, `.github/workflows/pages.yml`).

Last version before the bass: **`d63fa2e`**, marked with the tag `before-bass`. To go back:

```
git switch main
git revert --no-edit before-bass..HEAD
git push origin main
```

That publishes the old app again as a new commit. Projects saved with a bass still open there: the bass shows up
as a song without sound, and the rest works. Going forward again is reverting the revert.
