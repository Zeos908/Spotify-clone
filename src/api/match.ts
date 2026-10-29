/**
 * Scores YouTube search results against a Deezer track so the player picks the
 * real song (official upload / auto-generated "Topic" audio) over covers,
 * live versions, karaoke and loops. Pure functions so they can be unit tested.
 */

export interface VideoInfo {
  videoId: string
  title: string
  channel: string
  /** Seconds; 0 when unknown. */
  duration: number
  thumbnail: string
}

export interface VideoCandidate extends VideoInfo {
  score: number
}

export interface TrackQuery {
  title: string
  artist: string
  duration: number
}

/** NFKC folds full-width forms (ＡＢＣ, ！) so Japanese and Latin text compare cleanly. */
export function normalize(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, ' ')
    .trim()
}

/** Drops "(feat. …)", "[Remastered]", "- From 'Anime'" and similar decorations. */
export function coreTitle(title: string): string {
  const stripped = title
    .replace(/\s*[(\[（【「『][^)\]）】」』]*[)\]）】」』]\s*/g, ' ')
    .replace(/\s+[-–—]\s+.*$/, '')
    .trim()
  return stripped || title
}

export function buildQuery(track: TrackQuery): string {
  return `${track.artist} ${coreTitle(track.title)}`
}

/** Parses ISO 8601 durations like "PT4M3S" or "PT1H2M". */
export function parseIsoDuration(iso: string): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso)
  if (!m) return 0
  const [, d, h, min, s] = m.map((x) => Number(x ?? 0))
  return d * 86400 + h * 3600 + min * 60 + s
}

/** Signals that a video is a different rendition of the song. */
const UNWANTED: Array<[RegExp, number]> = [
  [/\bcover(ed)?\b|歌ってみた|うたってみた|弾いてみた|叩いてみた|踊ってみた|カバー/, 30],
  [/karaoke|カラオケ|off ?vocal|instrumental|\binst\b|伴奏/, 30],
  [/\blive\b|ライブ|concert|コンサート|\btour\b/, 22],
  [/remix|nightcore|sped ?up|slowed|reverb|8d audio|bass ?boost/, 25],
  [/1 ?hour|1時間|耐久|loop|作業用|medley|メドレー|mashup/, 30],
  [/piano|ピアノ|guitar|ギター|drum|ドラム|violin|music box|オルゴール|acoustic/, 18],
  [/reaction|リアクション|tutorial|lesson|解説|amv|\bmad\b|fan ?made/, 30],
  [/tv ?size|tvサイズ|teaser|trailer|予告|\bshorts?\b|\bspot\b|\bcm\b/, 18],
]

const OFFICIAL = /official|公式|オフィシャル/

export function scoreCandidate(video: VideoInfo, track: TrackQuery, rank: number): number {
  const vTitle = normalize(video.title)
  const vChannel = normalize(video.channel)
  const tTitle = normalize(coreTitle(track.title))
  const tFullTitle = normalize(track.title)
  const tArtist = normalize(track.artist)

  // YouTube's own relevance ranking is a decent prior.
  let score = Math.max(0, 10 - rank * 2)

  if (tTitle && vTitle.includes(tTitle)) score += 25

  const isTopic = /\btopic$/.test(vChannel)
  const channelName = vChannel.replace(/ topic$/, '')
  const artistMatch =
    !!tArtist &&
    (vChannel.includes(tArtist) ||
      vTitle.includes(tArtist) ||
      (channelName.length >= 2 && tArtist.includes(channelName)))
  if (artistMatch) score += 20
  // Auto-generated "Artist - Topic" channels carry the exact studio audio.
  if (isTopic && artistMatch) score += 15

  if (OFFICIAL.test(vTitle) || OFFICIAL.test(vChannel)) score += 8
  if (/\bmv\b|music video|\baudio\b/.test(vTitle)) score += 3

  if (video.duration > 0 && track.duration > 0) {
    const diff = Math.abs(video.duration - track.duration)
    if (diff <= 3) score += 25
    else if (diff <= 8) score += 18
    else if (diff <= 20) score += 10
    else if (diff <= 45) score += 2
    else if (diff <= 90) score -= 10
    else score -= 30
    if (video.duration < 60 && track.duration >= 60) score -= 30
  }

  for (const [pattern, penalty] of UNWANTED) {
    // Only penalize when the original track isn't itself that version.
    if (pattern.test(vTitle) && !pattern.test(tFullTitle)) score -= penalty
  }

  return score
}

export function rankCandidates(videos: VideoInfo[], track: TrackQuery): VideoCandidate[] {
  return videos
    .map((v, i) => ({ ...v, score: scoreCandidate(v, track, i) }))
    .sort((a, b) => b.score - a.score)
}
