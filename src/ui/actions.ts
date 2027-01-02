/**
 * Every action with a key, in one place. Windows say what an action does with useKeys();
 * Settings > Shortcuts and the menus show the keys from here.
 *
 * keys: "Ctrl+Shift+Z" (Ctrl is also Cmd on a Mac). show: how to write it when it isn't one key.
 * typing: also works while writing text. repeat: holding the key repeats it.
 */
type Action = { label: string; keys: readonly string[]; show?: string; typing?: boolean; repeat?: boolean }

export const ACTIONS = {
  'app.play': { label: 'Play / stop the playlist', keys: ['Space'] },
  'app.record': { label: 'Record a take / stop', keys: ['Shift+R'] },
  'app.undo': { label: 'Undo', keys: ['Ctrl+Z'], repeat: true },
  'app.redo': { label: 'Redo', keys: ['Ctrl+Shift+Z', 'Ctrl+Y'], repeat: true },
  'app.prevSong': { label: 'Previous song', keys: ['Alt+ArrowLeft'] },
  'app.nextSong': { label: 'Next song', keys: ['Alt+ArrowRight'] },
  'app.close': { label: 'Close or deselect', keys: ['Escape'], typing: true },

  'pads.play': { label: 'Play a pad', keys: [] },

  'playlist.duplicate': { label: 'Duplicate', keys: ['Ctrl+B'], repeat: true },
  'playlist.copy': { label: 'Copy', keys: ['Ctrl+C'] },
  'playlist.paste': { label: 'Paste at the playhead', keys: ['Ctrl+V'], repeat: true },
  'playlist.all': { label: 'Select all', keys: ['Ctrl+A'] },
  'playlist.split': { label: 'Split at the playhead', keys: ['Ctrl+E'] },
  'playlist.delete': { label: 'Delete', keys: ['Delete', 'Backspace'] },
  'playlist.loopOff': { label: 'Loop off', keys: ['Ctrl+D'] },
  'playlist.marker': { label: 'Add a marker', keys: ['Alt+T'] },

  'piano.play': { label: 'Play / stop the take', keys: ['Space'] },
  'piano.note': { label: 'Play a note', keys: [], show: 'Z – M, Q – P' },
  'piano.octaveDown': { label: 'Octave down', keys: [], show: '−' },
  'piano.octaveUp': { label: 'Octave up', keys: [], show: '=' },
  'piano.duplicate': { label: 'Duplicate', keys: ['Ctrl+B'], repeat: true },
  'piano.cut': { label: 'Cut', keys: ['Ctrl+X'] },
  'piano.copy': { label: 'Copy', keys: ['Ctrl+C'] },
  'piano.paste': { label: 'Paste', keys: ['Ctrl+V'], repeat: true },
  'piano.all': { label: 'Select all', keys: ['Ctrl+A'] },
  'piano.delete': { label: 'Delete', keys: ['Delete', 'Backspace'] },
  'piano.mute': { label: 'Mute notes', keys: ['Shift+M'] },
  'piano.up': { label: 'Note up', keys: ['ArrowUp'], repeat: true },
  'piano.down': { label: 'Note down', keys: ['ArrowDown'], repeat: true },
  'piano.octUp': { label: 'Note an octave up', keys: ['Shift+ArrowUp'], repeat: true },
  'piano.octDown': { label: 'Note an octave down', keys: ['Shift+ArrowDown'], repeat: true },
  'piano.left': { label: 'Move left', keys: ['ArrowLeft', 'Shift+ArrowLeft'], repeat: true },
  'piano.right': { label: 'Move right', keys: ['ArrowRight', 'Shift+ArrowRight'], repeat: true },
  'piano.deselect': { label: 'Deselect', keys: ['Escape'] },

  'take.play': { label: 'Play / stop the take', keys: ['Space'] },
  'take.duplicate': { label: 'Duplicate', keys: ['Ctrl+B'], repeat: true },
  'take.cut': { label: 'Cut', keys: ['Ctrl+X'] },
  'take.copy': { label: 'Copy', keys: ['Ctrl+C'] },
  'take.paste': { label: 'Paste', keys: ['Ctrl+V'], repeat: true },
  'take.all': { label: 'Select all', keys: ['Ctrl+A'] },
  'take.delete': { label: 'Delete', keys: ['Delete', 'Backspace'] },
  'take.up': { label: 'Lane up', keys: ['ArrowUp'], repeat: true },
  'take.down': { label: 'Lane down', keys: ['ArrowDown'], repeat: true },
  'take.left': { label: 'Move left (Alt: fine)', keys: ['ArrowLeft', 'Alt+ArrowLeft'], repeat: true },
  'take.right': { label: 'Move right (Alt: fine)', keys: ['ArrowRight', 'Alt+ArrowRight'], repeat: true },
  'take.deselect': { label: 'Deselect', keys: ['Escape'] },

  'bass.play': { label: 'Play / stop', keys: ['Space'] },
  'bass.up': { label: 'Note up (in the key)', keys: ['ArrowUp'], repeat: true },
  'bass.down': { label: 'Note down (in the key)', keys: ['ArrowDown'], repeat: true },
  'bass.octUp': { label: 'Octave up', keys: ['Shift+ArrowUp'], repeat: true },
  'bass.octDown': { label: 'Octave down', keys: ['Shift+ArrowDown'], repeat: true },
  'bass.left': { label: 'Move left', keys: ['ArrowLeft'], repeat: true },
  'bass.right': { label: 'Move right', keys: ['ArrowRight'], repeat: true },
  'bass.delete': { label: 'Delete', keys: ['Delete', 'Backspace'] },
  'bass.deselect': { label: 'Deselect', keys: ['Escape'] },

  'chop.play': { label: 'Play / stop', keys: ['Space'] },
  'chop.add': { label: 'Add the picked part', keys: ['Enter'] },
  'chop.mark': { label: 'Add a marker', keys: ['K'] },
  'chop.split': { label: 'Cut where it plays', keys: ['S'] },
  'chop.fit': { label: 'Fit all to the beat', keys: ['F'] },
  'chop.fitOne': { label: 'Fit the chosen pieces to the beat', keys: ['Shift+F'] },
  'chop.join': { label: 'Join pieces', keys: ['J'] },
  'chop.mute': { label: 'Mute', keys: ['M'] },
  'chop.reverse': { label: 'Reverse', keys: ['R'] },
  'chop.loop': { label: 'Loop', keys: ['L'] },
  'chop.duplicate': { label: 'Duplicate', keys: ['Ctrl+B'], repeat: true },
  'chop.copy': { label: 'Copy', keys: ['Ctrl+C'] },
  'chop.paste': { label: 'Paste', keys: ['Ctrl+V'], repeat: true },
  'chop.all': { label: 'Select all', keys: ['Ctrl+A'] },
  'chop.delete': { label: 'Delete', keys: ['Delete', 'Backspace'] },
  'chop.pitchUp': { label: 'Pitch up', keys: ['+', '='], repeat: true },
  'chop.pitchDown': { label: 'Pitch down', keys: ['-'], repeat: true },
  'chop.prev': { label: 'Previous piece', keys: ['ArrowLeft'], repeat: true },
  'chop.next': { label: 'Next piece', keys: ['ArrowRight'], repeat: true },
  'chop.left': { label: 'Move left', keys: ['Shift+ArrowLeft'], repeat: true },
  'chop.right': { label: 'Move right', keys: ['Shift+ArrowRight'], repeat: true },
  'chop.pick': { label: 'Pick a piece', keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], show: '1 – 9' },

  'part.play': { label: 'Listen', keys: ['Space'] },
  'part.mark': { label: 'Add a marker', keys: ['K'] },
  'part.keep': { label: 'Keep the part', keys: ['Enter'], typing: true },

  'song.tap': { label: 'Cut at the playhead (Tap)', keys: ['Space'] },
  'song.prev': { label: 'Previous cut, or move it', keys: ['ArrowLeft', 'Shift+ArrowLeft', 'Alt+ArrowLeft'], repeat: true },
  'song.next': { label: 'Next cut, or move it', keys: ['ArrowRight', 'Shift+ArrowRight', 'Alt+ArrowRight'], repeat: true },
  'song.delete': { label: 'Delete the cut', keys: ['Delete', 'Backspace'] },
  'song.loop': { label: 'Loop', keys: ['L'] },
  'song.whole': { label: 'Show the whole song', keys: ['Home'] },
  'song.section': { label: 'Zoom to the section', keys: ['End'] },
  'song.deselect': { label: 'Deselect', keys: ['Escape'] },

  'menu.up': { label: 'Up', keys: ['ArrowUp'], repeat: true },
  'menu.down': { label: 'Down', keys: ['ArrowDown'], repeat: true },
} as const satisfies Record<string, Action>

