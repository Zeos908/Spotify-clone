'use strict'
// Tests for "Even out volume" (app/leveler.js).
const test = require('node:test')
const assert = require('node:assert/strict')
const { Leveler, LoudnessMeter, STRENGTHS, RESPONSES, BETWEEN, DEFAULTS, SONG_UP, SONG_DOWN, sanitize, strengthOf, responseOf, betweenOf, songGain, describeSongs } = require('../app/leveler.js')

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
function run(samples, settings, { channels = 1, onBlock, song } = {}) {
  const lev = new Leveler(SR, settings)
  if (song !== undefined) lev.setSong(song)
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
  const s = sanitize({ on: 1, threshold: -99, ratio: 2.23, attack: 'x', release: 99999, boost: 3.3, match: 0.53, target: -1 })
  assert.deepEqual(s, { on: true, threshold: -50, ratio: 2.2, attack: DEFAULTS.attack, release: 2000, boost: 3.5, match: 0.55, target: -6 })
  // Settings saved by 1.2.0 (before "Between songs") get its defaults.
  assert.deepEqual(sanitize({ on: true, threshold: -22, ratio: 2.2, attack: 15, release: 350, boost: 5 }), { ...DEFAULTS, on: true })
})

test('presets are recognised, and anything else is "custom"', () => {
  for (const k of Object.keys(STRENGTHS)) assert.equal(strengthOf({ ...DEFAULTS, ...STRENGTHS[k] }), k)
  for (const k of Object.keys(RESPONSES)) assert.equal(responseOf({ ...DEFAULTS, ...RESPONSES[k] }), k)
  assert.equal(strengthOf(DEFAULTS), 'medium')
  assert.equal(responseOf(DEFAULTS), 'balanced')
  assert.equal(strengthOf({ ...DEFAULTS, boost: 6 }), 'custom')
  assert.equal(responseOf({ ...DEFAULTS, attack: 16 }), 'custom')
  for (const k of Object.keys(BETWEEN)) assert.equal(betweenOf({ ...DEFAULTS, ...BETWEEN[k] }), k)
  assert.equal(betweenOf(DEFAULTS), 'closer')
  assert.equal(betweenOf({ ...DEFAULTS, match: 0.7 }), 'custom')
  assert.equal(betweenOf({ ...DEFAULTS, target: -14 }), 'custom', 'a different song level is your own setting')
  assert.equal(betweenOf({ ...DEFAULTS, match: 0, target: -14 }), 'off')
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

// ---------------------------------------------------------------- between songs

/** A steady 440 Hz tone at `level` dBFS RMS, `seconds` long. */
const tone = (level, seconds) => sections([level], seconds).samples
function lufsOf(samples, channels = 1, rate = SR) {
  const m = new LoudnessMeter(rate, channels)
  m.push(Array.from({ length: channels }, () => samples), samples.length)
  return m.result().lufs
}

test('loudness meter: the EBU reference tone reads −23 LUFS', () => {
  for (const rate of [48000, 44100]) {
    const n = rate * 10
    const a = Math.pow(10, -23 / 20)
    const sine = Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * 1000 * i) / rate))
    const lufs = lufsOf(sine, 2, rate)
    assert.ok(Math.abs(lufs + 23) < 0.1, `${rate} Hz: ${lufs}`)
    assert.ok(Math.abs(lufsOf(sine, 1, rate) - lufs) < 1e-9, 'mono counts as the same sound on both speakers')
  }
})

test('loudness meter: quiet stretches and silence don’t pull a song down', () => {
  const rate = 48000
  const parts = [[-36, 4], [-23, 16], [-36, 4], [-200, 3]]
  const n = parts.reduce((a, [, sec]) => a + sec * rate, 0)
  const sig = new Float32Array(n)
  let i = 0
  for (const [level, sec] of parts) {
    const a = level > -150 ? Math.pow(10, level / 20) : 0
    for (let k = 0; k < sec * rate; k++, i++) sig[i] = a * Math.sin((2 * Math.PI * 1000 * i) / rate)
  }
  const lufs = lufsOf(sig, 2, rate)
  assert.ok(Math.abs(lufs + 23) < 0.1, `got ${lufs}`)
  assert.equal(lufsOf(new Float32Array(rate * 2)), null, 'silence has no loudness')
  assert.equal(lufsOf(new Float32Array(1000).fill(0.5)), null, 'too short to measure')
})

test('loudness meter: pieces, interleaved samples and the peak', () => {
  const { samples } = sections([-6, -30, -12], 1)
  const whole = new LoudnessMeter(SR, 2)
  whole.push([samples, samples], samples.length)
  const pieces = new LoudnessMeter(SR, 2)
  for (let i = 0; i < samples.length; i += 1000) pieces.push([samples, samples], Math.min(1000, samples.length - i), i)
  const inter = new LoudnessMeter(SR, 2)
  const both = new Float32Array(samples.length * 2)
  samples.forEach((v, i) => (both[2 * i] = both[2 * i + 1] = v))
  inter.pushInterleaved(both, samples.length)
  assert.equal(pieces.result().lufs, whole.result().lufs)
  assert.equal(inter.result().lufs, whole.result().lufs)
  assert.ok(Math.abs(whole.result().peak - Math.pow(10, -6 / 20) * Math.SQRT2) < 1e-3)
})

