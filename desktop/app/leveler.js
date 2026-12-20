// "Even out volume": a gentle compressor that brings the quiet and loud parts
// of a song closer together without flattening them. Loud passages are turned
// down by an amount that depends on how far they go over the threshold (the
// ratio), then everything is turned up a little (the boost), so quiet parts end
// up louder than before and loud parts about where they were. The difference
// between them shrinks but doesn't disappear.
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
  const RANGES = {
    threshold: { min: -50, max: -6, step: 1 },
    ratio: { min: 1.2, max: 8, step: 0.1 },
    attack: { min: 1, max: 200, step: 1 },
    release: { min: 50, max: 2000, step: 10 },
    boost: { min: 0, max: 12, step: 0.5 },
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
  }
  const FIELDS = [
    { key: 'threshold', label: 'Threshold', hint: 'Parts louder than this get turned down.', fmt: (v) => `${String(v).replace('-', '\u2212')} dB` },
    { key: 'ratio', label: 'Ratio', hint: 'How much they’re turned down. At 2 : 1, a part 10 dB over the threshold ends up 5 dB over.', fmt: (v) => `${v.toFixed(1)} : 1` },
    { key: 'attack', label: 'Attack', hint: 'How quickly a loud moment gets turned down.', fmt: (v) => `${v} ms` },
    { key: 'release', label: 'Release', hint: 'How quickly it lets go after a loud moment.', fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v} ms`) },
    { key: 'boost', label: 'Boost', hint: 'Turns everything up afterwards, so quiet parts end up louder than before.', fmt: (v) => `+${v} dB` },
  ]
  /** A short description of what's happening right now, from the processor's readings. */
  function describe(settings, stats) {
    if (!settings.on) return { gain: 0, text: 'Off. Turn it on to hear the difference.' }
    if (!stats || stats.inLevel <= SILENCE + 1) return { gain: 0, text: 'Play a song to see it at work.' }
    const gain = settings.boost - stats.reduction
    const text = gain > 0.5 ? `Quieter part: turned up by ${gain.toFixed(1)} dB` : gain < -0.5 ? `Loud part: turned down by ${(-gain).toFixed(1)} dB` : 'About the same as before'
    return { gain, text }
  }
  const DEFAULTS = Object.freeze({
    on: false,
    threshold: STRENGTHS.medium.threshold,
    ratio: STRENGTHS.medium.ratio,
    boost: STRENGTHS.medium.boost,
    attack: RESPONSES.balanced.attack,
    release: RESPONSES.balanced.release,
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

  const toDb = (power) => (power > 1e-12 ? 10 * Math.log10(power) : SILENCE)

  class Leveler {
    constructor(sampleRate, settings = DEFAULTS) {
      this.sampleRate = sampleRate
      this.env = 0 // smoothed gain change from the curve, dB (≤ 0)
      this.boostDb = 0 // current boost, dB; eases towards the setting
      this.limit = 1 // safety limiter gain
      this.mix = 0 // 0: untouched, 1: fully processed
      this.inPower = 0
      this.outPower = 0
      /** reduction: how far loud parts are being turned down right now (dB, ≥ 0).
       *  inLevel / outLevel: smoothed levels before and after (dBFS). frames: frames processed. */
      this.stats = { reduction: 0, inLevel: SILENCE, outLevel: SILENCE, frames: 0 }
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
        this.limit = 1
        this.inPower = this.outPower = 0
        stats.reduction = 0
        stats.inLevel = stats.outLevel = SILENCE
        return
      }
      const n = channels.length
      const target = s.on ? 1 : 0
      let maxReduction = 0
      let inSum = 0
      let outSum = 0
      for (let i = 0; i < frames; i++) {
        let peak = 0
        for (let c = 0; c < n; c++) {
          const v = Math.abs(channels[c][i])
          if (v > peak) peak = v
        }
        const want = this.curve(peak > 1e-6 ? 20 * Math.log10(peak) : SILENCE)
        const a = want < this.env ? this.aAttack : this.aRelease
        this.env = a * this.env + (1 - a) * want
        this.boostDb = this.aBoost * this.boostDb + (1 - this.aBoost) * s.boost
        const g = Math.pow(10, (this.env + this.boostDb) / 20)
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
      stats.inLevel = toDb(this.inPower)
      stats.outLevel = toDb(this.outPower)
      stats.frames += frames
    }
  }

  const api = { Leveler, STRENGTHS, RESPONSES, RANGES, DEFAULTS, HINTS, FIELDS, sanitize, strengthOf, responseOf, describe }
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
        this.port.onmessage = (e) => {
          this.leveler.set(e.data)
          this.port.postMessage({ type: 'settings', settings: this.leveler.settings })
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
