'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { readTags, parseID3v2, guessFromFileName, decodeLegacy, id3v2Size } = require('../app/tags.js')
const fx = require('./fixtures.js')

const head = (buf) => new Uint8Array(buf.subarray(0, Math.max(10, id3v2Size(buf) || 10)))
const tail = (buf) => new Uint8Array(buf.subarray(Math.max(0, buf.length - 128)))
const read = (buf, name = 'x.mp3') => readTags(head(buf), tail(buf), name)

for (const f of fx.library()) {
  test(`demo file: ${f.name}`, () => {
    const t = read(f.bytes, f.name)
    assert.equal(t.title, f.expect.title)
    assert.equal(t.artist, f.expect.artist)
    assert.equal(t.album, f.expect.album)
    if (f.expect.track) assert.equal(t.track, f.expect.track)
    if (f.expect.year) assert.equal(t.year, f.expect.year)
    assert.equal(!!t.picture, f.expect.cover)
    if (t.picture) {
      assert.equal(t.picture.mime, 'image/png')
      assert.deepEqual([...t.picture.data.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47])
    }
  })
}

test('v2.3 whole-tag unsynchronisation', () => {
  // A cover full of 0xFF bytes forces unsync to insert 0x00s.
  const image = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 0xff)])
  const frames = [
    ['TIT2', fx.text(1, '残響散歌')],
    ['APIC', fx.apic(image, 'image/jpeg')],
  ]
  const plain = fx.id3v2(3, frames, { padding: 0 })
  const body = plain.subarray(10)
  const synced = []
  for (let i = 0; i < body.length; i++) {
    synced.push(body[i])
    if (body[i] === 0xff && (body[i + 1] === undefined || body[i + 1] >= 0xe0 || body[i + 1] === 0)) synced.push(0)
  }
  const tag = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([3, 0, 0x80]), fx.syncsafe(synced.length), Buffer.from(synced)])
  const t = parseID3v2(new Uint8Array(tag))
  assert.equal(t.title, '残響散歌')
  assert.equal(t.picture.mime, 'image/jpeg')
  assert.deepEqual(Buffer.from(t.picture.data), image)
})

test('v2.4 with plain (non-syncsafe) frame sizes', () => {
  const big = 'x'.repeat(200) // 201 bytes: differs between syncsafe and plain
  const tag = fx.id3v2(4, [['TXXX', fx.text(3, big)], ['TIT2', fx.text(3, 'ドライフラワー')]], { plainSizes: true })
  assert.equal(parseID3v2(new Uint8Array(tag)).title, 'ドライフラワー')
})

test('v2.4 per-frame unsync + data length indicator, multiple artists', () => {
  const value = fx.text(3, 'Ado\0Vaundy')
  const body = Buffer.concat([fx.syncsafe(value.length), value])
  const tag = fx.id3v2(4, [['TPE1', body, 0x03], ['TIT2', fx.text(3, '逆光')]])
  const t = parseID3v2(new Uint8Array(tag))
  assert.equal(t.artist, 'Ado, Vaundy')
  assert.equal(t.title, '逆光')
})

test('v2.3 extended header is skipped', () => {
  const value = fx.text(0, 'Gurenge')
  const frames = Buffer.concat([Buffer.from('TIT2', 'latin1'), Buffer.from([0, 0, 0, value.length, 0, 0]), value])
  const ext = Buffer.from([0, 0, 0, 6, 0, 0, 0, 0, 0, 0])
  const body = Buffer.concat([ext, frames, Buffer.alloc(16)])
  const tag = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([3, 0, 0x40]), fx.syncsafe(body.length), body])
  assert.equal(parseID3v2(new Uint8Array(tag)).title, 'Gurenge')
})

test('legacy bytes: UTF-8, Shift_JIS, Windows-1252', () => {
  assert.equal(decodeLegacy(new Uint8Array(Buffer.from('米津玄師', 'utf8'))), '米津玄師')
  assert.equal(decodeLegacy(new Uint8Array([131, 136, 131, 139, 131, 86, 131, 74])), 'ヨルシカ')
  assert.equal(decodeLegacy(new Uint8Array([66, 101, 121, 111, 110, 99, 233])), 'Beyoncé')
  assert.equal(decodeLegacy(new Uint8Array(Buffer.from('plain ascii'))), 'plain ascii')
})

test('Shift_JIS in an ID3v2 "latin1" frame', () => {
  const sjis = Buffer.from([130, 190, 130, 169, 130, 231, 150, 108, 130, 205, 137, 185, 138, 121, 130, 240, 142, 171, 130, 223, 130, 189])
  const tag = fx.id3v2(3, [['TIT2', fx.text(0, sjis)], ['TPE1', fx.text(0, Buffer.from([131, 136, 131, 139, 131, 86, 131, 74]))]])
  const t = parseID3v2(new Uint8Array(tag))
  assert.equal(t.title, 'だから僕は音楽を辞めた')
  assert.equal(t.artist, 'ヨルシカ')
})

test('file name fallback', () => {
  assert.deepEqual(guessFromFileName('Aimer - Kataomoi.mp3'), { artist: 'Aimer', title: 'Kataomoi', track: undefined })
  assert.deepEqual(guessFromFileName('03 - LiSA - Gurenge.mp3'), { artist: 'LiSA', title: 'Gurenge', track: 3 })
  assert.deepEqual(guessFromFileName('07. 夜に駆ける.mp3'), { artist: '', title: '夜に駆ける', track: 7 })
  assert.deepEqual(guessFromFileName('my_song_final.mp3'), { artist: '', title: 'my song final', track: undefined })
})

test('garbage input does not throw', () => {
  const junk = new Uint8Array(Buffer.from('ID3\x03\x00\x00\x00\x00\x10\x00TIT2\xff\xff\xff\xffabc', 'latin1'))
  const t = readTags(junk, new Uint8Array(0), 'Some Band - Some Song.mp3')
  assert.equal(t.title, 'Some Song')
  assert.equal(t.artist, 'Some Band')
})
