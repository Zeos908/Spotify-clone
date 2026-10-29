import type { VideoCandidate } from '../api/match'
import { findVideos, forgetVideo, preferVideo, YouTubeError } from '../api/youtube'
import { getRecord } from '../lib/localFiles'
import { effectiveYoutubeKey, fullSongsEnabled } from '../store/settings'
import type { Track } from '../types'
import { loadYouTubeApi } from './youtubeApi'

/**
 * Plays one track at a time from whichever source suits it:
 *   local file   → <audio> with a blob URL from IndexedDB
 *   Deezer track → full song via the YouTube IFrame player, falling back to
 *                  Deezer's 30 s preview in <audio> when there's no API key,
 *                  no match, or the video refuses to play.
 * The player store owns the queue; the engine only reports what happens.
 */

export type PlaybackMode = 'youtube' | 'preview' | 'local'
export type EngineStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error'

export interface SourceInfo {
  mode: PlaybackMode | null
  video: VideoCandidate | null
  candidates: VideoCandidate[]
  /** Why we fell back to a preview, if we did. */
  notice: string | null
}

export interface EngineListener {
  status(status: EngineStatus): void
  time(position: number, duration: number): void
  ended(): void
  source(info: SourceInfo): void
  /** The track can't be played at all. */
  error(message: string): void
  /** Something the user should fix (bad key, quota). Playback continues. */
  warn(message: string): void
}

/** Video removed, private, or embedding disabled by the owner. */
const YT_UNPLAYABLE = new Set([100, 101, 150])
/** Mirrors YT.PlayerState, usable before the YouTube script has loaded. */
const YTS = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const
const YT_READY_TIMEOUT_MS = 15000
const YT_START_TIMEOUT_MS = 6000
/** A video still buffering after this long is treated as broken. */
const YT_STALL_LIMIT_MS = 15000

/** Waits for a render; the timeout covers background tabs, where rAF doesn't run. */
const nextFrame = () =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 100)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer)
        resolve()
      }),
    )
  })

class Engine {
  private audio = new Audio()
  private yt: YT.Player | null = null
  private ytPromise: Promise<YT.Player> | null = null
  private host: HTMLElement | null = null
  private hostWaiters: Array<(el: HTMLElement) => void> = []
  private listener: EngineListener | null = null

  /** Bumped on every load so late async results for an old track are ignored. */
  private token = 0
  private track: Track | null = null
  private mode: PlaybackMode | null = null
  private candidates: VideoCandidate[] = []
  private videoIndex = 0
  private notice: string | null = null
  private autoplay = true
  private objectUrl: string | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private startTimer: ReturnType<typeof setTimeout> | null = null
  private volume = 0.8
  private muted = false

  constructor() {
    const a = this.audio
    a.preload = 'auto'
    const active = () => this.mode === 'preview' || this.mode === 'local'
    a.addEventListener('playing', () => active() && this.listener?.status('playing'))
    a.addEventListener('pause', () => active() && !a.ended && this.listener?.status('paused'))
    a.addEventListener('waiting', () => active() && this.listener?.status('loading'))
    const time = () => active() && this.listener?.time(a.currentTime, a.duration || this.track?.duration || 0)
    a.addEventListener('timeupdate', time)
    a.addEventListener('durationchange', time)
    a.addEventListener('ended', () => active() && this.listener?.ended())
    a.addEventListener('error', () => {
      if (!active()) return
      this.fail(this.mode === 'local' ? "This file can't be played (unsupported format?)" : "The preview couldn't be loaded")
    })
  }

  setListener(listener: EngineListener) {
    this.listener = listener
  }

  get loadedTrackId(): string | null {
    return this.track?.id ?? null
  }

  get currentMode(): PlaybackMode | null {
    return this.mode
  }

  /** The Now Playing panel hands over the element the YouTube iframe lives in. */
  attachVideoHost(el: HTMLElement) {
    this.host = el
    this.hostWaiters.splice(0).forEach((resolve) => resolve(el))
  }