test('song gain moves songs part of the way, within limits', () => {
  const s = { ...DEFAULTS, match: 0.5, target: -11 }
  assert.equal(songGain(-7, s), -2)
  assert.equal(songGain(-19, s), 4)
  assert.equal(songGain(-19, { ...s, match: 0 }), 0)
  assert.equal(songGain(-19, { ...s, match: 1 }), 8)
  assert.equal(songGain(-40, { ...s, match: 1 }), SONG_UP)
  assert.equal(songGain(10, { ...s, match: 1 }), -SONG_DOWN)
  for (const unknown of [undefined, null, NaN, -Infinity, -80]) assert.equal(songGain(unknown, s), 0)
})

test('quiet songs come closer to loud ones, and "Same level" brings them together', () => {
  // Two "songs": a steady loud one and a steady quiet one, 12 dB apart.
  const loud = tone(-8, 4)
  const quiet = tone(-20, 4)
  const lufs = [lufsOf(loud), lufsOf(quiet)]
  assert.ok(Math.abs(lufs[0] - lufs[1] - 12) < 0.01)
  const gap = (settings) => {
    const [a, b] = [loud, quiet].map((x, i) => run(x, settings, { song: lufs[i] }).out)
    return db(rms(a, a.length - SR, a.length)) - db(rms(b, b.length - SR, b.length))
  }
  const within = { ...DEFAULTS, on: true, ...STRENGTHS.gentle }
  const off = gap({ ...within, ...BETWEEN.off })
  const closer = gap({ ...within, ...BETWEEN.closer })
  const same = gap({ ...within, ...BETWEEN.same })
  console.log(`    songs 12 dB apart -> off: ${off.toFixed(1)}, closer: ${closer.toFixed(1)}, same level: ${same.toFixed(1)} dB apart`)
  assert.ok(off > 8, `just the within-song part leaves them ${off.toFixed(1)} dB apart`)
  assert.ok(closer < off - 3 && closer > 2, `Closer: ${closer.toFixed(1)} dB apart`)
  assert.ok(same < 1.5, `Same level: ${same.toFixed(1)} dB apart`)
  // And the reading says how much the song was moved.
  const r = run(quiet, { ...within, ...BETWEEN.closer }, { song: lufs[1] })
  assert.ok(Math.abs(r.lev.stats.song - songGain(lufs[1], r.lev.settings)) < 0.01)
})

test('an unmeasured song plays as it would without "Between songs"', () => {
  const quiet = tone(-30, 2)
  const a = run(quiet, { ...DEFAULTS, on: true }, { song: null }).out
  const b = run(quiet, { ...DEFAULTS, on: true, match: 0 }).out
  assert.deepEqual(a, b)
})

test('the words for "Between songs"', () => {
  const on = { ...DEFAULTS, on: true }
  assert.equal(describeSongs({ ...on, on: false }, { measured: 1, total: 3 }), '')
  assert.equal(describeSongs({ ...on, match: 0 }, { measured: 1, total: 3 }), '')
  assert.equal(describeSongs(on, { measured: 1, total: 3 }), 'Measuring your songs: 1 of 3 done.')
  assert.equal(describeSongs(on, { measured: 3, total: 3 }), 'All 3 songs are measured.')
  assert.equal(describeSongs(on, { measured: 3, total: 3, song: -19 }), 'This song: turned up by 4.0 dB.')
  assert.equal(describeSongs(on, { measured: 3, total: 3, song: -7 }), 'This song: turned down by 2.0 dB.')
  assert.equal(describeSongs(on, { measured: 3, total: 3, song: -11.2 }), 'This song is already about right.')
  assert.equal(describeSongs(on, { measured: 2, total: 3, song: undefined }), 'This song hasn’t been measured yet, so it plays at its own volume. Measuring your songs: 2 of 3 done.')
  assert.equal(describeSongs(on, { measured: 3, total: 3, song: null }), 'This song couldn’t be measured, so it plays at its own volume.')
})

// The Android app has a Java copy of this code. Its unit test checks these same
// numbers, so the two can't drift apart unnoticed.
test('reference values shared with the Android copy', () => {
  const { samples } = sections([-6, -30, -12], 0.5)
  const { out } = run(samples, { on: true, threshold: -24, ratio: 3, attack: 10, release: 200, boost: 5 }, { channels: 2 })
  const at = [100, 5000, 20000, 22100, 30000, 45000, 60000]
  const got = at.map((i) => Number(out[i].toFixed(5)))
  assert.deepEqual(got, REFERENCE, `got ${JSON.stringify(got)}`)
  // With a song turned up.
  const song = run(samples, { on: true, threshold: -24, ratio: 3, attack: 10, release: 200, boost: 5, match: 0.75, target: -14 }, { channels: 2, song: -20 }).out
  const gotSong = at.map((i) => Number(song[i].toFixed(5)))
  assert.deepEqual(gotSong, REFERENCE_SONG, `got ${JSON.stringify(gotSong)}`)
  // And the loudness of the same sound, in stereo.
  const m = new LoudnessMeter(SR, 2)
  m.push([samples, samples], samples.length)
  const lufs = Number(m.result().lufs.toFixed(6))
  assert.equal(lufs, REFERENCE_LUFS, `got ${lufs}`)
})
const REFERENCE = [-0.00995, -0.16974, -0.07877, 0.00012, 0.03864, -0.03669, -0.16604]
const REFERENCE_SONG = [-0.00996, -0.20426, -0.09384, 0.00015, 0.05444, -0.04616, -0.19829]
const REFERENCE_LUFS = -7.243196
