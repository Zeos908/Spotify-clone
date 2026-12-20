// "Even out volume": a gentle compressor that brings the quiet and loud parts
// of a song closer together without flattening them. Loud passages are turned
// down by an amount that depends on how far they go over the threshold (the
// ratio), then everything is turned up a little (the boost), so quiet parts end
// up louder than before and loud parts about where they were. The difference
// between them shrinks but doesn't disappear.
//
// It also evens out the volume between songs. Each song's overall loudness is
// measured once (integrated loudness, ITU-R BS.1770, in LUFS) and the song is
// turned up or down part of the way towards a common level before the
// compressor, so quiet songs end up closer to loud ones.
//
// One file, three uses: a <script> in the app (window.OtoLeveler), the
// AudioWorklet that does the processing ('oto-leveler'), and the Node tests
// (module.exports). The Android app has a Java copy of the same maths in
// mobile/android/app/src/main/java/com/oto/player/Leveler.java. Keep them in step.
;(function (root) {
  'use strict'

  const KNEE = 10 // dB: the curve bends gradually over this range around the threshold
  const CEILING = Math.pow(10, -1 / 20) // safety limiter: never go above −1 dBFS
  const LIMIT_RELEASE = 0.08 // s
  const BOOST_TIME = 0.05 // s: how quickly the boost follows a change
  const FADE_TIME = 0.03 // s: fade when switching on or off, so there's no click
  const STATS_TIME = 0.1 // s: smoothing for the level readings
  const SILENCE = -120 // dB
  const SONG_UP = 10 // dB: the most a quiet song is turned up
  const SONG_DOWN = 12 // dB: the most a loud song is turned down

  const STRENGTHS = {
    gentle: { label: 'Gentle', threshold: -16, ratio: 1.6, boost: 3 },
    medium: { label: 'Medium', threshold: -22, ratio: 2.2, boost: 5 },
    strong: { label: 'Strong', threshold: -28, ratio: 3.2, boost: 8 },
  }
  const RESPONSES = {
    smooth: { label: 'Smooth', attack: 40, release: 800 },
    balanced: { label: 'Balanced', attack: 15, release: 350 },
    quick: { label: 'Quick', attack: 5, release: 150 },
  }
  const BETWEEN = {
    off: { label: 'Off', match: 0 },
    closer: { label: 'Closer', match: 0.5 },
    same: { label: 'Same level', match: 1 },
  }
  const RANGES = {
    threshold: { min: -50, max: -6, step: 1 },
    ratio: { min: 1.2, max: 8, step: 0.1 },
    attack: { min: 1, max: 200, step: 1 },
    release: { min: 50, max: 2000, step: 10 },
    boost: { min: 0, max: 12, step: 0.5 },
    match: { min: 0, max: 1, step: 0.05 },
    target: { min: -20, max: -6, step: 1 },
  }
  const KEYS = Object.keys(RANGES)

  // Words for the settings screens (shared by the Windows and Android apps).
  const HINTS = {
    strength: {
      gentle: 'A light touch: loud parts come down a little and quiet parts go up a little.',
      medium: 'Quiet parts are easier to hear, and loud parts don’t jump out as much.',
      strong: 'Quiet and loud parts end up much closer together. Handy in noisy places.',
      custom: 'Using your own settings from Advanced.',
    },
    response: {
      smooth: 'Reacts slowly, so it’s the hardest to notice.',
      balanced: 'Follows the music closely without pumping.',
      quick: 'Catches sudden loud moments sooner, but you may hear it working.',
      custom: 'Using your own settings from Advanced.',
    },
    between: {
      off: 'Each song keeps its own volume.',
      closer: 'Quiet songs are turned up and loud songs down, so they end up about half as far apart.',
      same: 'Every song plays at about the same volume.',
      custom: 'Using your own setting from Advanced.',
    },
  }
  const minus = (v) => String(v).replace('-', '\u2212')
  const FIELDS = [
    { key: 'threshold', label: 'Threshold', hint: 'Parts louder than this get turned down.', fmt: (v) => `${minus(v)} dB` },
    { key: 'ratio', label: 'Ratio', hint: 'How much they’re turned down. At 2 : 1, a part 10 dB over the threshold ends up 5 dB over.', fmt: (v) => `${v.toFixed(1)} : 1` },
    { key: 'attack', label: 'Attack', hint: 'How quickly a loud moment gets turned down.', fmt: (v) => `${v} ms` },
    { key: 'release', label: 'Release', hint: 'How quickly it lets go after a loud moment.', fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v} ms`) },
    { key: 'boost', label: 'Boost', hint: 'Turns everything up afterwards, so quiet parts end up louder than before.', fmt: (v) => `+${v} dB` },
    { key: 'match', label: 'Between songs', hint: 'How far quiet and loud songs are moved towards the same level. At 0%, each song keeps its own volume.', fmt: (v) => `${Math.round(v * 100)}%` },
    { key: 'target', label: 'Song level', hint: 'The level songs are moved towards. Higher is louder.', fmt: (v) => `${minus(v)} LUFS` },
  ]
  /** A short description of what's happening right now, from the processor's readings. */
  function describe(settings, stats) {
    if (!settings.on) return { gain: 0, text: 'Off. Turn it on to hear the difference.' }
    if (!stats || stats.inLevel <= SILENCE + 1) return { gain: 0, text: 'Play a song to see it at work.' }
    const gain = settings.boost - stats.reduction
    const text = gain > 0.5 ? `Quieter part: turned up by ${gain.toFixed(1)} dB` : gain < -0.5 ? `Loud part: turned down by ${(-gain).toFixed(1)} dB` : 'About the same as before'
    return { gain, text }
  }

  /** How much a song measured at `lufs` is turned up (+) or down (−), in dB. Unmeasured songs: 0. */
  function songGain(lufs, settings) {
    if (typeof lufs !== 'number' || !Number.isFinite(lufs) || lufs < -70) return 0
    const g = (settings.target - lufs) * settings.match
    return Math.max(-SONG_DOWN, Math.min(SONG_UP, g))
  }

  /**
   * What "Between songs" is doing, in words. `song` is the playing song's measured
   * loudness (a number; null if it couldn't be measured; undefined if not yet),
   * or no `song` key when nothing is playing.
   */
  function describeSongs(settings, { measured = 0, total = 0, ...rest } = {}) {
    if (!settings.on || !(settings.match > 0)) return ''
    const parts = []
    if ('song' in rest) {
      const lufs = rest.song
      if (lufs === undefined) parts.push('This song hasn’t been measured yet, so it plays at its own volume.')
      else if (typeof lufs !== 'number' || lufs < -70) parts.push('This song couldn’t be measured, so it plays at its own volume.')
      else {
        const g = songGain(lufs, settings)
        parts.push(Math.abs(g) < 0.5 ? 'This song is already about right.' : `This song: turned ${g > 0 ? 'up' : 'down'} by ${Math.abs(g).toFixed(1)} dB.`)
      }
    }
    if (measured < total) parts.push(`Measuring your songs: ${measured} of ${total} done.`)
    else if (!('song' in rest) && total > 0) parts.push(total === 1 ? 'Your song is measured.' : `All ${total} songs are measured.`)
    return parts.join(' ')
  }
  const DEFAULTS = Object.freeze({
    on: false,
    threshold: STRENGTHS.medium.threshold,
    ratio: STRENGTHS.medium.ratio,
    boost: STRENGTHS.medium.boost,
    attack: RESPONSES.balanced.attack,
    release: RESPONSES.balanced.release,
    match: BETWEEN.closer.match,
    target: -11,
  })

  const snap = (v, { min, max, step }) => {
    const x = Math.min(max, Math.max(min, v))
    const n = Math.round((x - min) / step)
    return Math.min(max, Number((min + n * step).toFixed(4)))
  }

  /** A complete, in-range copy of `s`; anything missing or invalid takes the default. */
  function sanitize(s) {
    const out = { on: !!(s && s.on) }
    for (const k of KEYS) {
      const v = s ? Number(s[k]) : NaN
      out[k] = Number.isFinite(v) ? snap(v, RANGES[k]) : DEFAULTS[k]
    }
    return out
  }

  const same = (a, b) => Math.abs(a - b) < 1e-6
  /** Which strength preset `s` uses, or 'custom'. */
  function strengthOf(s) {
    for (const [k, p] of Object.entries(STRENGTHS)) if (same(s.threshold, p.threshold) && same(s.ratio, p.ratio) && same(s.boost, p.boost)) return k
    return 'custom'
  }
  /** Which response preset `s` uses, or 'custom'. */
  function responseOf(s) {
    for (const [k, p] of Object.entries(RESPONSES)) if (same(s.attack, p.attack) && same(s.release, p.release)) return k
    return 'custom'
  }
  /** Which "Between songs" preset `s` uses, or 'custom' (a custom song level counts too, unless it's off). */
  function betweenOf(s) {
    if (same(s.match, 0)) return 'off'
    if (!same(s.target, DEFAULTS.target)) return 'custom'
    for (const [k, p] of Object.entries(BETWEEN)) if (same(s.match, p.match)) return k
    return 'custom'
  }

  const toDb = (power) => (power > 1e-12 ? 10 * Math.log10(power) : SILENCE)

  class Leveler {
    constructor(sampleRate, settings = DEFAULTS) {
      this.sampleRate = sampleRate
      this.env = 0 // smoothed gain change from the curve, dB (≤ 0)
      this.boostDb = 0 // current boost, dB; eases towards the setting
      this.songDb = 0 // current turn up/down for the playing song, dB; eases towards songGain()
      this.song = null // the playing song's measured loudness (LUFS), or null if unknown
      this.limit = 1 // safety limiter gain
      this.mix = 0 // 0: untouched, 1: fully processed
      this.inPower = 0
      this.outPower = 0
      /** reduction: how far loud parts are being turned down right now (dB, ≥ 0).
       *  song: how far the song as a whole is turned up or down (dB).
       *  inLevel / outLevel: smoothed levels before and after (dBFS). frames: frames processed. */
      this.stats = { reduction: 0, song: 0, inLevel: SILENCE, outLevel: SILENCE, frames: 0 }
      this.set(settings)
    }

    set(settings) {
      const s = sanitize(settings)
      const coef = (seconds) => Math.exp(-1 / (seconds * this.sampleRate))
      this.settings = s
      this.aAttack = coef(s.attack / 1000)
      this.aRelease = coef(s.release / 1000)
      this.aBoost = coef(BOOST_TIME)
      this.aLimit = coef(LIMIT_RELEASE)
      this.fadeStep = 1 / (FADE_TIME * this.sampleRate)
      this.slope = 1 / s.ratio - 1
    }

    /** The loudness (LUFS) of the song that's about to play, or null if it hasn't been measured. */
    setSong(lufs) {
      this.song = typeof lufs === 'number' && Number.isFinite(lufs) ? lufs : null
    }

    /** The gain change in dB (≤ 0) the curve asks for at a level of `db` dBFS. */
    curve(db) {
      const over = db - this.settings.threshold
      if (2 * over <= -KNEE) return 0
      if (2 * over >= KNEE) return this.slope * over
      const x = over + KNEE / 2
      return (this.slope * x * x) / (2 * KNEE)
    }

    /** Processes `frames` frames of `channels` (an array of Float32Arrays, one per channel) in place. */
    process(channels, frames) {
      const s = this.settings
      const stats = this.stats
      if (!s.on && this.mix === 0) {
        // Fully off: leave the sound exactly as it is.
        this.env = 0
        this.boostDb = 0
        this.songDb = 0
        this.limit = 1
        this.inPower = this.outPower = 0
        stats.reduction = stats.song = 0
        stats.inLevel = stats.outLevel = SILENCE
        return
      }
      const n = channels.length
      const target = s.on ? 1 : 0
      const songTarget = songGain(this.song, s)
      let maxReduction = 0
      let inSum = 0
      let outSum = 0
      for (let i = 0; i < frames; i++) {
        let peak = 0
        for (let c = 0; c < n; c++) {
          const v = Math.abs(channels[c][i])
          if (v > peak) peak = v
        }
        // The song's turn up/down comes first, so the compressor hears every song at a similar level.
        this.songDb = this.aBoost * this.songDb + (1 - this.aBoost) * songTarget
        const want = this.curve(peak > 1e-6 ? 20 * Math.log10(peak) + this.songDb : SILENCE)
        const a = want < this.env ? this.aAttack : this.aRelease
        this.env = a * this.env + (1 - a) * want
        this.boostDb = this.aBoost * this.boostDb + (1 - this.aBoost) * s.boost
        const g = Math.pow(10, (this.songDb + this.env + this.boostDb) / 20)
        if (this.mix !== target) this.mix = target > this.mix ? Math.min(1, this.mix + this.fadeStep) : Math.max(0, this.mix - this.fadeStep)
        let k = 1 + (g - 1) * this.mix

        // Safety limiter, last: reacts at once to anything that would go over the ceiling.
        const lim = peak * k > CEILING ? CEILING / (peak * k) : 1
        this.limit = lim < this.limit ? lim : this.aLimit * this.limit + (1 - this.aLimit) * lim
        k *= this.limit
        for (let c = 0; c < n; c++) {
          const y = channels[c][i] * k
          channels[c][i] = y > 1 ? 1 : y < -1 ? -1 : y
        }
        if (-this.env > maxReduction) maxReduction = -this.env
        inSum += peak * peak
        outSum += peak * peak * k * k
      }
      if (frames > 0) {
        const a = Math.exp(-frames / (STATS_TIME * this.sampleRate))
        this.inPower = a * this.inPower + (1 - a) * (inSum / frames)
        this.outPower = a * this.outPower + (1 - a) * (outSum / frames)
      }
      stats.reduction = maxReduction * this.mix
      stats.song = this.songDb * this.mix
      stats.inLevel = toDb(this.inPower)
      stats.outLevel = toDb(this.outPower)
      stats.frames += frames
    }
  }

  /**
   * Integrated loudness of a whole song (ITU-R BS.1770-4 / EBU R128): K-weighting,
   * 400 ms blocks overlapping by 75%, an absolute gate at −70 LUFS and a relative
   * gate 10 LU below. Feed it the decoded sound in any number of pieces, then ask
   * for the result. Mono counts as the same sound on both speakers.
   */
  class LoudnessMeter {
    constructor(sampleRate, channels) {
      this.sampleRate = sampleRate
      this.channels = channels
      this.weight = channels === 1 ? 2 : 1
      // K-weighting = a high shelf (head effects) then a high-pass, as biquads for this sample rate.
      let K = Math.tan((Math.PI * 1681.974450955533) / sampleRate)
      let Q = 0.7071752369554196
      const Vh = Math.pow(10, 3.999843853973347 / 20)
      const Vb = Math.pow(Vh, 0.4996667741545416)
      let a0 = 1 + K / Q + K * K
      this.shelf = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]
      K = Math.tan((Math.PI * 38.13547087602444) / sampleRate)
      Q = 0.5003270373238773
      a0 = 1 + K / Q + K * K
      this.highpass = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]
      this.state = new Float64Array(channels * 8) // per channel: x1 x2 y1 y2 for each filter
      this.step = Math.round(sampleRate / 10) // 100 ms
      this.sum = 0
      this.count = 0
      this.blocks = [] // mean power of each 100 ms piece, channels summed
      this.peak = 0
      this.frames = 0
    }

    /** Adds `frames` frames from `channels` (one Float32Array per channel), starting at `offset`. */
    push(channels, frames, offset = 0) {
      for (let i = offset; i < offset + frames; i++) {
        let p = 0
        for (let c = 0; c < this.channels; c++) p += this.filter(c, channels[c][i])
        this.add(p)
      }
    }

    /** Adds `frames` frames of interleaved samples. */
    pushInterleaved(samples, frames) {
      const n = this.channels
      for (let i = 0; i < frames; i++) {
        let p = 0
        for (let c = 0; c < n; c++) p += this.filter(c, samples[i * n + c])
        this.add(p)
      }
    }

    filter(c, x) {
      const v = Math.abs(x)
      if (v > this.peak) this.peak = v
      const st = this.state
      const o = c * 8
      const f = this.shelf
      const y = f[0] * x + f[1] * st[o] + f[2] * st[o + 1] - f[3] * st[o + 2] - f[4] * st[o + 3]
      st[o + 1] = st[o]
      st[o] = x
      st[o + 3] = st[o + 2]
      st[o + 2] = y
      const h = this.highpass
      const z = h[0] * y + h[1] * st[o + 4] + h[2] * st[o + 5] - h[3] * st[o + 6] - h[4] * st[o + 7]
      st[o + 5] = st[o + 4]
      st[o + 4] = y
      st[o + 7] = st[o + 6]
      st[o + 6] = z
      return z * z
    }

    add(power) {
      this.sum += power
      this.frames++
      if (++this.count === this.step) {
        this.blocks.push((this.sum / this.step) * this.weight)
        this.sum = 0
        this.count = 0
      }
    }

    /** { lufs, peak }: lufs is null for silence or anything shorter than 400 ms. */
    result() {
      const b = this.blocks
      const z = []
      for (let i = 3; i < b.length; i++) z.push((b[i - 3] + b[i - 2] + b[i - 1] + b[i]) / 4)
      const lufsOf = (power) => -0.691 + 10 * Math.log10(power)
      const loud = z.filter((p) => p > 0 && lufsOf(p) > -70)
      let lufs = null
      if (loud.length) {
        const gate = lufsOf(loud.reduce((a, p) => a + p, 0) / loud.length) - 10
        const kept = loud.filter((p) => lufsOf(p) > gate)
        lufs = lufsOf(kept.reduce((a, p) => a + p, 0) / kept.length)
      }
      return { lufs, peak: this.peak }
    }
  }

  const api = {
    Leveler,
    LoudnessMeter,
    STRENGTHS,
    RESPONSES,
    BETWEEN,
    RANGES,
    DEFAULTS,
    HINTS,
    FIELDS,
    SONG_UP,
    SONG_DOWN,
    sanitize,
    strengthOf,
    responseOf,
    betweenOf,
    songGain,
    describe,
    describeSongs,
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  root.OtoLeveler = api

  if (typeof registerProcessor === 'function') {
    // eslint-disable-next-line no-undef
    registerProcessor('oto-leveler', class extends AudioWorkletProcessor {
      constructor() {
        super()
        // eslint-disable-next-line no-undef
        this.leveler = new Leveler(sampleRate)
        this.blocks = 0
        // Messages: { settings } and/or { song } (the next song's loudness, or null).
        this.port.onmessage = (e) => {
          const d = e.data || {}
          if (d.settings) this.leveler.set(d.settings)
          if ('song' in d) this.leveler.setSong(d.song)
          this.port.postMessage({ type: 'settings', settings: this.leveler.settings, song: this.leveler.song })
        }
      }
      process(inputs, outputs) {
        const input = inputs[0]
        const output = outputs[0]
        if (!input || !input.length || !output || !output.length) return true
        for (let c = 0; c < output.length; c++) output[c].set(input[c < input.length ? c : 0])
        this.leveler.process(output, output[0].length)
        if (++this.blocks % 16 === 0) this.port.postMessage({ type: 'stats', ...this.leveler.stats })
        return true
      }
    })
  }
})(typeof globalThis !== 'undefined' ? globalThis : this)