export type ActionId = keyof typeof ACTIONS

const NAMES: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Delete: 'Del', Escape: 'Esc', '-': '−' }
const pretty = (combo: string) => (combo === '+' ? '+' : combo.split('+').map((k) => NAMES[k] ?? k).join(' '))

/** The keys of an action as written in Settings. */
export function keysOf(id: ActionId): string[] {
  const a: Action = ACTIONS[id]
  if (a.show) return [a.show]
  return a.keys.filter((k) => k !== 'Backspace').map(pretty)
}
/** The first key, for menus and tooltips: "Ctrl+B". */
export const keyOf = (id: ActionId) => (keysOf(id)[0] ?? '').replace(/ (?=\S)/g, '+')
/** A tooltip with its key: "Undo (Ctrl+Z)". */
export const tip = (text: string, id: ActionId) => `${text} (${keyOf(id)})`

const of = (scope: string) => (Object.keys(ACTIONS) as ActionId[]).filter((id) => id.startsWith(`${scope}.`))
/** The groups on Settings > Shortcuts. */
export const SHORTCUT_GROUPS: { title: string; ids: ActionId[]; mouse?: [string, string][] }[] = [
  { title: 'Everywhere', ids: of('app') },
  { title: 'Pads', ids: of('pads'), mouse: [['Drag a pad', 'Put it in the playlist']] },
  {
    title: 'Playlist',
    ids: of('playlist'),
    mouse: [
      ['Double-click clip', 'Edit the clip'],
      ['Right-click clip', 'Clip menu'],
      ['Middle-click clip', 'Delete'],
      ['Alt + drag clip', 'Clip volume'],
      ['Ctrl + click', 'Add to the selection'],
    ],
  },
  { title: 'Chop', ids: of('chop') },
  { title: 'Choosing a part', ids: of('part') },
  { title: 'Song', ids: of('song') },
  { title: 'Piano', ids: of('piano') },
  { title: 'Bass', ids: of('bass'), mouse: [['Right-click note', 'Delete'], ['Alt + drag note', 'Leave the key']] },
  { title: 'Takes', ids: of('take'), mouse: [['Right-click hit', 'Delete']] },
  {
    title: 'Mouse',
    ids: [],
    mouse: [
      ['Wheel', 'Zoom, or turn a knob'],
      ['Shift + wheel', 'Scroll sideways'],
      ['Ctrl + wheel', 'Scroll up / down'],
      ['Middle-drag', 'Move around'],
      ['Double-click knob', 'Reset'],
    ],
  },
]
