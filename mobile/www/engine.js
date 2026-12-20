/*
 * Playback and file access for Oto on phones.
 *
 * On Android the songs are files in the app's storage and play in a native
 * service (so music keeps going with the screen off). In a normal browser
 * (used for development and the automated UI tests) songs live in IndexedDB
 * and play through an <audio> element. Both engines have the same interface:
 *
 *   on(event, fn)            'state' | 'timeline' | 'error'
 *   getQueue()               { keys, index, key, playing, position, duration, repeat, count }
 *   setQueue(items, index, position, play)
 *   insert(items, at) / remove(from, to) / move(from, to, newIndex)
 *   rebuild(currentKey, before, after)   replace everything around the current song
 *   play() / pause() / seek(sec) / skipTo(index, play) / next(play) / previous()
 *   setRepeat('off' | 'all' | 'one') / updateInfo(items)
 *   pick({ folder })         -> picked files
 *   importOne(file, id)      -> { key, size, duration, head, tail, name, type, path?, audio? }
 *   discard(result) / deleteFiles(paths) / saveCover(id, blob) / minimize()
 *   setLeveler(settings) / getLeveler() -> { settings, stats: { reduction, song, inLevel, outLevel, frames, age } }
 *                            "Even out volume" (see leveler.js); age is ms since the last
 *                            stats update, or -1 when nothing has been processed yet
 *   measureLoudness({ path }) -> { lufs }   a song's overall loudness for "Between songs"
 *                            (null if silent); the engine also remembers it for that file
 *
 * Queue items are { key, path, title, artist, album, art, lufs }. `key` is unique per
 * queue entry; `path` is a file path (Android) or the track id (browser).
 */
