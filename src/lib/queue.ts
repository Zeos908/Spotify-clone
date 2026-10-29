/** Pure queue helpers used by the player store (and unit tests). */

export type RepeatMode = 'off' | 'all' | 'one'

/** Fisher–Yates shuffle that keeps `items[keepFirst]` at the front. */
export function shuffleKeepingFirst<T>(items: T[], keepFirst: number, random: () => number = Math.random): T[] {
  const rest = items.filter((_, i) => i !== keepFirst)
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return keepFirst >= 0 && keepFirst < items.length ? [items[keepFirst], ...rest] : rest
}

/**
 * Where to go after the current track. `auto` is true when the track ended by
 * itself, which is the only time repeat-one replays it. Returns -1 to stop.
 */
export function nextIndex(index: number, length: number, repeat: RepeatMode, auto: boolean): number {
  if (length === 0) return -1
  if (auto && repeat === 'one') return index
  if (index + 1 < length) return index + 1
  return repeat === 'off' ? -1 : 0
}

/** Previous restarts the song when you're more than 3 seconds in, like Spotify. */
export function prevIndex(index: number, length: number, repeat: RepeatMode, position: number): number {
  if (length === 0) return -1
  if (position > 3) return index
  if (index > 0) return index - 1
  return repeat === 'all' ? length - 1 : index
}

export function cycleRepeat(mode: RepeatMode): RepeatMode {
  return mode === 'off' ? 'all' : mode === 'all' ? 'one' : 'off'
}
