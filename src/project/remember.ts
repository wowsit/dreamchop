/**
 * What this browser remembers besides the project: options, window layout, zoom, folded lists, saved
 * beats. Names start with "dreamchop."; the names and formats in use never change, or people lose theirs.
 */
export function recall<T>(name: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(name) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback // no storage, or something unreadable in it
  }
}
export function remember(name: string, value: unknown) {
  try {
    localStorage.setItem(name, JSON.stringify(value))
  } catch {
    // no storage, or it is full
  }
}