'use strict'
;(() => {
  const MIME_BY_EXT = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' }
  const extOf = (name) => ((/\.([a-z0-9]+)$/i.exec(name || '') || [])[1] || '').toLowerCase()
  const typeOf = (name, type) => type || MIME_BY_EXT[extOf(name)] || 'audio/mpeg'
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')

  function fromBase64(s) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s)
    const bin = atob(s)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result).split(',')[1] || '')
      r.onerror = () => reject(r.error)
      r.readAsDataURL(blob)
    })
  }

  function emitter() {
    const handlers = {}
    return {
      on(event, fn) {
        ;(handlers[event] ||= []).push(fn)
      },
      emit(event, data) {
        for (const fn of handlers[event] || []) {
          try {
            fn(data)
          } catch (err) {
            console.error(err)
          }
        }
      },
    }
  }

  // ------------------------------------------------------------------ Android
  function nativeEngine(Oto) {
    const ev = emitter()
    Oto.addListener('state', (s) => ev.emit('state', s))
    Oto.addListener('timeline', (t) => ev.emit('timeline', t))
    Oto.addListener('error', (e) => ev.emit('error', e))
    window.addEventListener('otoback', () => ev.emit('back'))

    return {
      native: true,
      on: ev.on,
      getQueue: () => Oto.getQueue(),
      setQueue: (items, index, position, play) => Oto.setQueue({ items, index, position, play }),
      insert: (items, at) => Oto.insert({ items, at }),
      remove: (from, to) => Oto.remove({ from, to }),
      move: (from, to, newIndex) => Oto.move({ from, to, newIndex }),
      rebuild: (current, before, after) => Oto.rebuild({ current, before, after }),
      play: () => Oto.play(),
      pause: () => Oto.pause(),
      seek: (position) => Oto.seek({ position }),
      skipTo: (index, play = true) => Oto.skipTo({ index, play }),
      next: (play = false) => Oto.next({ play }),
      previous: () => Oto.previous(),
      setRepeat: (mode) => Oto.setRepeat({ mode }),
      updateInfo: (items) => Oto.updateInfo({ items }),

      async pick({ folder = false } = {}) {
        const { files } = await Oto.pickFiles({ folder })
        return files || []
      },
      async importOne(file, id) {
        let r
        try {
          r = await Oto.importFile({ uri: file.uri, id, name: file.name })
        } catch (err) {
          const e = new Error(err && err.message)
          if (/DISK_FULL/.test(e.message)) e.name = 'QuotaExceededError'
          throw e
        }
        return {
          key: r.key,
          size: r.size,
          duration: r.duration,
          head: fromBase64(r.head),
          tail: fromBase64(r.tail),
          name: file.name,
          type: typeOf(file.name),
          path: r.path,
        }
      },
      discard: (result) => (result && result.path ? Oto.deleteFiles({ paths: [result.path] }).catch(() => {}) : Promise.resolve()),
      deleteFiles: (paths) => (paths.length ? Oto.deleteFiles({ paths }).catch(() => {}) : Promise.resolve()),
      async saveCover(id, blob) {
        try {
          const { path } = await Oto.saveCover({ id, data: await blobToBase64(blob) })
          return path
        } catch {
          return null
        }
      },
      listFiles: () => Oto.listFiles(),
      minimize: () => Oto.minimize(),
      setLeveler: (settings) => Oto.setLeveler(settings),
      getLeveler: () => Oto.getLeveler(),
      measureLoudness: ({ path }) => Oto.measureLoudness({ path }),
    }
  }

  // ------------------------------------------------------------------ browser
  function webEngine() {
    const ev = emitter()
    const audio = new Audio()
    audio.preload = 'auto'
    let items = []
    let index = -1
    let repeat = 'off'
    let playWhenReady = false
    let url = null
    let token = 0
    let pendingSeek = 0
    let failed = false

    const current = () => items[index] || null
    const state = () => ({
      ready: true,
      count: items.length,
      index: items.length ? index : -1,
      key: current() ? current().key : null,
      playing: !!current() && !audio.paused && !failed,
      playWhenReady,
      buffering: false,
      position: pendingSeek || audio.currentTime || 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      repeat,
    })
    const emitState = () => ev.emit('state', state())
    const emitTimeline = () => ev.emit('timeline', { keys: items.map((i) => i.key) })

    async function load(at = 0) {
      const t = ++token
      failed = false
      pendingSeek = at
      const item = current()
      if (url) URL.revokeObjectURL(url)
      url = null
      if (!item) {
        audio.removeAttribute('src')
        audio.load()
        emitState()
        return
      }
      emitState()
      const blob = await DB.audio(item.path).catch(() => null)
      if (t !== token) return
      if (!blob) {
        failed = true
        playWhenReady = false
        emitState()
        ev.emit('error', { key: item.key, message: 'MISSING' })
        return
      }
      url = URL.createObjectURL(blob)
      levSong()
      audio.src = url
      if (playWhenReady) audio.play().catch(() => {})
      emitState()
    }

    function go(i, play) {
      index = i
      playWhenReady = play
      load(0)
    }

    audio.addEventListener('loadedmetadata', () => {
      if (pendingSeek) audio.currentTime = Math.min(pendingSeek, Math.max(0, audio.duration - 0.5))
      pendingSeek = 0
      emitState()
    })
    for (const e of ['play', 'pause', 'seeked', 'playing']) audio.addEventListener(e, emitState)
    audio.addEventListener('ended', () => {
      if (repeat === 'one') {
        audio.currentTime = 0
        audio.play().catch(() => {})
      } else if (index < items.length - 1) go(index + 1, true)
      else if (repeat === 'all') go(0, true)
      else go(0, false)
    })
    audio.addEventListener('error', () => {
      if (!audio.getAttribute('src')) return
      failed = true
      playWhenReady = false
      emitState()
      ev.emit('error', { key: current() && current().key, message: 'DECODE' })
    })

    const ok = () => Promise.resolve(state())
    const clampIndex = (i) => Math.max(0, Math.min(i, items.length - 1))

    // Media keys and the OS media controls, when the browser has them.
    const ms = navigator.mediaSession
    if (ms) {
      const set = (a, fn) => {
        try {
          ms.setActionHandler(a, fn)
        } catch {}
      }
      set('play', () => api.play())
      set('pause', () => api.pause())
      set('nexttrack', () => api.next(true))
      set('previoustrack', () => api.previous())
      ev.on('state', () => {
        const c = current()
        ms.metadata = c ? new MediaMetadata({ title: c.title, artist: c.artist, album: c.album }) : null
        ms.playbackState = c ? (audio.paused ? 'paused' : 'playing') : 'none'
      })
    }

    let picker = null
    for (const id of ['file-input', 'folder-input']) {
      const input = document.getElementById(id)
      if (!input) continue
      input.addEventListener('change', () => {
        const files = [...input.files]
        input.value = ''
        if (picker) picker(files)
        picker = null
      })
      input.addEventListener('cancel', () => {
        if (picker) picker([])
        picker = null
      })
    }

    function probeDuration(blob) {
      return new Promise((resolve) => {
        const a = document.createElement('audio')
        const u = URL.createObjectURL(blob)
        let settled = false
        const finish = (d) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          a.removeAttribute('src')
          a.load()
          URL.revokeObjectURL(u)
          resolve(d)
        }
        const timer = setTimeout(() => finish(NaN), 20000)
        a.preload = 'metadata'
        a.muted = true
        a.onloadedmetadata = () => finish(Number.isFinite(a.duration) ? a.duration : 0)
        a.onerror = () => finish(NaN)
        a.src = u
      })
    }

    const api = {
      native: false,
      on: ev.on,
      getQueue: () => Promise.resolve({ ...state(), keys: items.map((i) => i.key) }),
      setQueue(list, i, position = 0, play = true) {
        items = list.slice()
        index = items.length ? clampIndex(i) : -1
        playWhenReady = play && items.length > 0
        emitTimeline()
        load(position)
        return ok()
      },
      insert(list, at) {
        at = Math.max(0, Math.min(at, items.length))
        items.splice(at, 0, ...list)
        if (index < 0 && items.length) {
          index = 0
          load(0)
        } else if (at <= index) index += list.length
        emitTimeline()
        emitState()
        return ok()
      },
      remove(from, to) {
        to = Math.min(to, items.length)
        if (from >= to) return ok()
        const removesCurrent = index >= from && index < to
        items.splice(from, to - from)
        emitTimeline()
        if (removesCurrent) {
          if (!items.length) {
            index = -1
            playWhenReady = false
            audio.pause()
            load(0)
          } else {
            const wasPlaying = playWhenReady
            index = Math.min(from, items.length - 1)
            go(index, wasPlaying && from < items.length)
          }
        } else {
          if (index >= to) index -= to - from
          emitState()
        }
        return ok()
      },
      move(from, to, newIndex) {
        const cur = current()
        const moved = items.splice(from, to - from)
        items.splice(newIndex, 0, ...moved)
        index = cur ? items.indexOf(cur) : -1
        emitTimeline()
        emitState()
        return ok()
      },
      rebuild(key, before, after) {
        const cur = current()
        if (!cur) return ok()
        if (key && cur.key !== key) return Promise.reject(new Error('STALE'))
        items = [...before, cur, ...after]
        index = before.length
        emitTimeline()
        emitState()
        return ok()
      },
      play() {
        if (!current()) return ok()
        playWhenReady = true
        if (failed || !audio.getAttribute('src')) load(audio.currentTime || 0)
        else audio.play().catch(() => {})
        return ok()
      },
      pause() {
        playWhenReady = false
        audio.pause()
        return ok()
      },
      seek(sec) {
        if (pendingSeek || !Number.isFinite(audio.duration)) pendingSeek = sec
        else audio.currentTime = Math.max(0, Math.min(sec, audio.duration - 0.25))
        emitState()
        return ok()
      },
      skipTo(i, play = true) {
        if (i >= 0 && i < items.length) go(i, play)
        return ok()
      },
      next(play = false) {
        if (!items.length) return ok()
        if (index < items.length - 1) go(index + 1, play || playWhenReady)
        else if (repeat === 'all') go(0, play || playWhenReady)
        else go(0, false)
        return ok()
      },
      previous() {
        if (!items.length) return ok()
        if (audio.currentTime > 3) audio.currentTime = 0
        else if (index > 0) go(index - 1, playWhenReady)
        else if (repeat === 'all') go(items.length - 1, playWhenReady)
        else audio.currentTime = 0
        emitState()
        return ok()
      },
      setRepeat(mode) {
        repeat = mode
        emitState()
        return ok()
      },
      updateInfo(list) {
        const byKey = new Map(list.map((i) => [i.key, i]))
        items = items.map((i) => byKey.get(i.key) || i)
        emitState()
        return ok()
      },

      pick({ folder = false } = {}) {
        if (picker) picker([])
        return new Promise((resolve) => {
          picker = resolve
          document.getElementById(folder ? 'folder-input' : 'file-input').click()
        })
      },
      async importOne(file) {
        const size = file.size
        if (!size) throw new Error('Empty file')
        let head = new Uint8Array(await file.slice(0, Math.min(size, 262144)).arrayBuffer())
        const tagSize = OtoTags.id3v2Size(head)
        if (tagSize > head.length && tagSize <= size) head = new Uint8Array(await file.slice(0, tagSize).arrayBuffer())
        // Same key as the desktop app and the Android side: SHA-1 of the first and last 64 KB plus the size.
        const first = head.subarray(0, 65536)
        const last = new Uint8Array(await file.slice(Math.max(0, size - 65536)).arrayBuffer())
        const buf = new Uint8Array(first.length + last.length + 8)
        buf.set(first, 0)
        buf.set(last, first.length)
        new DataView(buf.buffer).setFloat64(first.length + last.length, size)
        const key = hex(await crypto.subtle.digest('SHA-1', buf))
        const duration = await probeDuration(file)
        if (Number.isNaN(duration)) throw new Error('Not playable')
        const type = typeOf(file.name, file.type)
        return {
          key,
          size,
          duration,
          head,
          tail: last.subarray(Math.max(0, last.length - 128)),
          name: file.name,
          type,
          audio: file.type ? file : new Blob([file], { type }),
        }
      },
      discard: () => Promise.resolve(),
      deleteFiles: () => Promise.resolve(),
      saveCover: () => Promise.resolve(null),
      listFiles: () => Promise.resolve({ paths: [], free: 0 }),
      minimize: () => Promise.resolve(),
      setLeveler(settings) {
        lev.settings = OtoLeveler.sanitize(settings)
        if (lev.graph) lev.graph.node.port.postMessage({ settings: lev.settings })
        else if (lev.settings.on) startLeveler()
        return api.getLeveler()
      },
      async measureLoudness({ path }) {
        const blob = await DB.audio(path)
        if (!blob) throw new Error('MISSING')
        lev.decoder ||= new OfflineAudioContext(1, 1, 44100)
        const buf = await lev.decoder.decodeAudioData(await blob.arrayBuffer())
        const meter = new OtoLeveler.LoudnessMeter(buf.sampleRate, buf.numberOfChannels)
        const channels = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c))
        const piece = buf.sampleRate * 5
        for (let i = 0; i < buf.length; i += piece) {
          meter.push(channels, Math.min(piece, buf.length - i), i)
          await new Promise((r) => setTimeout(r, 0))
        }
        const { lufs } = meter.result()
        const rounded = typeof lufs === 'number' ? Math.round(lufs * 100) / 100 : null
        lev.loudness.set(path, rounded)
        if (current() && current().path === path) levSong()
        return { lufs: rounded }
      },
      getLeveler: () =>
        Promise.resolve({
          settings: { ...lev.settings },
          stats: lev.stats ? { ...lev.stats, age: Math.round(performance.now() - lev.at) } : { reduction: 0, song: 0, inLevel: -100, outLevel: -100, frames: 0, age: -1 },
        }),
    }

    // Even out volume: the element plays through an AudioWorklet running leveler.js
    // (the same code as the desktop app). Built the first time it's turned on.
    const lev = { settings: OtoLeveler.sanitize(OtoLeveler.DEFAULTS), graph: null, starting: null, stats: null, at: 0, loudness: new Map(), decoder: null }
    /** The loudness of the song about to play, for "Between songs". */
    const songLufs = () => {
      const item = current()
      if (!item) return null
      const v = lev.loudness.has(item.path) ? lev.loudness.get(item.path) : item.lufs
      return typeof v === 'number' ? v : null
    }
    const levSong = () => lev.graph && lev.graph.node.port.postMessage({ song: songLufs() })
    function startLeveler() {
      if (!lev.starting)
        lev.starting = (async () => {
          const ctx = new AudioContext()
          await ctx.audioWorklet.addModule('leveler.js')
          const node = new AudioWorkletNode(ctx, 'oto-leveler')
          node.port.onmessage = (e) => {
            if (e.data.type !== 'stats') return
            const { type, ...stats } = e.data
            lev.stats = stats
            lev.at = performance.now()
          }
          node.port.postMessage({ settings: lev.settings, song: songLufs() })
          ctx.createMediaElementSource(audio).connect(node).connect(ctx.destination)
          lev.graph = { ctx, node }
          if (audio.paused) ctx.suspend()
        })().catch((err) => {
          console.error(err)
          lev.starting = null
        })
      return lev.starting
    }
    let levSleep = 0
    audio.addEventListener('play', () => {
      clearTimeout(levSleep)
      if (lev.graph && lev.graph.ctx.state !== 'running') lev.graph.ctx.resume()
    })
    audio.addEventListener('pause', () => {
      clearTimeout(levSleep)
      levSleep = setTimeout(() => {
        if (audio.paused && lev.graph) lev.graph.ctx.suspend()
      }, 3000)
    })
    return api
  }

  const cap = window.Capacitor
  const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform())
  window.OtoEngine = native ? nativeEngine(cap.registerPlugin('Oto')) : webEngine()
})()
