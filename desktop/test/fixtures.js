// Builds small, real, playable MP3 files with different kinds of tags.
// Pure JS so the tests run the same on Linux CI and Windows CI.
'use strict'
const zlib = require('node:zlib')
const fs = require('node:fs')
const path = require('node:path')

// ---------- audio: silent MPEG-1 Layer III frames, 128 kbps, 44.1 kHz, mono ----------
const FRAME_BYTES = 417 // floor(144 * 128000 / 44100)
const FRAME_SECONDS = 1152 / 44100

function silentMp3(seconds) {
  const frames = Math.ceil(seconds / FRAME_SECONDS)
  const out = Buffer.alloc(frames * FRAME_BYTES)
  for (let f = 0; f < frames; f++) {
    const o = f * FRAME_BYTES
    out[o] = 0xff
    out[o + 1] = 0xfb
    out[o + 2] = 0x90
    out[o + 3] = 0xc4
  }
  return out
}

// ---------- images: a flat-colour PNG ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function png(size, [r, g, b]) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const row = Buffer.alloc(1 + size * 3)
  for (let x = 0; x < size; x++) row.set([r, g, b], 1 + x * 3)
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------- ID3 builders ----------
const syncsafe = (n) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f])
const be32 = (n) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
const utf16 = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')])

/** Text frame body. enc: 0 latin1 (raw bytes allowed), 1 UTF-16, 3 UTF-8 */
function text(enc, value) {
  let data
  if (Buffer.isBuffer(value)) data = value
  else if (enc === 1) data = utf16(value)
  else if (enc === 3) data = Buffer.from(value, 'utf8')
  else data = Buffer.from(value, 'latin1')
  return Buffer.concat([Buffer.from([enc]), data])
}

function apic(image, mime = 'image/png', type = 3, desc = '') {
  return Buffer.concat([Buffer.from([0]), Buffer.from(mime + '\0', 'latin1'), Buffer.from([type]), Buffer.from(desc + '\0', 'latin1'), image])
}

function id3v2(version, frames, { flags = 0, padding = 64, plainSizes = false } = {}) {
  const parts = frames.map(([id, body, frameFlags = 0]) => {
    if (version === 2) {
      const size = Buffer.from([(body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff])
      return Buffer.concat([Buffer.from(id, 'latin1'), size, body])
    }
    const size = version === 4 && !plainSizes ? syncsafe(body.length) : be32(body.length)
    return Buffer.concat([Buffer.from(id, 'latin1'), size, Buffer.from([0, frameFlags]), body])
  })
  const body = Buffer.concat([...parts, Buffer.alloc(padding)])
  return Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([version, 0, flags]), syncsafe(body.length), body])
}

function id3v1({ title = [], artist = [], album = [], year = '', track = 0 }) {
  const t = Buffer.alloc(128)
  t.write('TAG', 0, 'latin1')
  Buffer.from(title).copy(t, 3)
  Buffer.from(artist).copy(t, 33)
  Buffer.from(album).copy(t, 63)
  t.write(year, 93, 'latin1')
  t[125] = 0
  t[126] = track
  return t
}

const COLORS = { red: [220, 40, 60], green: [30, 215, 96], blue: [40, 90, 220], gold: [230, 180, 40] }

/**
 * The demo library used by the UI and Electron tests.
 * `extra` adds that many seconds to every song (the phone tests need songs that
 * keep playing while they check things).
 */
function library({ extra = 0 } = {}) {
  const sjis = {
    yoruNi: [150, 233, 130, 201, 139, 236, 130, 175, 130, 233], // 夜に駆ける
  }
  return [
    {
      name: '01 アイドル.mp3',
      expect: { title: 'アイドル', artist: 'YOASOBI', album: 'アイドル', track: 1, year: 2023, cover: true },
      bytes: Buffer.concat([
        id3v2(3, [
          ['TIT2', text(1, 'アイドル')],
          ['TPE1', text(1, 'YOASOBI')],
          ['TALB', text(1, 'アイドル')],
          ['TRCK', text(0, '1/1')],
          ['TYER', text(0, '2023')],
          ['APIC', apic(png(64, COLORS.red))],
        ]),
        silentMp3(4 + extra),
      ]),
    },
    {
      name: 'kaiju.mp3',
      expect: { title: '怪獣の花唄', artist: 'Vaundy', album: 'strobo', track: 3, year: 2020, cover: true },
      bytes: Buffer.concat([
        id3v2(4, [
          ['TIT2', text(3, '怪獣の花唄')],
          ['TPE1', text(3, 'Vaundy')],
          ['TALB', text(3, 'strobo')],
          ['TRCK', text(3, '3')],
          ['TDRC', text(3, '2020-05-27')],
          ['APIC', apic(png(64, COLORS.green))],
        ]),
        silentMp3(5 + extra),
      ]),
    },
    {
      name: 'track02.mp3',
      expect: { title: '夜に駆ける', artist: 'YOASOBI', album: 'THE BOOK', track: 2, year: 2021, cover: false },
      bytes: Buffer.concat([silentMp3(3 + extra), id3v1({ title: sjis.yoruNi, artist: Buffer.from('YOASOBI'), album: Buffer.from('THE BOOK'), year: '2021', track: 2 })]),
    },
    {
      name: 'gunjo.mp3',
      expect: { title: '群青', artist: 'YOASOBI', album: 'THE BOOK', track: 3, year: 2021, cover: true },
      bytes: Buffer.concat([
        id3v2(3, [
          ['TIT2', text(1, '群青')],
          ['TPE1', text(1, 'YOASOBI')],
          ['TALB', text(1, 'THE BOOK')],
          ['TRCK', text(0, '3')],
          ['TYER', text(0, '2021')],
          ['APIC', apic(png(64, COLORS.blue))],
        ]),
        silentMp3(3 + extra),
      ]),
    },
    {
      name: 'lemon.mp3',
      expect: { title: 'Lemon', artist: 'Kenshi Yonezu', album: 'Lemon', track: 1, year: 2018, cover: true },
      bytes: Buffer.concat([
        id3v2(2, [
          ['TT2', text(0, 'Lemon')],
          ['TP1', text(0, 'Kenshi Yonezu')],
          ['TAL', text(0, 'Lemon')],
          ['TRK', text(0, '1')],
          ['TYE', text(0, '2018')],
          ['PIC', Buffer.concat([Buffer.from([0]), Buffer.from('PNG', 'latin1'), Buffer.from([3, 0]), png(64, COLORS.gold)])],
        ]),
        silentMp3(3 + extra),
      ]),
    },
    {
      name: 'Aimer - Kataomoi.mp3',
      expect: { title: 'Kataomoi', artist: 'Aimer', album: '', cover: false },
      bytes: silentMp3(3 + extra),
    },
  ]
}

function writeLibrary(dir, opts) {
  fs.mkdirSync(dir, { recursive: true })
  return library(opts).map((f) => {
    const file = path.join(dir, f.name)
    fs.writeFileSync(file, f.bytes)
    return { ...f, file }
  })
}

module.exports = { silentMp3, png, id3v2, id3v1, text, apic, utf16, syncsafe, library, writeLibrary, COLORS }