  async load(track: Track, autoplay = true) {
    const token = ++this.token
    this.halt()
    this.track = track
    this.autoplay = autoplay
    this.candidates = []
    this.videoIndex = 0
    this.notice = null
    this.emitSource()
    this.listener?.status('loading')
    this.listener?.time(0, track.duration)

    if (track.source === 'local') {
      const record = await getRecord(track.id).catch(() => undefined)
      if (token !== this.token) return
      if (!record) return this.fail('This file is no longer in your library')
      this.objectUrl = URL.createObjectURL(record.audio)
      this.playAudio('local', this.objectUrl)
      return
    }

    if (fullSongsEnabled()) {
      try {
        this.candidates = await findVideos(track, effectiveYoutubeKey())
        if (!this.candidates.length) this.notice = 'No YouTube video found for this song'
      } catch (err) {
        this.notice = err instanceof YouTubeError ? err.message : 'YouTube search failed'
        if (err instanceof YouTubeError && err.reason !== 'network') this.listener?.warn(`${err.message}. Playing previews.`)
      }
      if (token !== this.token) return
      if (this.candidates.length) return this.playVideo(token, 0)
    }
    this.playPreview()
  }

  play() {
    if (this.mode === 'youtube') this.yt?.playVideo()
    else if (this.mode) this.audio.play().catch((e) => this.onPlayRejected(e))
  }

  pause() {
    if (this.mode === 'youtube') this.yt?.pauseVideo()
    else this.audio.pause()
  }

  seek(seconds: number) {
    if (this.mode === 'youtube' && this.yt) {
      this.yt.seekTo(seconds, true)
      this.listener?.time(seconds, this.yt.getDuration() || this.track?.duration || 0)
    } else if (this.mode) {
      this.audio.currentTime = seconds
    }
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = volume
    this.muted = muted
    this.applyVolume()
  }

  /** Plays a different YouTube match for the current track and remembers the choice. */
  selectVideo(videoId: string) {
    if (!this.track) return
    const index = this.candidates.findIndex((c) => c.videoId === videoId)
    if (index < 0) return
    preferVideo(this.track.id, videoId)
    this.notice = null
    this.autoplay = true
    if (this.mode !== 'youtube') this.halt()
    void this.playVideo(this.token, index)
  }

  stop() {
    this.token++
    this.halt()
    this.track = null
    this.candidates = []
    this.notice = null
    this.emitSource()
    this.listener?.status('idle')
  }

  /* ---------- internals ---------- */

  private emitSource() {
    this.listener?.source({
      mode: this.mode,
      video: this.mode === 'youtube' ? (this.candidates[this.videoIndex] ?? null) : null,
      candidates: this.candidates,
      notice: this.notice,
    })
  }

  private applyVolume() {
    this.audio.volume = this.volume
    this.audio.muted = this.muted
    if (this.yt) {
      try {
        this.yt.setVolume(Math.round(this.volume * 100))
        if (this.muted) this.yt.mute()
        else this.yt.unMute()
      } catch {
        // Player not ready yet; volume is applied again on ready.
      }
    }
  }

