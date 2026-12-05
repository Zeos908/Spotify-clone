/*
 * Reads song info from audio files without any libraries.
 *
 * Supports ID3v2.2, v2.3 and v2.4 (incl. unsynchronisation, extended headers
 * and per-frame flags), ID3v1, and falls back to the file name.
 *
 * Old Japanese MP3s often store Shift_JIS text in frames marked ISO-8859-1.
 * Those bytes are decoded as UTF-8 if valid, then as Shift_JIS if that gives
 * Japanese text, and only then as Windows-1252.
 *
 * Loaded as a classic script in the app (window.OtoTags) and with require()
 * in the tests.
 */
;(function (root) {
  'use strict'

  const decoders = {}
  function decoder(label, fatal) {
    const key = label + (fatal ? '!' : '')
    if (!(key in decoders)) {
      try {
        decoders[key] = new TextDecoder(label, { fatal: !!fatal })
      } catch {
        decoders[key] = null
      }
    }
    return decoders[key]
  }

  const JAPANESE = /[぀-ヿ㐀-䶿一-鿿ｦ-ﾟ]/
  const MOJIBAKE = /[\u0080-\u009f]/

  /** Text stored as "ISO-8859-1", which in practice is often something else. */
  function decodeLegacy(bytes) {
    let ascii = true
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] >= 0x80) {
        ascii = false
        break
      }
    }
    if (ascii) return String.fromCharCode.apply(null, Array.from(bytes))

    const utf8 = decoder('utf-8', true)
    if (utf8) {
      try {
        return utf8.decode(bytes)
      } catch {}
    }
    const sjis = decoder('shift_jis', true)
    if (sjis) {
      try {
        const text = sjis.decode(bytes)
        if (JAPANESE.test(text)) return text
      } catch {}
    }
    const cp1252 = decoder('windows-1252', false)
    if (cp1252) {
      const text = cp1252.decode(bytes)
      if (!MOJIBAKE.test(text)) return text
    }
    return decoder('latin1', false).decode(bytes)
  }

  function decodeUtf16(bytes, bigEndian) {
    let start = 0
    let be = bigEndian
    if (bytes.length >= 2) {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) {
        be = false
        start = 2
      } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
        be = true
        start = 2
      }
    }
    const end = start + ((bytes.length - start) & ~1)
    return decoder(be ? 'utf-16be' : 'utf-16le', false).decode(bytes.subarray(start, end))
  }

  function decodeText(bytes, encoding) {
    switch (encoding) {
      case 1:
        return decodeUtf16(bytes, false)
      case 2:
        return decodeUtf16(bytes, true)
      case 3:
        return decoder('utf-8', false).decode(bytes)
      default:
        return decodeLegacy(bytes)
    }
  }

  /** Length of a null terminator for an ID3 text encoding. */
  const termLength = (encoding) => (encoding === 1 || encoding === 2 ? 2 : 1)

  /** Index of the terminator that ends a string starting at `from`, or -1. */
  function findTerminator(bytes, from, encoding) {
    if (termLength(encoding) === 1) {
      for (let i = from; i < bytes.length; i++) if (bytes[i] === 0) return i
      return -1
    }
    for (let i = from; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) return i
    }
    return -1
  }

  /** Text frame body → list of values (v2.4 separates values with nulls). */
  function readTextFrame(body) {
    if (body.length < 1) return []
    const encoding = body[0]
    const values = []
    let pos = 1
    while (pos < body.length) {
      let end = findTerminator(body, pos, encoding)
      if (end < 0) end = body.length
      const value = decodeText(body.subarray(pos, end), encoding).replace(/^﻿/, '').trim()
      if (value) values.push(value)
      pos = end + termLength(encoding)
    }
    return values
  }

  function readPictureFrame(body, v22) {
    if (body.length < 4) return null
    const encoding = body[0]
    let pos = 1
    let mime
    if (v22) {
      const fmt = String.fromCharCode(body[1], body[2], body[3]).toUpperCase()
      mime = fmt === 'PNG' ? 'image/png' : 'image/jpeg'
      pos = 4
    } else {
      const end = body.indexOf(0, pos)
      if (end < 0) return null
      mime = decodeLegacy(body.subarray(pos, end)).trim().toLowerCase()
      pos = end + 1
    }
    const type = body[pos]
    pos += 1
    const descEnd = findTerminator(body, pos, encoding)
    if (descEnd < 0) return null
    pos = descEnd + termLength(encoding)
    const data = body.subarray(pos)
    if (data.length < 16) return null
    // Trust the bytes over the declared type.
    if (data[0] === 0x89 && data[1] === 0x50) mime = 'image/png'
    else if (data[0] === 0xff && data[1] === 0xd8) mime = 'image/jpeg'
    else if (!mime.includes('/')) mime = 'image/' + (mime || 'jpeg').replace('jpg', 'jpeg')
    return { type, mime, data }
  }

  const syncsafe = (b, i) => ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f)
  const uint32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]

  /** Undo ID3 unsynchronisation: every 0xFF 0x00 becomes 0xFF. */
  function resync(bytes) {
    const out = new Uint8Array(bytes.length)
    let o = 0
    for (let i = 0; i < bytes.length; i++) {
      out[o++] = bytes[i]
      if (bytes[i] === 0xff && bytes[i + 1] === 0x00) i++
    }
    return out.subarray(0, o)
  }

  /** Size of the ID3v2 tag at the start of `head` (incl. header), or 0. */
  function id3v2Size(head) {
    if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0
    if (head[3] < 2 || head[3] > 4) return 0
    return 10 + syncsafe(head, 6) + (head[5] & 0x10 ? 10 : 0)
  }

  function isFrameId(bytes, pos, len) {
    if (pos + len > bytes.length) return false
    for (let i = pos; i < pos + len; i++) {
      const c = bytes[i]
      if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39))) return false
    }
    return true
  }

  const FRAMES = {
    TIT2: 'title', TT2: 'title',
    TPE1: 'artist', TP1: 'artist',
    TALB: 'album', TAL: 'album',
    TPE2: 'albumArtist', TP2: 'albumArtist',
    TRCK: 'track', TRK: 'track',
    TPOS: 'disc', TPA: 'disc',
    TYER: 'year', TYE: 'year', TDRC: 'year', TDOR: 'year', TORY: 'year',
  }

  function parseID3v2(bytes) {
    const size = id3v2Size(bytes)
    if (!size) return null
    const version = bytes[3]
    const flags = bytes[5]
    let body = bytes.subarray(10, Math.min(size, bytes.length))
    if (version < 4 && flags & 0x80) body = resync(body)

    let pos = 0
    if (flags & 0x40) {
      // Extended header.
      if (version === 3) pos = 4 + uint32(body, 0)
      else if (version === 4) pos = syncsafe(body, 0)
    }

    const v22 = version === 2
    const idLen = v22 ? 3 : 4
    const headLen = v22 ? 6 : 10
    const out = {}
    const pictures = []

    while (pos + headLen <= body.length) {
      if (!isFrameId(body, pos, idLen)) break
      const id = String.fromCharCode.apply(null, Array.from(body.subarray(pos, pos + idLen)))
      let frameSize
      let formatFlags = 0
      if (v22) {
        frameSize = (body[pos + 3] << 16) | (body[pos + 4] << 8) | body[pos + 5]
      } else if (version === 3) {
        frameSize = uint32(body, pos + 4)
        formatFlags = body[pos + 9]
      } else {
        frameSize = syncsafe(body, pos + 4)
        // Some taggers wrote plain sizes in v2.4. Use whichever lands on the next frame.
        const plain = uint32(body, pos + 4)
        if (plain !== frameSize) {
          const next = pos + headLen + frameSize
          const nextPlain = pos + headLen + plain
          const okSafe = next === body.length || body[next] === 0 || isFrameId(body, next, 4)
          const okPlain = nextPlain === body.length || body[nextPlain] === 0 || isFrameId(body, nextPlain, 4)
          if (!okSafe && okPlain) frameSize = plain
        }
        formatFlags = body[pos + 9]
      }
      const start = pos + headLen
      const end = start + frameSize
      if (frameSize <= 0 || end > body.length) break
      pos = end

      let data = body.subarray(start, end)
      if (version === 3 && formatFlags & 0xc0) continue // compressed or encrypted
      if (version === 4) {
        if (formatFlags & 0x0c) continue // compressed or encrypted
        if (formatFlags & 0x01) data = data.subarray(4) // data length indicator
        if (formatFlags & 0x02 || flags & 0x80) data = resync(data)
      }

      if (id === 'APIC' || id === 'PIC') {
        const pic = readPictureFrame(data, v22)
        if (pic) pictures.push(pic)
        continue
      }
      const field = FRAMES[id]
      if (!field || out[field]) continue
      const values = readTextFrame(data)
      if (values.length) out[field] = field === 'artist' || field === 'albumArtist' ? values.join(', ') : values[0]
    }

    const front = pictures.find((p) => p.type === 3) || pictures[0]
    if (front) out.picture = { mime: front.mime, data: front.data }
    return out
  }

  /** The last 128 bytes of a file. */
  function parseID3v1(tail) {
    if (!tail || tail.length < 128) return null
    const t = tail.subarray(tail.length - 128)
    if (t[0] !== 0x54 || t[1] !== 0x41 || t[2] !== 0x47) return null
    const field = (from, len) => {
      let end = from
      while (end < from + len && t[end] !== 0) end++
      return decodeLegacy(t.subarray(from, end)).trim()
    }
    const out = {}
    const title = field(3, 30)
    const artist = field(33, 30)
    const album = field(63, 30)
    const year = field(93, 4)
    if (title) out.title = title
    if (artist) out.artist = artist
    if (album) out.album = album
    if (/^\d{4}$/.test(year)) out.year = year
    if (t[125] === 0 && t[126] > 0) out.track = String(t[126])
    return out
  }

  /** "01 - Artist - Title.mp3" → { artist, title, track } */
  function guessFromFileName(name) {
    let base = String(name).replace(/\.[^./\\]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
    let track
    const num = /^(\d{1,3})(?:\s*[-.)]\s*|\s+)(.+)$/.exec(base)
    if (num) {
      track = Number(num[1])
      base = num[2]
    }
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(base)
    if (m) return { artist: m[1].trim(), title: m[2].trim(), track }
    return { artist: '', title: base || String(name), track }
  }

  function firstNumber(value) {
    const n = parseInt(String(value || ''), 10)
    return Number.isFinite(n) && n > 0 ? n : undefined
  }

  function firstYear(value) {
    const m = /\d{4}/.exec(String(value || ''))
    return m ? Number(m[0]) : undefined
  }

  /**
   * Combine everything into one record. `head` is the start of the file (at
   * least the whole ID3v2 tag), `tail` the last 128 bytes.
   */
  function readTags(head, tail, fileName) {
    let v2 = null
    let v1 = null
    try {
      v2 = parseID3v2(head)
    } catch {}
    try {
      v1 = parseID3v1(tail)
    } catch {}
    const guess = guessFromFileName(fileName || '')
    const pick = (key) => (v2 && v2[key]) || (v1 && v1[key]) || ''
    const tagged = !!(pick('title') || pick('artist'))
    return {
      title: pick('title') || guess.title,
      artist: pick('artist') || (tagged ? '' : guess.artist),
      album: pick('album'),
      albumArtist: (v2 && v2.albumArtist) || '',
      track: firstNumber(pick('track')) || (tagged ? undefined : guess.track),
      disc: firstNumber(v2 && v2.disc),
      year: firstYear(pick('year')),
      picture: (v2 && v2.picture) || null,
    }
  }

  const api = { readTags, parseID3v2, parseID3v1, id3v2Size, guessFromFileName, decodeLegacy }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.OtoTags = api
})(typeof self !== 'undefined' ? self : this)
