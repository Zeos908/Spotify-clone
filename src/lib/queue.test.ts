import { describe, expect, it } from 'vitest'
import { guessFromFileName } from './localFiles'
import { cycleRepeat, nextIndex, prevIndex, shuffleKeepingFirst } from './queue'
import { formatTime, formatTotal } from './format'

describe('shuffleKeepingFirst', () => {
  it('keeps the chosen item first and keeps every item', () => {
    const items = [1, 2, 3, 4, 5, 6]
    for (let i = 0; i < 20; i++) {
      const out = shuffleKeepingFirst(items, 3)
      expect(out[0]).toBe(4)
      expect([...out].sort()).toEqual(items)
    }
  })

  it('is deterministic with a fixed random source', () => {
    expect(shuffleKeepingFirst(['a', 'b', 'c', 'd'], 0, () => 0)).toEqual(['a', 'c', 'd', 'b'])
  })
})

describe('nextIndex', () => {
  it('advances, wraps on repeat-all, and stops at the end', () => {
    expect(nextIndex(0, 3, 'off', false)).toBe(1)
    expect(nextIndex(2, 3, 'off', true)).toBe(-1)
    expect(nextIndex(2, 3, 'all', true)).toBe(0)
  })
  it('only repeats one song when it ended by itself', () => {
    expect(nextIndex(1, 3, 'one', true)).toBe(1)
    expect(nextIndex(1, 3, 'one', false)).toBe(2)
  })
  it('handles an empty queue', () => {
    expect(nextIndex(-1, 0, 'all', false)).toBe(-1)
  })
})

describe('prevIndex', () => {
  it('restarts the song after 3 seconds', () => {
    expect(prevIndex(2, 3, 'off', 10)).toBe(2)
    expect(prevIndex(2, 3, 'off', 1)).toBe(1)
  })
  it('wraps to the end only on repeat-all', () => {
    expect(prevIndex(0, 3, 'all', 0)).toBe(2)
    expect(prevIndex(0, 3, 'off', 0)).toBe(0)
  })
})

describe('cycleRepeat', () => {
  it('goes off → all → one → off', () => {
    expect(cycleRepeat('off')).toBe('all')
    expect(cycleRepeat('all')).toBe('one')
    expect(cycleRepeat('one')).toBe('off')
  })
})

describe('guessFromFileName', () => {
  it('splits "Artist - Title" names', () => {
    expect(guessFromFileName('01 - Ado - うっせぇわ.mp3')).toEqual({ artist: 'Ado', title: 'うっせぇわ' })
    expect(guessFromFileName('YOASOBI - Yoru ni Kakeru.flac')).toEqual({ artist: 'YOASOBI', title: 'Yoru ni Kakeru' })
  })
  it('falls back to the bare name', () => {
    expect(guessFromFileName('03 track_name.m4a')).toEqual({ artist: 'Unknown artist', title: 'track name' })
  })
})

describe('format', () => {
  it('formats times', () => {
    expect(formatTime(185)).toBe('3:05')
    expect(formatTime(3725)).toBe('1:02:05')
    expect(formatTime(NaN)).toBe('0:00')
    expect(formatTotal(4320)).toBe('1 hr 12 min')
    expect(formatTotal(1385)).toBe('23 min 5 sec')
  })
})