  private halt() {
    this.mode = null
    this.clearTimers()
    if (this.audio.getAttribute('src')) {
      this.audio.pause()
      this.audio.removeAttribute('src')
      this.audio.load()
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl)
      this.objectUrl = null
    }
    try {
      this.yt?.pauseVideo()
    } catch {
      // ignore
    }
  }

  private clearTimers() {
    if (this.pollTimer) clearInterval(this.pollTimer)
    if (this.startTimer) clearTimeout(this.startTimer)
    this.pollTimer = this.startTimer = null
  }

  private fail(message: string) {
    this.mode = null
    this.clearTimers()
    this.emitSource()
    this.listener?.status('error')
    this.listener?.error(message)
  }

  private onPlayRejected(err: unknown) {
    // AbortError means a newer load replaced this one; NotAllowedError means the
    // browser wants a click first.
    if (err instanceof DOMException && err.name === 'AbortError') return
    this.listener?.status('paused')
  }

  private playPreview() {
    const url = this.track?.previewUrl
    if (!url) return this.fail("This song isn't available to play")
    this.playAudio('preview', url)
  }

  private playAudio(mode: PlaybackMode, url: string) {
    this.mode = mode
    this.audio.src = url
    this.applyVolume()
    this.emitSource()
    if (this.autoplay) this.audio.play().catch((e) => this.onPlayRejected(e))
    else this.listener?.status('paused')
  }

  private async playVideo(token: number, index: number) {
    this.videoIndex = index
    const video = this.candidates[index]
    let player: YT.Player
    try {
      player = await this.ensureYouTube()
    } catch {
      if (token !== this.token) return
      this.notice = "The YouTube player couldn't load"
      return this.playPreview()
    }
    if (token !== this.token) return

    this.clearTimers()
    this.mode = 'youtube'
    this.emitSource()
    this.applyVolume()
    // Let the panel render the video box at full size before loading into it.
    await nextFrame()
    if (token !== this.token || this.mode !== 'youtube') return
    if (this.autoplay) player.loadVideoById(video.videoId)
    else player.cueVideoById(video.videoId)

    this.pollTimer = setInterval(() => {
      if (this.mode !== 'youtube' || !this.yt) return
      this.listener?.time(this.yt.getCurrentTime() || 0, this.yt.getDuration() || this.track?.duration || 0)
    }, 250)
    this.startTimer = setTimeout(() => this.checkStarted(token, YT_START_TIMEOUT_MS), YT_START_TIMEOUT_MS)
  }

  /** Watchdog for videos that never start playing after a load. */
  private checkStarted(token: number, waited: number) {
    if (token !== this.token || this.mode !== 'youtube' || !this.yt) return
    const state = this.yt.getPlayerState()
    if (state === YTS.PLAYING || state === YTS.PAUSED || state === YTS.ENDED) return
    if (state === YTS.BUFFERING) {
      if (waited < YT_STALL_LIMIT_MS) {
        this.startTimer = setTimeout(() => this.checkStarted(token, waited + YT_START_TIMEOUT_MS), YT_START_TIMEOUT_MS)
      } else {
        this.onYouTubeError(-1) // stalled: try the next match
      }
      return
    }
    // Unstarted or cued: the browser blocked autoplay, so show a play button.
    this.listener?.status('paused')
  }

  private onYouTubeState(state: number) {
    if (this.mode !== 'youtube') return
    switch (state) {
      case YTS.PLAYING:
        if (this.startTimer) clearTimeout(this.startTimer)
        this.startTimer = null
        this.listener?.status('playing')
        break
      case YTS.PAUSED:
      case YTS.CUED:
        this.listener?.status('paused')
        break
      case YTS.BUFFERING:
        this.listener?.status('loading')
        break
      case YTS.ENDED:
        this.listener?.ended()
        break
    }
  }

  private onYouTubeError(code: number) {
    if (this.mode !== 'youtube' || !this.track) return
    const failed = this.candidates[this.videoIndex]
    if (failed && YT_UNPLAYABLE.has(code)) forgetVideo(this.track.id, failed.videoId)
    if (this.videoIndex + 1 < this.candidates.length) {
      void this.playVideo(this.token, this.videoIndex + 1)
      return
    }
    this.notice = 'None of the YouTube matches would play'
    this.halt()
    this.playPreview()
  }

  private waitForHost(): Promise<HTMLElement> {
    if (this.host) return Promise.resolve(this.host)
    return new Promise((resolve) => this.hostWaiters.push(resolve))
  }

  private ensureYouTube(): Promise<YT.Player> {
    if (this.ytPromise) return this.ytPromise
    const promise = (async () => {
      const api = await loadYouTubeApi()
      const host = await this.waitForHost()
      const mount = document.createElement('div')
      host.appendChild(mount)
      return new Promise<YT.Player>((resolve, reject) => {
        const timeout = setTimeout(() => {
          mount.remove()
          reject(new Error('YouTube player timed out'))
        }, YT_READY_TIMEOUT_MS)
        const origin = location.origin.startsWith('http') ? location.origin : undefined
        const player = new api.Player(mount, {
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            playsinline: 1,
            rel: 0,
            ...(origin ? { origin } : {}),
          },
          events: {
            onReady: () => {
              clearTimeout(timeout)
              this.yt = player
              this.applyVolume()
              resolve(player)
            },
            onStateChange: (e) => this.onYouTubeState(e.data),
            onError: (e) => this.onYouTubeError(e.data),
          },
        })
      })
    })()
    this.ytPromise = promise
    promise.catch(() => {
      if (this.ytPromise === promise) this.ytPromise = null
    })
    return promise
  }
}

export const engine = new Engine()
