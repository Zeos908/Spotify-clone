'use strict'
// Tests for "Even out volume" (app/leveler.js).
const test = require('node:test')
const assert = require('node:assert/strict')
const { Leveler, STRENGTHS, RESPONSES, DEFAULTS, sanitize, strengthOf, responseOf } = require('../app/leveler.js')

const SR = 44100
const db = (x) => 20 * Math.log10(x)
const rms = (a, from, to) => {
  let s = 0
  for (let i = from; i < to; i++) s += a[i] * a[i]
  return Math.sqrt(s / (to - from))
}

/** A 440 Hz tone that alternates between loud and quiet sections. */
function sections(levels, seconds = 3) {
  const per = seconds * SR
  const out = new Float32Array(per * levels.length)
  levels.forEach((level, j) => {
    const amp = Math.pow(10, level / 20) * Math.SQRT2 // RMS of the tone = level dBFS
    for (let i = 0; i < per; i++) out[j * per + i] = amp * Math.sin((2 * Math.PI * 440 * i) / SR)
  })
  return { samples: out, per }
}

/** Runs `samples` through a leveler in 128-frame blocks, like the audio thread does. */
function run(samples, settings, { channels = 1, onBlock } = {}) {
  const lev = new Leveler(SR, settings)
  const outs = Array.from({ length: channels }, () => Float32Array.from(samples))
  for (let i = 0; i < samples.length; i += 128) {
    const n = Math.min(128, samples.length - i)
    lev.process(outs.map((o) => o.subarray(i, i + n)), n)
    if (onBlock) onBlock(lev, i + n)
  }
  return { lev, out: outs[0], outs }
}

/** Steady-state level of each section (its last second), in dB. */
const levelsOf = (a, per, count) => Array.from({ length: count }, (_, j) => db(rms(a, j * per + per - SR, (j + 1) * per)))

test('settings are completed, clamped and snapped to their steps', () => {
  assert.deepEqual(sanitize(undefined), DEFAULTS)
  assert.deepEqual(sanitize({}), DEFAULTS)
  const s = sanitize({ on: 1, threshold: -99, ratio: 2.23, attack: 'x', release: 99999, boost: 3.3 })
  assert.deepEqual(s, { on: true, threshold: -50, ratio: 2.2, attack: DEFAULTS.attack, release: 2000, boost: 3.5 })
})

test('presets are recognised, and anything else is "custom"', () => {
  for (const k of Object.keys(STRENGTHS)) assert.equal(strengthOf({ ...DEFAULTS, ...STRENGTHS[k] }), k)
  for (const k of Object.keys(RESPONSES)) assert.equal(responseOf({ ...DEFAULTS, ...RESPONSES[k] }), k)
  assert.equal(strengthOf(DEFAULTS), 'medium')
  assert.equal(responseOf(DEFAULTS), 'balanced')
  assert.equal(strengthOf({ ...DEFAULTS, boost: 6 }), 'custom')
  assert.equal(responseOf({ ...DEFAULTS, attack: 16 }), 'custom')
})

test('when off, the sound is left exactly as it is', () => {
  const { samples } = sections([-6, -30], 1)
  const { out, lev } = run(samples, { ...DEFAULTS, on: false }, { channels: 2 })
  assert.deepEqual(out, samples)
  assert.equal(lev.stats.frames, 0)
})

for (const [name, preset] of Object.entries(STRENGTHS)) {
  test(`${name}: quiet and loud parts get closer, but loud stays louder`, () => {
    const levels = [-8, -40, -14, -26]
    const { samples, per } = sections(levels)
    const { out } = run(samples, { ...DEFAULTS, ...preset, on: true }, { channels: 2 })
    const got = levelsOf(out, per, levels.length)
    const range = (l) => Math.max(...l) - Math.min(...l)
    // Closer together...
    assert.ok(range(got) < range(levels) - 3, `${name}: range ${range(levels).toFixed(1)} → ${range(got).toFixed(1)} dB`)
    // ...but still in the same order, and never squeezed more than the ratio allows:
    // two loud parts 6 dB apart stay at least 6 / ratio dB apart.
    for (let a = 0; a < levels.length; a++)
      for (let b = 0; b < levels.length; b++)
        if (levels[a] > levels[b]) {
          const min = Math.max(1, (levels[a] - levels[b]) / preset.ratio - 0.3)
          assert.ok(got[a] - got[b] > min, `${name}: ${levels[a]} dB still louder than ${levels[b]} dB (${got[a].toFixed(1)} vs ${got[b].toFixed(1)})`)
        }
    // Quiet parts (well below the threshold) are only boosted.
    assert.ok(Math.abs(got[1] - (levels[1] + preset.boost)) < 0.3, `${name}: quiet part ${got[1].toFixed(2)} dB`)
    // Loud parts are turned down relative to the boost.
    assert.ok(got[0] < levels[0] + preset.boost - 2, `${name}: loud part ${got[0].toFixed(2)} dB`)
  })
}

