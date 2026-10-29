import { describe, expect, it } from 'vitest'
import { buildQuery, coreTitle, normalize, parseIsoDuration, rankCandidates, type VideoInfo } from './match'

const video = (title: string, channel: string, duration: number, id = title): VideoInfo => ({
  videoId: id,
  title,
  channel,
  duration,
  thumbnail: '',
})

describe('normalize', () => {
  it('folds full-width characters and punctuation', () => {
    expect(normalize('ＹＯＡＳＯＢＩ「アイドル」')).toBe('yoasobi アイドル')
    expect(normalize('Mrs. GREEN APPLE')).toBe('mrs green apple')
  })
})

describe('coreTitle', () => {
  it('strips decorations', () => {
    expect(coreTitle('Bling-Bang-Bang-Born (feat. Someone)')).toBe('Bling-Bang-Bang-Born')
    expect(coreTitle('Idol - From "Oshi no Ko"')).toBe('Idol')
    expect(coreTitle('Lemon [Remastered]')).toBe('Lemon')
  })
  it('keeps titles that are only brackets', () => {
    expect(coreTitle('(Untitled)')).toBe('(Untitled)')
  })
})

describe('parseIsoDuration', () => {
  it('parses YouTube durations', () => {
    expect(parseIsoDuration('PT4M3S')).toBe(243)
    expect(parseIsoDuration('PT1H2M')).toBe(3720)
    expect(parseIsoDuration('PT45S')).toBe(45)
    expect(parseIsoDuration('P0D')).toBe(0)
    expect(parseIsoDuration('garbage')).toBe(0)
  })
})

describe('buildQuery', () => {
  it('uses artist and core title', () => {
    expect(buildQuery({ artist: 'YOASOBI', title: 'アイドル (Idol)', duration: 213 })).toBe('YOASOBI アイドル')
  })
})

describe('rankCandidates', () => {
  const track = { title: 'アイドル', artist: 'YOASOBI', duration: 213 }

  it('prefers the official upload over covers, live and karaoke', () => {
    const ranked = rankCandidates(
      [
        video('アイドル 歌ってみた / covered by someone', 'Someone Ch.', 214, 'cover'),
        video('YOASOBI「アイドル」 LIVE at Budokan', 'YOASOBI', 260, 'live'),
        video('【カラオケ】アイドル / YOASOBI', 'Karaoke JP', 213, 'karaoke'),
        video('YOASOBI「アイドル」 Official Music Video', 'Ayase / YOASOBI', 224, 'official'),
        video('アイドル', 'YOASOBI - Topic', 213, 'topic'),
      ],
      track,
    )
    expect(['topic', 'official']).toContain(ranked[0].videoId)
    expect(ranked.slice(0, 2).map((c) => c.videoId).sort()).toEqual(['official', 'topic'])
    expect(ranked.at(-1)!.videoId).not.toBe('official')
  })

  it('penalizes loops and very different lengths', () => {
    const ranked = rankCandidates(
      [video('YOASOBI アイドル 1時間耐久', 'Loops', 3600, 'loop'), video('YOASOBI - アイドル', 'YOASOBI', 215, 'real')],
      track,
    )
    expect(ranked[0].videoId).toBe('real')
  })

  it("doesn't penalize a version the track itself is", () => {
    const live = { title: 'Lemon (Live)', artist: 'Kenshi Yonezu', duration: 280 }
    const ranked = rankCandidates(
      [video('Kenshi Yonezu - Lemon (Live)', 'Kenshi Yonezu - Topic', 281, 'live'), video('Lemon piano cover', 'Piano Guy', 280, 'cover')],
      live,
    )
    expect(ranked[0].videoId).toBe('live')
  })
})