test('a stronger setting evens things out more', () => {
  const levels = [-6, -30]
  const { samples, per } = sections(levels)
  const ranges = ['gentle', 'medium', 'strong'].map((k) => {
    const got = levelsOf(run(samples, { ...DEFAULTS, ...STRENGTHS[k], on: true }).out, per, 2)
    return got[0] - got[1]
  })
  assert.ok(ranges[0] > ranges[1] && ranges[1] > ranges[2], `ranges ${ranges.map((r) => r.toFixed(1)).join(' > ')}`)
})

test('it never goes above −1 dBFS, even with the biggest boost', () => {
  const { samples } = sections([0, -3], 1)
  for (let i = 0; i < samples.length; i += 1000) samples[i] = i % 2000 ? 1 : -1 // add sharp full-scale spikes
  const { out } = run(samples, { ...DEFAULTS, threshold: -6, ratio: 1.2, boost: 12, attack: 200, on: true })
  const peak = out.reduce((m, x) => Math.max(m, Math.abs(x)), 0)
  assert.ok(peak <= Math.pow(10, -1 / 20) + 1e-6, `peak ${db(peak).toFixed(2)} dBFS`)
})

test('switching on and off fades instead of jumping', () => {
  const samples = new Float32Array(SR).fill(0.5) // a steady level makes the gain easy to read
  const lev = new Leveler(SR, { ...DEFAULTS, ...STRENGTHS.strong, on: false })
  const gains = []
  for (let i = 0; i < samples.length; i += 128) {
    if (i === 128 * 40) lev.set({ ...lev.settings, on: true })
    if (i === 128 * 250) lev.set({ ...lev.settings, on: false })
    const block = samples.slice(i, i + 128)
    lev.process([block], block.length)
    for (const y of block) gains.push(y / 0.5)
  }
  let maxStep = 0
  for (let i = 1; i < gains.length; i++) maxStep = Math.max(maxStep, Math.abs(gains[i] - gains[i - 1]))
  assert.ok(maxStep < 0.002, `largest gain step per sample ${maxStep}`)
  assert.ok(Math.min(...gains.slice(128 * 100, 128 * 250)) < 0.7, 'the loud steady level was turned down while on')
  // Off again: back to exactly untouched once the fade is done.
  assert.ok(gains.slice(128 * 270).every((g) => g === 1))
})

test('it reports how much it turns down and the levels before and after', () => {
  const { samples, per } = sections([-6, -40], 2)
  const seen = []
  const ends = [per, 2 * per] // the stats at the last block of each section
  run(samples, { ...DEFAULTS, on: true }, { onBlock: (lev, at) => ends.some((e) => at <= e && at + 128 > e) && seen.push({ ...lev.stats }) })
  const [loud, quiet] = seen
  assert.ok(loud.reduction > 4, `loud reduction ${loud.reduction}`)
  assert.ok(loud.outLevel < loud.inLevel + DEFAULTS.boost - 2)
  assert.ok(quiet.reduction < 0.1, `quiet reduction ${quiet.reduction}`)
  assert.ok(Math.abs(quiet.outLevel - quiet.inLevel - DEFAULTS.boost) < 0.5)
  assert.ok(quiet.frames > 0)
})

// The Android app has a Java copy of this code. Its unit test checks these same
// numbers, so the two can't drift apart unnoticed.
test('reference values shared with the Android copy', () => {
  const { samples } = sections([-6, -30, -12], 0.5)
  const { out } = run(samples, { on: true, threshold: -24, ratio: 3, attack: 10, release: 200, boost: 5 }, { channels: 2 })
  const at = [100, 5000, 20000, 22100, 30000, 45000, 60000]
  const got = at.map((i) => Number(out[i].toFixed(5)))
  assert.deepEqual(got, REFERENCE, `got ${JSON.stringify(got)}`)
})
const REFERENCE = [-0.00995, -0.16974, -0.07877, 0.00012, 0.03864, -0.03669, -0.16604]
