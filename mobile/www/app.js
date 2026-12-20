/* Oto for phones: a music player for your own files. Plain JS, no build step. */
'use strict'
;(() => {
  const engine = window.OtoEngine

  // ---------------------------------------------------------------- helpers
  const $ = (sel, root = document) => root.querySelector(sel)
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c])
  /** Song text. Japanese gets lang="ja" so Android picks Japanese glyph shapes over Chinese ones. */
  const JA = /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/
  const txt = (s) => (JA.test(s || '') ? `<span lang="ja">${esc(s)}</span>` : esc(s))
  const icon = (name, cls = '') =>
    `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`
  const setIcon = (el, name) => {
    if (el.dataset.shown === name) return
    el.innerHTML = icon(name)
    el.dataset.shown = name
  }
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
  const uid = () => crypto.randomUUID()
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
  const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const r = String(s % 60).padStart(2, '0')
    return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
  }
  function fmtLong(sec) {
    const s = Math.round(sec || 0)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    if (h) return `${h} hr ${m} min`
    if (m >= 10 || s % 60 === 0) return `${m} min`
    return m ? `${m} min ${s % 60} sec` : `${s} sec`
  }
  function fmtBytes(n) {
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
    if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
    return `${(n / 1024 ** 3).toFixed(2)} GB`
  }
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')

  /** Lowercase, width-normalised, hiragana folded to katakana: "あいどる" finds "アイドル". */
  function fold(s) {
    return String(s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
  }

  const ARTIST_SPLIT = /\s*(?:,|;|、|×|\s+feat\.?\s+|\s+ft\.\s+|\s+featuring\s+)\s*/i
  const splitArtists = (s) => {
    const names = String(s || '').split(ARTIST_SPLIT).map((x) => x.trim()).filter(Boolean)
    return names.length ? names : ['Unknown artist']
  }
  const artistKey = (name) => fold(name).trim()
  const albumArtistOf = (t) => t.albumArtist || splitArtists(t.artist)[0]
  const albumKey = (t) => `${artistKey(albumArtistOf(t))}␟${fold(t.album).trim()}`

  function shuffled(ids, first) {
    const a = ids.slice()
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    if (first != null) {
      const k = a.indexOf(first)
      if (k > 0) [a[0], a[k]] = [a[k], a[0]]
    }
    return a
  }

  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {}
  }
  function load(key, fallback) {
    try {
      const v = localStorage.getItem(key)
      return v == null ? fallback : JSON.parse(v)
    } catch {
      return fallback
    }
  }

  function htmlToNode(html) {
    const t = document.createElement('template')
    t.innerHTML = html.trim()
    return t.content.firstElementChild
  }

  const vibrate = () => {
    try {
      navigator.vibrate?.(12)
    } catch {}
  }

  // ---------------------------------------------------------------- library state
  const lib = {
    tracks: new Map(), // id -> track
    liked: new Map(), // id -> time liked
    playlists: [], // { id, name, trackIds, createdAt }
    coverIds: new Set(),
    ready: false,
  }
  let libVersion = 0
  let derivedCache = null

  function derived() {
    if (derivedCache && derivedCache.v === libVersion) return derivedCache
    const albums = new Map()
    const artists = new Map()
    for (const t of lib.tracks.values()) {
      if (t.album) {
        const key = albumKey(t)
        let a = albums.get(key)
        if (!a) albums.set(key, (a = { key, title: t.album, artist: albumArtistOf(t), year: 0, coverId: null, tracks: [], addedAt: 0 }))
        a.tracks.push(t)
        if (!a.coverId && t.coverId) a.coverId = t.coverId
        if (!a.year && t.year) a.year = t.year
        if (t.addedAt > a.addedAt) a.addedAt = t.addedAt
      }
      for (const name of splitArtists(t.artist)) {
        const key = artistKey(name)
        let ar = artists.get(key)
        if (!ar) artists.set(key, (ar = { key, name, coverId: null, tracks: [], addedAt: 0 }))
        ar.tracks.push(t)
        if (!ar.coverId && t.coverId) ar.coverId = t.coverId
        if (t.addedAt > ar.addedAt) ar.addedAt = t.addedAt
      }
    }
    for (const a of albums.values()) a.tracks.sort(byDiscTrack)
    for (const ar of artists.values()) ar.tracks.sort((a, b) => collator.compare(a.album || '', b.album || '') || byDiscTrack(a, b))
    derivedCache = { v: libVersion, albums, artists }
    return derivedCache
  }
  const byDiscTrack = (a, b) => (a.disc || 1) - (b.disc || 1) || (a.track || 999) - (b.track || 999) || collator.compare(a.title, b.title)

  const changed = () => libVersion++
  const saveLiked = () => DB.set('liked', [...lib.liked]).catch(storageError)
  const savePlaylists = () => DB.set('playlists', lib.playlists).catch(storageError)
  function storageError(err) {
    console.error(err)
    toast(err && err.name === 'QuotaExceededError' ? 'Your phone is out of space, so Oto couldn’t save that.' : 'Couldn’t save your library. Try again.')
  }
  const tracksOf = (ids) => ids.map((id) => lib.tracks.get(id)).filter(Boolean)
  const allSongsByAdded = () => [...lib.tracks.values()].sort((a, b) => b.addedAt - a.addedAt)
  const likedTracks = () => [...lib.liked].sort((a, b) => b[1] - a[1]).map(([id]) => lib.tracks.get(id)).filter(Boolean)
  const totalDuration = (tracks) => tracks.reduce((s, t) => s + (t.duration || 0), 0)

  // What was played recently (for Home and the Library's "Recents" order).
  let recents = load('oto:recents', {})
  function touchRecent(ctx) {
    if (!ctx || !ctx.kind || ctx.kind === 'search' || ctx.kind === 'queue') return
    recents[`${ctx.kind}:${ctx.id || ''}`] = Date.now()
    const entries = Object.entries(recents).sort((a, b) => b[1] - a[1]).slice(0, 60)
    recents = Object.fromEntries(entries)
    store('oto:recents', recents)
  }

  // ---------------------------------------------------------------- covers
  const coverCache = new Map() // coverId -> Promise<{thumb, full, thumbBlob} | null>
  function loadCover(id) {
    if (!id) return Promise.resolve(null)
    if (!coverCache.has(id)) {
      coverCache.set(
        id,
        DB.cover(id)
          .then((c) => (c && (c.full || c.thumb) ? { thumb: URL.createObjectURL(c.thumb || c.full), full: URL.createObjectURL(c.full || c.thumb), thumbBlob: c.thumb || c.full } : null))
          .catch(() => null),
      )
    }
    return coverCache.get(id)
  }
  const coverObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        coverObserver.unobserve(e.target)
        fillCover(e.target)
      }
    },
    { rootMargin: '600px' },
  )
  async function fillCover(img) {
    const c = await loadCover(img.dataset.cover)
    if (!img.isConnected) return
    if (c) img.src = img.dataset.size === 'full' ? c.full : c.thumb
    else img.replaceWith(htmlToNode(placeholder(img.className)))
  }
  function hydrate(root) {
    for (const img of root.querySelectorAll('img[data-cover]:not([src])')) coverObserver.observe(img)
    for (const el of root.querySelectorAll('[data-tint]')) tint(el, el.dataset.tint)
  }
  const placeholder = (cls) => `<div class="${esc(cls)} cover-ph">${icon('music')}</div>`
  const coverHtml = (coverId, cls, size = 'thumb') =>
    coverId ? `<img class="${cls}" data-cover="${esc(coverId)}" data-size="${size}" alt="" draggable="false">` : placeholder(cls)

  const colorCache = new Map()
  /** A dark colour taken from a cover, for backgrounds. */
  function coverColor(coverId) {
    if (!coverId) return Promise.resolve(null)
    if (!colorCache.has(coverId)) {
      colorCache.set(
        coverId,
        loadCover(coverId).then(async (c) => {
          if (!c) return null
          try {
            const bmp = await createImageBitmap(c.thumbBlob, { resizeWidth: 12, resizeHeight: 12 })
            const cv = new OffscreenCanvas(12, 12)
            const cx = cv.getContext('2d')
            cx.drawImage(bmp, 0, 0)
            bmp.close()
            const d = cx.getImageData(0, 0, 12, 12).data
            let r = 0, g = 0, b = 0, w = 0
            for (let i = 0; i < d.length; i += 4) {
              const max = Math.max(d[i], d[i + 1], d[i + 2])
              const min = Math.min(d[i], d[i + 1], d[i + 2])
              const weight = 1 + (max - min) / 32 // favour colourful pixels
              r += d[i] * weight
              g += d[i + 1] * weight
              b += d[i + 2] * weight
              w += weight
            }
            const k = 0.62
            return `rgb(${Math.round((r / w) * k)}, ${Math.round((g / w) * k)}, ${Math.round((b / w) * k)})`
          } catch {
            return null
          }
        }),
      )
    }
    return colorCache.get(coverId)
  }
  async function tint(el, coverId) {
    const color = await coverColor(coverId)
    if (el.isConnected) {
      if (color) el.style.setProperty('--tint', color)
      else el.style.removeProperty('--tint')
    }
  }

  /** Cover art from a tag: a small copy for lists, and (on Android) a file for the lock screen. */
  async function makeCover(blob) {
    let bmp
    try {
      bmp = await createImageBitmap(blob)
    } catch {
      return null
    }
    const id = 'c' + hex(await crypto.subtle.digest('SHA-1', await blob.arrayBuffer()))
    if (lib.coverIds.has(id)) {
      bmp.close()
      return { id, value: null, art: null }
    }
    const scaled = async (max, quality) => {
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
      const w = Math.max(1, Math.round(bmp.width * scale))
      const h = Math.max(1, Math.round(bmp.height * scale))
      const cv = new OffscreenCanvas(w, h)
      const cx = cv.getContext('2d')
      cx.imageSmoothingQuality = 'high'
      cx.drawImage(bmp, 0, 0, w, h)
      return cv.convertToBlob({ type: 'image/jpeg', quality })
    }
    const big = Math.max(bmp.width, bmp.height)
    const thumb = big > 320 || blob.size > 120000 ? await scaled(320, 0.86) : null
    const art = engine.native ? await scaled(720, 0.9) : null
    bmp.close()
    return { id, value: { full: blob, thumb }, art }
  }

  /** Remove covers no song uses any more (and their lock-screen files). */
  async function collectCovers(removedTracks = []) {
    const used = new Set([...lib.tracks.values()].map((t) => t.coverId).filter(Boolean))
    const unused = [...lib.coverIds].filter((id) => !used.has(id))
    const arts = [...new Set(removedTracks.filter((t) => t.art && !used.has(t.coverId)).map((t) => t.art))]
    engine.deleteFiles(arts)
    if (!unused.length) return
    await DB.deleteCovers(unused).catch(() => {})
    for (const id of unused) {
      lib.coverIds.delete(id)
      const p = coverCache.get(id)
      coverCache.delete(id)
      colorCache.delete(id)
      p?.then((c) => {
        if (c) {
          URL.revokeObjectURL(c.thumb)
          URL.revokeObjectURL(c.full)
        }
      })
    }
  }

  // ---------------------------------------------------------------- toasts
  function toast(message, { action, onAction, ms = 3500 } = {}) {
    const box = $('#toasts')
    for (const t of box.children) if (t.dataset.msg === message) return
    const el = htmlToNode(`<div class="toast" data-msg="${esc(message)}"><span>${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}</div>`)
    if (action)
      el.querySelector('button').onclick = () => {
        el.remove()
        onAction()
      }
    box.append(el)
    while (box.children.length > 2) box.firstElementChild.remove()
    setTimeout(() => {
      el.classList.add('out')
      setTimeout(() => el.remove(), 250)
    }, ms)
  }

  // ---------------------------------------------------------------- importing
  const AUDIO_EXT = /\.(mp3|m4a|mp4|aac|flac|ogg|oga|opus|wav)$/i
  const imp = { queue: [], total: 0, done: 0, added: 0, dupes: 0, failed: 0, running: false, keys: new Set(), seq: 0 }

  async function addMusic(folder = false) {
    let files
    try {
      files = await engine.pick({ folder })
    } catch (err) {
      console.error(err)
      toast('Couldn’t open your files.')
      return
    }
    addFiles(files)
  }

  function addFiles(list) {
    if (!list || !list.length) return
    const files = list.filter((f) => AUDIO_EXT.test(f.name || '') || (f.type || '').startsWith('audio/') || f.uri)
    if (!files.length) {
      toast('Those aren’t audio files Oto can play.')
      return
    }
    const rel = (f) => f.rel || f.webkitRelativePath || f.name || ''
    files.sort((a, b) => collator.compare(rel(a), rel(b)))
    imp.queue.push(...files)
    imp.total += files.length
    renderImport()
    if (!imp.running) runImport()
  }

  async function runImport() {
    imp.running = true
    navigator.storage?.persist?.().catch(() => {})
    let stop = null
    const worker = async () => {
      while (imp.queue.length && !stop) {
        const file = imp.queue.shift()
        try {
          imp[await importOne(file)]++
        } catch (err) {
          console.error('Import failed', file.name, err)
          if (err && err.name === 'QuotaExceededError') stop = err
          imp.failed++
        }
        imp.done++
        renderImport()
        scheduleRender()
      }
    }
    await Promise.all([worker(), worker()])
    const { added, dupes, failed } = imp
    const extra = imp.queue.length
    Object.assign(imp, { queue: [], total: 0, done: 0, added: 0, dupes: 0, failed: 0, running: false })
    renderImport()
    renderMain(true)
    measureSongs()
    if (stop) {
      toast(`Your phone is out of space. Added ${plural(added, 'song')}; ${plural(extra + failed, 'file')} weren’t added.`, { ms: 8000 })
      return
    }
    const parts = [added ? `Added ${plural(added, 'song')}` : 'No new songs added']
    if (dupes) parts.push(`${dupes} already in your library`)
    if (failed) parts.push(`${failed} couldn’t be read`)
    toast(parts.join(' · '), { ms: 5000 })
  }

  function artFor(coverId) {
    for (const t of lib.tracks.values()) if (t.coverId === coverId && t.art) return t.art
    return null
  }

  async function importOne(file) {
    const id = uid()
    const r = await engine.importOne(file, id)
    if (imp.keys.has(r.key)) {
      await engine.discard(r)
      return 'dupes'
    }
    imp.keys.add(r.key)
    try {
      const tags = OtoTags.readTags(r.head, r.tail, r.name)
      const cover = tags.picture ? await makeCover(new Blob([tags.picture.data], { type: tags.picture.mime })) : null
      let art = null
      if (cover && engine.native) art = cover.art ? await engine.saveCover(cover.id, cover.art) : artFor(cover.id)
      const track = {
        id,
        key: r.key,
        title: tags.title,
        artist: tags.artist,
        album: tags.album,
        albumArtist: tags.albumArtist,
        track: tags.track || 0,
        disc: tags.disc || 0,
        year: tags.year || 0,
        duration: r.duration,
        coverId: cover ? cover.id : null,
        art,
        path: r.path || null,
        fileName: r.name,
        size: r.size,
        type: r.type,
        addedAt: Date.now() + imp.seq++ / 1000,
      }
      await DB.addSong(track, r.audio || null, cover && cover.value ? cover : null)
      if (cover) lib.coverIds.add(cover.id)
      lib.tracks.set(track.id, track)
      changed()
      return 'added'
    } catch (err) {
      imp.keys.delete(r.key)
      await engine.discard(r)
      throw err
    }
  }

  function renderImport() {
    const el = $('#import-status')
    if (!imp.running && !imp.queue.length) {
      el.hidden = true
      return
    }
    el.hidden = false
    const pct = imp.total ? (imp.done / imp.total) * 100 : 0
    el.innerHTML = `<div class="import-text"><span>Adding songs…</span><span>${imp.done.toLocaleString()} of ${imp.total.toLocaleString()}</span></div><div class="import-bar"><div style="width:${pct.toFixed(1)}%"></div></div>`
    layoutDock()
  }

  /** Files left behind by an import that was interrupted (the app closed mid-way). */
  async function cleanStrays() {
    if (!engine.native || imp.running) return
    try {
      const { paths } = await engine.listFiles()
      const keep = new Set()
      for (const t of lib.tracks.values()) {
        if (t.path) keep.add(t.path)
        if (t.art) keep.add(t.art)
      }
      const strays = paths.filter((p) => !keep.has(p))
      if (strays.length && !imp.running) await engine.deleteFiles(strays)
    } catch {}
  }

  // ---------------------------------------------------------------- library edits
  async function deleteSongs(ids) {
    ids = ids.filter((id) => lib.tracks.has(id))
    if (!ids.length) return
    await DB.deleteSongs(ids)
    const gone = new Set(ids)
    const removed = ids.map((id) => lib.tracks.get(id))
    for (const t of removed) {
      imp.keys.delete(t.key)
      lib.tracks.delete(t.id)
      lib.liked.delete(t.id)
    }
    engine.deleteFiles(removed.map((t) => t.path).filter(Boolean))
    let playlistsChanged = false
    for (const p of lib.playlists) {
      const before = p.trackIds.length
      p.trackIds = p.trackIds.filter((id) => !gone.has(id))
      if (p.trackIds.length !== before) playlistsChanged = true
    }
    changed()
    saveLiked()
    if (playlistsChanged) savePlaylists()
    forget(gone)
    collectCovers(removed)
    renderMain(true)
    toast(`Deleted ${plural(ids.length, 'song')} from Oto`)
  }

  function toggleLike(ids, force) {
    const like = force ?? !ids.every((id) => lib.liked.has(id))
    const now = Date.now()
    ids.forEach((id, i) => (like ? lib.liked.has(id) || lib.liked.set(id, now + i / 1000) : lib.liked.delete(id)))
    saveLiked()
    changed()
    if (like) vibrate()
    if (route.name === 'liked' || route.name === 'home' || route.name === 'library') renderMain(true)
    else updateLikeMarks()
    updatePlayer()
    toast(like ? (ids.length === 1 ? 'Added to Liked Songs' : `Added ${plural(ids.length, 'song')} to Liked Songs`) : 'Removed from Liked Songs')
  }

  function updateLikeMarks() {
    for (const row of $$('#main .row[data-id]')) {
      const sub = row.querySelector('.row-sub')
      const mark = sub && sub.querySelector('.liked-mark')
      const on = lib.liked.has(row.dataset.id)
      if (on && !mark) sub.insertAdjacentHTML('afterbegin', icon('heart', 'liked-mark'))
      if (!on && mark) mark.remove()
    }
  }

  function createPlaylist(name, trackIds = []) {
    const p = { id: uid(), name: name.trim() || `My playlist #${lib.playlists.length + 1}`, trackIds: [...new Set(trackIds)], createdAt: Date.now() }
    lib.playlists.unshift(p)
    savePlaylists()
    return p
  }

  function addToPlaylist(p, ids, { quiet = false } = {}) {
    const have = new Set(p.trackIds)
    const fresh = ids.filter((id) => !have.has(id))
    if (!fresh.length) {
      if (!quiet) toast(ids.length === 1 ? `Already in ${p.name}` : `Those songs are already in ${p.name}`)
      return 0
    }
    p.trackIds.push(...fresh)
    p.updatedAt = Date.now()
    savePlaylists()
    if (!quiet) toast(`Added ${fresh.length === 1 ? 'to' : `${plural(fresh.length, 'song')} to`} ${p.name}`)
    return fresh.length
  }

  function removeFromPlaylist(p, ids) {
    const gone = new Set(ids)
    p.trackIds = p.trackIds.filter((id) => !gone.has(id))
    savePlaylists()
    if (route.name === 'playlist' && route.id === p.id) renderMain(true)
    toast(`Removed from ${p.name}`)
  }

  // ---------------------------------------------------------------- player
  // The playing list lives in the playback engine (on Android, a native service, so it
  // keeps going in the background). `entries` mirrors it. Each entry's key says which
  // song it is and whether it was queued by hand: "q|<trackId>|<rand>" or "c|<trackId>|<rand>".
  const savedPrefs = load('oto:player', {})
  const player = {
    entries: [], // [{ key, id, q }]
    index: -1,
    ctx: null, // { kind, id, title, href }
    base: [], // the context's songs in their own order (for turning shuffle off)
    shuffle: !!savedPrefs.shuffle,
    repeat: ['off', 'all', 'one'].includes(savedPrefs.repeat) ? savedPrefs.repeat : 'off',
    playing: false,
    wants: false, // play when ready
    position: 0,
    at: 0,
    duration: 0,
    errors: 0,
    pending: 0,
    get entry() {
      return this.entries[this.index] || null
    },
    get track() {
      const e = this.entry
      return e ? lib.tracks.get(e.id) || null : null
    },
  }
  const savePrefs = () => store('oto:player', { shuffle: player.shuffle, repeat: player.repeat })
  const mkEntry = (id, q = false) => ({ key: `${q ? 'q' : 'c'}|${id}|${Math.random().toString(36).slice(2, 10)}`, id, q })
  function parseKey(key) {
    const [kind, id] = String(key).split('|')
    return { key, id, q: kind === 'q' }
  }
  function itemFor(e) {
    const t = lib.tracks.get(e.id)
    return { key: e.key, path: t.path || t.id, title: t.title || '', artist: t.artist || '', album: t.album || '', art: t.art || '', lufs: typeof t.lufs === 'number' ? t.lufs : null }
  }
  const curPos = () => {
    const p = player.playing ? player.position + (performance.now() - player.at) / 1000 : player.position
    return clamp(p, 0, player.duration || p)
  }
  /** Hand-queued songs coming up right after the current one. */
  function upcomingQueued() {
    const out = []
    for (let i = player.index + 1; i < player.entries.length && player.entries[i].q; i++) out.push(player.entries[i])
    return out
  }

  function op(promise) {
    player.pending++
    return Promise.resolve(promise)
      .then((s) => {
        if (s && s.ready) applyState(s)
        return s
      })
      .catch((err) => {
        console.warn('Playback command failed', err)
        throw err
      })
      .finally(() => player.pending--)
  }
  const fire = (promise) => op(promise).catch(() => {})

  engine.on('state', applyState)
  engine.on('timeline', ({ keys }) => {
    // The engine is the source of truth: if the mirror drifted, rebuild it.
    if (player.pending) return
    const mine = player.entries.map((e) => e.key)
    if (keys.length === mine.length && keys.every((k, i) => k === mine[i])) return
    player.entries = keys.map(parseKey)
    const cur = player.entry
    player.index = cur ? player.entries.findIndex((e) => e.key === cur.key) : -1
    afterQueueChange()
  })
  engine.on('error', ({ key }) => {
    const e = player.entries.find((x) => x.key === key)
    const t = e && lib.tracks.get(e.id)
    player.errors++
    toast(`Couldn’t play “${t ? t.title : 'this song'}”.`)
    if (player.errors < 4 && player.entries.length > 1) fire(engine.next(true))
    else {
      player.errors = 0
      player.playing = player.wants = false
      updatePlayer()
    }
  })
  engine.on('back', () => goBack())

  function applyState(s) {
    if (!s || !s.ready) return
    const prevKey = player.entry ? player.entry.key : null
    const i = s.key ? player.entries.findIndex((e) => e.key === s.key) : -1
    if (s.key && i < 0) {
      // A song we don't know: either an update from before a command we just
      // sent (ignore it), or the mirror drifted (ask the engine).
      if (!player.pending) resync()
      return
    }
    player.index = s.key ? i : -1
    player.playing = !!s.playing
    player.wants = !!s.playWhenReady
    player.position = s.position || 0
    player.at = performance.now()
    const t = player.track
    player.duration = s.duration || (t ? t.duration : 0) || 0
    if (s.playing) player.errors = 0
    if (t && s.duration && Math.abs(s.duration - (t.duration || 0)) > 1) {
      t.duration = s.duration
      DB.putTrack(t).catch(() => {})
    }
    const key = player.entry ? player.entry.key : null
    if (key !== prevKey) {
      dropPlayedQueue()
      updatePlayingRows()
      renderQueueSheet()
    }
    updatePlayer()
    saveSession()
  }

  async function resync() {
    const q = await engine.getQueue().catch(() => null)
    if (!q) return
    player.entries = (q.keys || []).map(parseKey)
    applyState(q)
    afterQueueChange()
  }

  /** Hand-queued songs are gone once they've played (like a queue should be). */
  function dropPlayedQueue() {
    if (player.index <= 0) return
    for (let i = player.index - 1; i >= 0; i--) {
      if (!player.entries[i].q) continue
      let start = i
      while (start > 0 && player.entries[start - 1].q) start--
      player.entries.splice(start, i - start + 1)
      player.index -= i - start + 1
      fire(engine.remove(start, i + 1))
      i = start
    }
  }

  function afterQueueChange() {
    renderQueueSheet()
    updatePlayer()
    updatePlayingRows()
    saveSession()
  }

  function playList(ids, start, ctx) {
    ids = ids.filter((id) => lib.tracks.has(id))
    if (!ids.length) return
    const startId = start >= 0 ? ids[start] : null
    const order = player.shuffle ? shuffled(ids, startId) : ids
    const pos = player.shuffle ? 0 : Math.max(0, start)
    const queued = upcomingQueued()
    const entries = order.map((id) => mkEntry(id))
    entries.splice(pos + 1, 0, ...queued)
    player.ctx = ctx
    player.base = ids.slice()
    player.entries = entries
    player.index = pos
    player.errors = 0
    player.wants = true
    player.position = 0
    player.at = performance.now()
    player.duration = lib.tracks.get(entries[pos].id).duration || 0
    touchRecent(ctx)
    fire(engine.setQueue(entries.map(itemFor), pos, 0, true))
    afterQueueChange()
  }

  /** Is this list what's playing? (for the big green buttons) */
  const ctxPlaying = (ctx) => !!(player.ctx && ctx && player.track && player.ctx.kind === ctx.kind && (player.ctx.id || '') === (ctx.id || ''))

  function playOrToggle(ids, ctx) {
    if (ctxPlaying(ctx)) togglePlay()
    else playList(ids, -1, ctx)
  }

  function togglePlay() {
    if (!player.track) {
      const songs = route.list && route.list.length ? route.list : allSongsByAdded().map((t) => t.id)
      if (songs.length) playList(songs, -1, route.ctx || { kind: 'songs', title: 'Songs', href: '#/songs' })
      return
    }
    if (player.wants) {
      player.wants = player.playing = false
      player.position = curPos()
      fire(engine.pause())
    } else {
      player.wants = true
      fire(engine.play())
    }
    updatePlayer()
  }
  const next = () => player.entries.length && fire(engine.next(player.wants))
  const previous = () => player.entries.length && fire(engine.previous())
  function seek(sec) {
    if (!player.track) return
    player.position = clamp(sec, 0, player.duration || sec)
    player.at = performance.now()
    fire(engine.seek(player.position))
    updateProgress()
  }

  function setShuffle(on) {
    player.shuffle = on
    savePrefs()
    const cur = player.entry
    if (cur) {
      const queued = upcomingQueued()
      let before = []
      let after
      if (on) {
        const rest = player.base.slice()
        if (!cur.q) {
          const k = rest.indexOf(cur.id)
          if (k >= 0) rest.splice(k, 1)
        }
        after = [...queued, ...shuffled(rest).map((id) => mkEntry(id))]
      } else {
        // Carry on from the current song's place in the original order (or, for a
        // hand-queued song, from the last song played before it).
        let anchor = cur.q ? null : cur
        for (let i = player.index - 1; !anchor && i >= 0; i--) if (!player.entries[i].q) anchor = player.entries[i]
        const pos = anchor ? player.base.indexOf(anchor.id) : -1
        if (pos < 0) after = [...queued, ...player.base.map((id) => mkEntry(id))]
        else {
          before = player.base.slice(0, cur.q ? pos + 1 : pos).map((id) => mkEntry(id))
          after = [...queued, ...player.base.slice(pos + 1).map((id) => mkEntry(id))]
        }
      }
      player.entries = [...before, cur, ...after]
      player.index = before.length
      op(engine.rebuild(cur.key, before.map(itemFor), after.map(itemFor))).catch(() => resync())
      afterQueueChange()
    }
    updateModes()
    toast(on ? 'Shuffle is on' : 'Shuffle is off', { ms: 1500 })
  }

  function cycleRepeat() {
    player.repeat = player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off'
    savePrefs()
    fire(engine.setRepeat(player.repeat))
    updateModes()
    toast(player.repeat === 'off' ? 'Repeat is off' : player.repeat === 'all' ? 'Repeating everything' : 'Repeating this song', { ms: 1500 })
  }

  function addToQueue(ids, playNext = false) {
    ids = ids.filter((id) => lib.tracks.has(id))
    if (!ids.length) return
    const items = ids.map((id) => mkEntry(id, true))
    if (!player.entries.length) {
      player.entries = items
      player.index = 0
      player.ctx = null
      player.base = []
      player.wants = true
      fire(engine.setQueue(items.map(itemFor), 0, 0, true))
    } else {
      const at = player.index + 1 + (playNext ? 0 : upcomingQueued().length)
      player.entries.splice(at, 0, ...items)
      fire(engine.insert(items.map(itemFor), at))
    }
    afterQueueChange()
    toast(playNext ? (ids.length === 1 ? 'Playing next' : `Playing ${plural(ids.length, 'song')} next`) : ids.length === 1 ? 'Added to queue' : `Added ${plural(ids.length, 'song')} to queue`)
  }

  /** Play a song from the queue list. Jumping ahead in the list keeps hand-queued songs queued. */
  function jumpTo(i) {
    const e = player.entries[i]
    if (!e) return
    if (!e.q) {
      const qStart = player.index + 1
      const qc = upcomingQueued().length
      if (qc && i >= qStart + qc) {
        const block = player.entries.splice(qStart, qc)
        const target = i - qc
        player.entries.splice(target + 1, 0, ...block)
        fire(engine.move(qStart, qStart + qc, target + 1))
        i = target
      }
    }
    player.wants = true
    fire(engine.skipTo(i, true))
  }

  function removeEntries(from, to) {
    if (from >= to) return
    player.entries.splice(from, to - from)
    if (player.index >= to) player.index -= to - from
    fire(engine.remove(from, to))
    afterQueueChange()
  }

  /** Songs deleted from the library. */
  function forget(gone) {
    player.base = player.base.filter((id) => !gone.has(id))
    for (let i = player.entries.length - 1; i >= 0; i--) {
      if (!gone.has(player.entries[i].id)) continue
      let start = i
      while (start > 0 && gone.has(player.entries[start - 1].id)) start--
      const removesCurrent = player.index >= start && player.index <= i
      player.entries.splice(start, i - start + 1)
      if (player.index > i) player.index -= i - start + 1
      else if (removesCurrent) player.index = Math.min(start, player.entries.length - 1)
      fire(engine.remove(start, i + 1))
      i = start
    }
    if (!player.entries.length) {
      player.index = -1
      player.ctx = null
      player.base = []
      player.playing = player.wants = false
    }
    afterQueueChange()
  }

  function refreshQueueInfo(ids) {
    const set = new Set(ids)
    const items = player.entries.filter((e) => set.has(e.id)).map(itemFor)
    if (items.length) fire(engine.updateInfo(items))
  }

  let sessionTimer = 0
  function saveSession() {
    clearTimeout(sessionTimer)
    sessionTimer = setTimeout(saveSessionNow, 400)
  }
  function saveSessionNow() {
    clearTimeout(sessionTimer)
    if (!lib.ready) return
    store('oto:session', { ctx: player.ctx, base: player.base, keys: player.entries.map((e) => e.key), index: player.index, position: curPos() })
  }
  setInterval(() => player.playing && !document.hidden && saveSessionNow(), 5000)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveSessionNow()
    else engine.getQueue().then(applyState, () => {})
  })
  window.addEventListener('pagehide', saveSessionNow)

  /** On start: pick up what the background service is playing, or restore last time's list. */
  async function restorePlayback() {
    const s = load('oto:session', null)
    const q = await engine.getQueue().catch(() => null)
    if (q && q.count > 0) {
      player.entries = q.keys.map(parseKey)
      if (s && Array.isArray(s.keys) && s.keys.some((k) => q.keys.includes(k))) {
        player.ctx = s.ctx || null
        player.base = Array.isArray(s.base) ? s.base.filter((id) => lib.tracks.has(id)) : []
      } else player.base = player.entries.filter((e) => !e.q).map((e) => e.id)
      applyState(q)
      const missing = new Set(player.entries.filter((e) => !lib.tracks.has(e.id)).map((e) => e.id))
      if (missing.size) forget(missing)
    } else if (s && Array.isArray(s.keys) && s.keys.length) {
      const all = s.keys.map(parseKey)
      const entries = all.filter((e) => lib.tracks.has(e.id))
      if (entries.length) {
        let index = entries.findIndex((e) => e.key === all[s.index]?.key)
        if (index < 0) index = 0
        player.entries = entries
        player.index = index
        player.ctx = s.ctx || null
        player.base = Array.isArray(s.base) ? s.base.filter((id) => lib.tracks.has(id)) : []
        player.position = Number(s.position) || 0
        player.duration = lib.tracks.get(entries[index].id).duration || 0
        await op(engine.setQueue(entries.map(itemFor), index, player.position, false)).catch(() => {})
      }
    }
    fire(engine.setRepeat(player.repeat))
    afterQueueChange()
  }

  // ---------------------------------------------------------------- player UI
  function updatePlayer() {
    const t = player.track
    const mini = $('#mini')
    if (!t) {
      mini.hidden = true
      layoutDock()
      if (npOpen) closeNP()
      return
    }
    const wasHidden = mini.hidden
    mini.hidden = false
    if (wasHidden) layoutDock()
    if (mini.dataset.id !== t.id || mini.dataset.v !== String(libVersion)) {
      mini.dataset.id = t.id
      mini.dataset.v = String(libVersion)
      $('#mini-title').innerHTML = txt(t.title)
      $('#mini-artist').innerHTML = txt(t.artist || 'Unknown artist')
      const mc = $('#mini-cover')
      mc.innerHTML = coverHtml(t.coverId, 'mini-img')
      hydrate(mc)
      tint(mini, t.coverId)
      $('#np-title').innerHTML = txt(t.title)
      $('#np-artist').innerHTML = txt(t.artist || 'Unknown artist')
      const art = $('#np-art')
      art.innerHTML = coverHtml(t.coverId, 'np-img', 'full')
      hydrate(art)
      tint($('#np'), t.coverId)
      const c = player.ctx
      const kinds = { album: 'Playing from album', artist: 'Playing from artist', playlist: 'Playing from playlist', liked: 'Playing from your library', songs: 'Playing from your library', search: 'Playing from search' }
      $('#np-context-kind').textContent = c ? kinds[c.kind] || 'Playing from' : 'Playing from your queue'
      $('#np-context-name').innerHTML = c ? txt(c.title) : ''
    }
    const liked = lib.liked.has(t.id)
    for (const b of [$('#mini-like'), $('#np-like')]) {
      b.classList.toggle('on', liked)
      b.setAttribute('aria-label', liked ? 'Remove from Liked Songs' : 'Save to Liked Songs')
      b.setAttribute('aria-pressed', String(liked))
    }
    const playIcon = player.wants ? 'pause' : 'play'
    for (const b of [$('#mini-play'), $('#np-play')]) {
      setIcon(b, playIcon)
      b.setAttribute('aria-label', player.wants ? 'Pause' : 'Play')
    }
    for (const b of $$('#main [data-act="play-all"]')) {
      const on = ctxPlaying(JSON.parse(b.dataset.ctx || 'null')) && player.wants
      setIcon(b, on ? 'pause' : 'play')
      b.setAttribute('aria-label', on ? 'Pause' : 'Play')
    }
    updateModes()
    updateProgress()
    ticker()
  }

  function updateModes() {
    const sh = $('#np-shuffle')
    sh.classList.toggle('on', player.shuffle)
    sh.setAttribute('aria-pressed', String(player.shuffle))
    const rp = $('#np-repeat')
    rp.classList.toggle('on', player.repeat !== 'off')
    rp.setAttribute('aria-pressed', String(player.repeat !== 'off'))
    rp.setAttribute('aria-label', player.repeat === 'one' ? 'Repeat this song' : player.repeat === 'all' ? 'Repeat all' : 'Repeat')
    setIcon(rp, player.repeat === 'one' ? 'repeat-1' : 'repeat')
    for (const b of $$('#main [data-act="shuffle"]')) {
      b.classList.toggle('on', player.shuffle)
      b.setAttribute('aria-pressed', String(player.shuffle))
    }
  }

  let seeking = false
  function updateProgress() {
    const d = player.duration || 0
    const p = curPos()
    const frac = d ? clamp(p / d, 0, 1) : 0
    $('#mini-bar').style.width = `${(frac * 100).toFixed(2)}%`
    if (npOpen && !seeking) {
      const s = $('#np-slider')
      s.value = String(Math.round(frac * 1000))
      s.style.setProperty('--pct', `${(frac * 100).toFixed(2)}%`)
      $('#np-time').textContent = fmtTime(p)
      $('#np-duration').textContent = fmtTime(d)
      s.setAttribute('aria-valuetext', `${fmtTime(p)} of ${fmtTime(d)}`)
    }
  }

  let tickTimer = 0
  function ticker() {
    if (tickTimer) return
    tickTimer = setInterval(() => {
      if (!player.playing) {
        clearInterval(tickTimer)
        tickTimer = 0
        updateProgress()
        return
      }
      if (!document.hidden) updateProgress()
    }, 250)
  }

  function updatePlayingRows() {
    const id = player.track ? player.track.id : null
    for (const row of $$('#main .row.playing')) if (row.dataset.id !== id) row.classList.remove('playing')
    if (id) for (const row of $$(`#main .row[data-id="${CSS.escape(id)}"]`)) row.classList.add('playing')
  }

  // Now playing (full screen)
  let npOpen = false
  function openNP() {
    if (!player.track) return
    npOpen = true
    const np = $('#np')
    np.hidden = false
    np.style.transform = ''
    requestAnimationFrame(() => np.classList.add('open'))
    updatePlayer()
    updateProgress()
  }
  function closeNP() {
    npOpen = false
    const np = $('#np')
    np.classList.remove('open')
    np.style.transform = ''
    setTimeout(() => {
      if (!npOpen) np.hidden = true
    }, 320)
  }

  // ---------------------------------------------------------------- routing
  const ROOTS = ['home', 'search', 'library']
  let route = { name: 'home', root: true, tab: 'home' }
  function parseRoute() {
    const parts = location.hash.replace(/^#\/?/, '').split('/').map((p) => {
      try {
        return decodeURIComponent(p)
      } catch {
        return p
      }
    })
    const name = parts[0] || 'home'
    const known = ['home', 'search', 'library', 'songs', 'liked', 'albums', 'artists', 'album', 'artist', 'playlist']
    const r = { name: known.includes(name) ? name : 'home', id: parts[1] || '' }
    r.root = ROOTS.includes(r.name)
    r.tab = r.root ? r.name : (history.state && history.state.tab) || 'home'
    return r
  }
  function saveScroll() {
    try {
      history.replaceState({ ...(history.state || {}), scroll: $('#main').scrollTop }, '')
    } catch {}
  }
  function navigate(href, { replace = false, tab } = {}) {
    if (href === location.hash && !replace) return
    saveScroll()
    const state = { tab: tab || route.tab, scroll: 0 }
    if (replace) history.replaceState(state, '', href)
    else history.pushState(state, '', href)
    editing = null
    renderMain(false)
    $('#main').scrollTop = 0
  }
  window.addEventListener('popstate', () => {
    editing = null
    renderMain(false)
    $('#main').scrollTop = (history.state && history.state.scroll) || 0
  })

  function goBack() {
    if (closeTopLayer()) return
    if (npOpen) return closeNP()
    if (editing) {
      editing = null
      renderMain(true)
      return
    }
    if (route.root) {
      if (route.name !== 'home') navigate('#/home', { replace: true, tab: 'home' })
      else engine.minimize()
      return
    }
    history.back()
  }

  const albumHref = (key) => `#/album/${encodeURIComponent(key)}`
  const artistHref = (key) => `#/artist/${encodeURIComponent(key)}`
  const playlistHref = (id) => `#/playlist/${encodeURIComponent(id)}`

  // ---------------------------------------------------------------- rendering: shared bits
  function trackRows(tracks, { album = false, playlist = null } = {}) {
    const cur = player.track ? player.track.id : null
    return tracks
      .map((t, i) => {
        const lead = album ? `<span class="row-num">${t.track || i + 1}</span>` : coverHtml(t.coverId, 'row-cover')
        const liked = lib.liked.has(t.id) ? icon('heart', 'liked-mark') : ''
        const edit = playlist && editing === playlist.id
        return `<div class="row${t.id === cur ? ' playing' : ''}${album ? ' numbered' : ''}" data-i="${i}" data-id="${esc(t.id)}">
          ${edit ? `<button class="icon-btn row-remove" type="button" data-act="remove-from-playlist" aria-label="Remove ${esc(t.title)}">${icon('circle-minus')}</button>` : ''}
          ${lead}
          <div class="row-text"><div class="row-title">${txt(t.title)}</div><div class="row-sub">${liked}${txt(t.artist || 'Unknown artist')}</div></div>
          ${edit ? `<span class="row-grip" data-grip aria-hidden="true">${icon('grip-vertical')}</span>` : `<button class="icon-btn row-more" type="button" data-act="track-menu" aria-label="More options for ${esc(t.title)}">${icon('ellipsis-vertical')}</button>`}
        </div>`
      })
      .join('')
  }

  function playlistCover(p, cls, size = 'thumb') {
    const covers = [...new Set(tracksOf(p.trackIds).map((t) => t.coverId).filter(Boolean))]
    if (covers.length >= 4) return `<div class="${cls} mosaic">${covers.slice(0, 4).map((c) => coverHtml(c, 'mosaic-img')).join('')}</div>`
    if (covers.length) return coverHtml(covers[0], cls, size)
    return `<div class="${cls} cover-ph">${icon('list-music')}</div>`
  }
  const likedCover = (cls) => `<div class="${cls} liked-cover">${icon('heart')}</div>`
  const songsCover = (cls) => `<div class="${cls} songs-cover">${icon('music')}</div>`

  function topbar(title, { action = '', tint = '' } = {}) {
    return `<div class="topbar" id="topbar"${tint ? ` data-tint="${esc(tint)}"` : ''}>
      <button class="icon-btn" type="button" data-act="back" aria-label="Back">${icon('arrow-left')}</button>
      <div class="topbar-title">${txt(title)}</div>
      ${action}
    </div>`
  }

  function hero({ cover, title, sub = '', meta = '', tintId, round = false }) {
    return `<div class="hero${round ? ' round' : ''}">
      <div class="hero-cover">${cover}</div>
      <h1 class="hero-title">${txt(title)}</h1>
      ${sub ? `<div class="hero-sub">${sub}</div>` : ''}
      ${meta ? `<div class="hero-meta">${meta}</div>` : ''}
    </div>`
  }

  function actions(ctx, { left = '', canPlay = true } = {}) {
    const on = ctxPlaying(ctx) && player.wants
    return `<div class="actions">
      ${left}
      <button class="icon-btn" type="button" data-act="collection-menu" aria-label="More options">${icon('ellipsis-vertical')}</button>
      <span class="grow"></span>
      ${
        canPlay
          ? `<button class="icon-btn mode${player.shuffle ? ' on' : ''}" type="button" data-act="shuffle" aria-label="Shuffle" aria-pressed="${player.shuffle}">${icon('shuffle')}</button>
      <button class="play-btn" type="button" data-act="play-all" data-ctx="${esc(JSON.stringify(ctx))}" aria-label="${on ? 'Pause' : 'Play'}">${icon(on ? 'pause' : 'play')}</button>`
          : ''
      }
    </div>`
  }

  function artistLinks(artist) {
    const names = splitArtists(artist)
    return names.map((n) => `<a href="${artistHref(artistKey(n))}">${txt(n)}</a>`).join(', ')
  }

  function listRow({ href, cover, title, sub, act = '', id = '' }) {
    return `<a class="lrow" href="${href}"${id ? ` data-lid="${esc(id)}"` : ''}>${cover}<div class="lrow-text"><div class="lrow-title">${txt(title)}</div><div class="lrow-sub">${sub}</div></div>${act}</a>`
  }
  function card({ href, cover, title, sub, round = false }) {
    return `<a class="card${round ? ' round' : ''}" href="${href}">${cover}<div class="card-title">${txt(title)}</div><div class="card-sub">${sub}</div></a>`
  }

  function emptyLibrary() {
    return `<div class="empty">
      <div class="empty-art">${icon('music')}</div>
      <h2>Add your music</h2>
      <p>Pick songs or a whole folder from your phone. Oto keeps its own copy, so they play even if you move or delete the originals.</p>
      <button class="pill-btn primary" type="button" data-act="add-songs">${icon('plus')}<span>Add songs</span></button>
      <button class="pill-btn" type="button" data-act="add-folder">${icon('folder-open')}<span>Add a folder</span></button>
    </div>`
  }

  // ---------------------------------------------------------------- views
  const SONG_SORTS = { added: 'Recently added', title: 'Title', artist: 'Artist', album: 'Album' }
  function sortSongs(tracks, sort) {
    const a = tracks.slice()
    if (sort === 'title') a.sort((x, y) => collator.compare(x.title, y.title))
    else if (sort === 'artist') a.sort((x, y) => collator.compare(x.artist || '', y.artist || '') || collator.compare(x.album || '', y.album || '') || byDiscTrack(x, y))
    else if (sort === 'album') a.sort((x, y) => collator.compare(x.album || '', y.album || '') || byDiscTrack(x, y))
    else a.sort((x, y) => y.addedAt - x.addedAt)
    return a
  }

  function greeting() {
    const h = new Date().getHours()
    return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  }

  /** Something you played or added recently, as { href, cover, title, sub, kind, key }. */
  function shortcutFor(kind, id) {
    const d = derived()
    if (kind === 'album') {
      const a = d.albums.get(id)
      return a && { href: albumHref(a.key), cover: (c) => coverHtml(a.coverId, c), title: a.title, sub: `Album · ${esc(a.artist)}` }
    }
    if (kind === 'artist') {
      const a = d.artists.get(id)
      return a && { href: artistHref(a.key), cover: (c) => coverHtml(a.coverId, c), title: a.name, sub: 'Artist', round: true }
    }
    if (kind === 'playlist') {
      const p = lib.playlists.find((x) => x.id === id)
      return p && { href: playlistHref(p.id), cover: (c) => playlistCover(p, c), title: p.name, sub: `Playlist · ${plural(p.trackIds.length, 'song')}` }
    }
    if (kind === 'liked') return { href: '#/liked', cover: likedCover, title: 'Liked Songs', sub: `Playlist · ${plural(likedTracks().length, 'song')}` }
    if (kind === 'songs') return { href: '#/songs', cover: songsCover, title: 'All songs', sub: plural(lib.tracks.size, 'song') }
    return null
  }

  const views = {
    home() {
      const settings = `<button class="icon-btn" type="button" data-act="settings" aria-label="Settings">${icon('settings')}</button>`
      const head = `<header class="page-head"><h1>${greeting()}</h1>${settings}</header>`
      if (!lib.tracks.size) return { html: head + emptyLibrary(), list: [] }
      const d = derived()
      // Top grid: recent things, then fill with liked/all songs and newest albums.
      const seen = new Set()
      const tiles = []
      const addTile = (kind, id) => {
        const k = `${kind}:${id || ''}`
        if (seen.has(k) || tiles.length >= 6) return
        const s = shortcutFor(kind, id)
        if (!s) return
        seen.add(k)
        tiles.push(s)
      }
      for (const [k] of Object.entries(recents).sort((a, b) => b[1] - a[1])) {
        const i = k.indexOf(':')
        addTile(k.slice(0, i), k.slice(i + 1))
      }
      if (lib.liked.size) addTile('liked', '')
      addTile('songs', '')
      const albums = [...d.albums.values()].sort((a, b) => b.addedAt - a.addedAt)
      for (const a of albums) addTile('album', a.key)
      for (const p of lib.playlists) addTile('playlist', p.id)
      if (tiles.length > 2 && tiles.length % 2) tiles.pop()
      const tileHtml = tiles.map((s) => `<a class="tile" href="${s.href}">${s.cover('tile-cover')}<span class="tile-title">${txt(s.title)}</span></a>`).join('')

      const shelf = (title, cards, href) =>
        cards.length ? `<section class="shelf"><div class="shelf-head"><h2>${title}</h2>${href ? `<a href="${href}" class="more-link">Show all</a>` : ''}</div><div class="shelf-row">${cards.join('')}</div></section>` : ''

      const recentlyAdded = albums.slice(0, 12).map((a) => card({ href: albumHref(a.key), cover: coverHtml(a.coverId, 'card-cover'), title: a.title, sub: esc(a.artist) }))
      const newSongs = allSongsByAdded()
        .filter((t) => !t.album)
        .slice(0, 6)
      const playlists = lib.playlists.slice(0, 12).map((p) => card({ href: playlistHref(p.id), cover: playlistCover(p, 'card-cover'), title: p.name, sub: plural(p.trackIds.length, 'song') }))
      const artists = [...d.artists.values()]
        .filter((a) => a.name !== 'Unknown artist')
        .sort((a, b) => b.addedAt - a.addedAt)
        .slice(0, 12)
        .map((a) => card({ href: artistHref(a.key), cover: coverHtml(a.coverId, 'card-cover'), title: a.name, sub: 'Artist', round: true }))
      const songsSection = newSongs.length
        ? `<section class="shelf"><div class="shelf-head"><h2>New songs</h2><a href="#/songs" class="more-link">Show all</a></div><div class="rows" data-list="home-new">${trackRows(newSongs)}</div></section>`
        : ''
      return {
        html: `${head}<div class="tiles">${tileHtml}</div>${shelf('Recently added', recentlyAdded, '#/albums')}${songsSection}${shelf('Your playlists', playlists, '')}${shelf('Artists', artists, '#/artists')}`,
        list: newSongs.map((t) => t.id),
        ctx: { kind: 'songs', title: 'Songs', href: '#/songs' },
      }
    },

    search() {
      return {
        html: `<header class="page-head"><h1>Search</h1></header>
          <div class="search-wrap"><label class="search-box">${icon('search')}<input id="search-input" type="search" enterkeyhint="search" placeholder="Songs, artists or albums" autocomplete="off" spellcheck="false" value="${esc(searchQuery)}" aria-label="Search your music"><button type="button" class="icon-btn search-clear" data-act="clear-search" aria-label="Clear search"${searchQuery ? '' : ' hidden'}>${icon('x')}</button></label></div>
          <div id="search-results"></div>`,
        list: [],
        after: renderSearchResults,
      }
    },

    library() {
      const filter = load('oto:libFilter', '')
      const sort = load('oto:libSort', 'recent')
      const d = derived()
      const items = []
      const recentOf = (kind, id) => recents[`${kind}:${id || ''}`] || 0
      if (!filter || filter === 'playlists') {
        for (const p of lib.playlists)
          items.push({ kind: 'playlist', name: p.name, time: Math.max(recentOf('playlist', p.id), p.updatedAt || p.createdAt), html: listRow({ href: playlistHref(p.id), cover: playlistCover(p, 'lrow-cover'), title: p.name, sub: `Playlist · ${plural(p.trackIds.length, 'song')}`, id: p.id }) })
      }
      if (!filter || filter === 'albums') {
        for (const a of d.albums.values())
          items.push({ kind: 'album', name: a.title, time: Math.max(recentOf('album', a.key), a.addedAt), html: listRow({ href: albumHref(a.key), cover: coverHtml(a.coverId, 'lrow-cover'), title: a.title, sub: `Album · ${txt(a.artist)}` }) })
      }
      if (!filter || filter === 'artists') {
        for (const a of d.artists.values())
          items.push({ kind: 'artist', name: a.name, time: Math.max(recentOf('artist', a.key), a.addedAt), html: listRow({ href: artistHref(a.key), cover: coverHtml(a.coverId, 'lrow-cover round'), title: a.name, sub: 'Artist' }) })
      }
      if (sort === 'alpha') items.sort((a, b) => collator.compare(a.name, b.name))
      else items.sort((a, b) => b.time - a.time)
      const pinned =
        !filter || filter === 'playlists'
          ? listRow({ href: '#/liked', cover: likedCover('lrow-cover'), title: 'Liked Songs', sub: `${icon('heart', 'pin')}Playlist · ${plural(lib.liked.size, 'song')}` }) +
            (lib.tracks.size ? listRow({ href: '#/songs', cover: songsCover('lrow-cover'), title: 'All songs', sub: plural(lib.tracks.size, 'song') }) : '')
          : ''
      const chip = (f, label) => `<button type="button" class="chip${filter === f ? ' on' : ''}" data-act="lib-filter" data-filter="${f}" aria-pressed="${filter === f}">${label}</button>`
      return {
        html: `<header class="page-head"><h1>Your Library</h1><button class="icon-btn" type="button" data-act="add-menu" aria-label="Add">${icon('plus')}</button></header>
          <div class="chips">${filter ? `<button type="button" class="chip clear" data-act="lib-filter" data-filter="" aria-label="Show everything">${icon('x')}</button>` : ''}${chip('playlists', 'Playlists')}${chip('albums', 'Albums')}${chip('artists', 'Artists')}</div>
          <div class="lib-bar"><button type="button" class="text-btn" data-act="lib-sort">${icon('arrow-up-down')}<span>${sort === 'alpha' ? 'Alphabetical' : 'Recents'}</span></button></div>
          <div class="lrows">${pinned}${items.map((i) => i.html).join('')}</div>
          ${lib.tracks.size ? '' : emptyLibrary()}`,
        list: [],
      }
    },

    songs() {
      const sort = load('oto:songsSort', 'added')
      const tracks = sortSongs([...lib.tracks.values()], sort)
      const ctx = { kind: 'songs', title: 'All songs', href: '#/songs' }
      const chips = Object.entries(SONG_SORTS)
        .map(([k, label]) => `<button type="button" class="chip${sort === k ? ' on' : ''}" data-act="songs-sort" data-sort="${k}" aria-pressed="${sort === k}">${label}</button>`)
        .join('')
      return {
        html: `${topbar('All songs')}<div class="page-pad">${hero({ cover: songsCover('hero-img'), title: 'All songs', meta: `${plural(tracks.length, 'song')}${tracks.length ? ` · ${fmtLong(totalDuration(tracks))}` : ''}` })}
          ${actions(ctx, { left: `<button class="icon-btn" type="button" data-act="add-songs" aria-label="Add songs">${icon('circle-plus')}</button>`, canPlay: tracks.length > 0 })}
          <div class="chips">${chips}</div>
          <div class="rows">${trackRows(tracks)}</div>${tracks.length ? '' : emptyLibrary()}</div>`,
        list: tracks.map((t) => t.id),
        ctx,
      }
    },

    liked() {
      const tracks = likedTracks()
      const ctx = { kind: 'liked', title: 'Liked Songs', href: '#/liked' }
      return {
        html: `${topbar('Liked Songs')}<div class="page-pad liked-bg">${hero({ cover: likedCover('hero-img'), title: 'Liked Songs', meta: plural(tracks.length, 'song') })}
          ${actions(ctx, { canPlay: tracks.length > 0 })}
          <div class="rows">${trackRows(tracks)}</div>
          ${tracks.length ? '' : `<div class="empty small"><h2>Songs you like will appear here</h2><p>Save songs by tapping the heart.</p></div>`}</div>`,
        list: tracks.map((t) => t.id),
        ctx,
      }
    },

    albums() {
      const albums = [...derived().albums.values()].sort((a, b) => collator.compare(a.title, b.title))
      return {
        html: `${topbar('Albums')}<div class="page-pad"><h1 class="plain-title">Albums</h1><div class="grid">${albums.map((a) => card({ href: albumHref(a.key), cover: coverHtml(a.coverId, 'card-cover'), title: a.title, sub: esc(a.artist) })).join('')}</div>
          ${albums.length ? '' : '<div class="empty small"><p>Songs with album tags show up here.</p></div>'}</div>`,
        list: [],
      }
    },

    artists() {
      const artists = [...derived().artists.values()].sort((a, b) => collator.compare(a.name, b.name))
      return {
        html: `${topbar('Artists')}<div class="page-pad"><h1 class="plain-title">Artists</h1><div class="grid">${artists.map((a) => card({ href: artistHref(a.key), cover: coverHtml(a.coverId, 'card-cover'), title: a.name, sub: plural(a.tracks.length, 'song'), round: true })).join('')}</div></div>`,
        list: [],
      }
    },

    album(key) {
      const a = derived().albums.get(key)
      if (!a) return notFound('That album isn’t in your library any more.')
      const ctx = { kind: 'album', id: a.key, title: a.title, href: albumHref(a.key) }
      const discs = new Set(a.tracks.map((t) => t.disc || 1))
      const ar = derived().artists.get(artistKey(a.artist))
      const sub = `${ar ? coverHtml(ar.coverId, 'sub-avatar') : ''}<a href="${artistHref(artistKey(a.artist))}">${txt(a.artist)}</a>`
      const meta = `Album${a.year ? ` · ${a.year}` : ''} · ${plural(a.tracks.length, 'song')} · ${fmtLong(totalDuration(a.tracks))}`
      let rows
      if (discs.size > 1) {
        rows = [...discs]
          .sort((x, y) => x - y)
          .map((d) => {
            const list = a.tracks.filter((t) => (t.disc || 1) === d)
            return `<div class="disc">${icon('disc-3')}Disc ${d}</div>` + trackRows(list, { album: true }).replace(/data-i="(\d+)"/g, (_, i) => `data-i="${a.tracks.indexOf(list[Number(i)])}"`)
          })
          .join('')
      } else rows = trackRows(a.tracks, { album: true })
      const allLiked = a.tracks.every((t) => lib.liked.has(t.id))
      return {
        html: `${topbar(a.title, { tint: a.coverId })}<div class="page-pad tinted" data-tint="${esc(a.coverId || '')}">${hero({ cover: coverHtml(a.coverId, 'hero-img', 'full'), title: a.title, sub, meta })}
          ${actions(ctx, { left: `<button class="icon-btn like-btn${allLiked ? ' on' : ''}" type="button" data-act="like-all" aria-pressed="${allLiked}" aria-label="${allLiked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}">${icon('heart')}</button>` })}
          <div class="rows">${rows}</div></div>`,
        list: a.tracks.map((t) => t.id),
        ctx,
      }
    },

    artist(key) {
      const ar = derived().artists.get(key)
      if (!ar) return notFound('That artist isn’t in your library any more.')
      const ctx = { kind: 'artist', id: ar.key, title: ar.name, href: artistHref(ar.key) }
      const albums = [...derived().albums.values()].filter((a) => a.tracks.some((t) => splitArtists(t.artist).some((n) => artistKey(n) === ar.key)) || artistKey(a.artist) === ar.key).sort((a, b) => (b.year || 0) - (a.year || 0))
      return {
        html: `${topbar(ar.name, { tint: ar.coverId })}<div class="page-pad tinted" data-tint="${esc(ar.coverId || '')}">${hero({ cover: coverHtml(ar.coverId, 'hero-img', 'full'), title: ar.name, meta: `${plural(ar.tracks.length, 'song')} · ${fmtLong(totalDuration(ar.tracks))}`, round: true })}
          ${actions(ctx)}
          <h2 class="section-title">Songs</h2>
          <div class="rows">${trackRows(ar.tracks)}</div>
          ${albums.length ? `<section class="shelf"><div class="shelf-head"><h2>Albums</h2></div><div class="shelf-row">${albums.map((a) => card({ href: albumHref(a.key), cover: coverHtml(a.coverId, 'card-cover'), title: a.title, sub: a.year ? String(a.year) : 'Album' })).join('')}</div></section>` : ''}</div>`,
        list: ar.tracks.map((t) => t.id),
        ctx,
      }
    },

    playlist(id) {
      const p = lib.playlists.find((x) => x.id === id)
      if (!p) return notFound('That playlist was deleted.')
      const tracks = tracksOf(p.trackIds)
      const ctx = { kind: 'playlist', id: p.id, title: p.name, href: playlistHref(p.id) }
      const edit = editing === p.id
      const firstCover = tracks.find((t) => t.coverId)
      const done = `<button class="text-btn strong" type="button" data-act="done-editing">Done</button>`
      return {
        html: `${topbar(p.name, { action: edit ? done : '', tint: firstCover ? firstCover.coverId : '' })}<div class="page-pad tinted" data-tint="${esc(firstCover ? firstCover.coverId : '')}">${hero({ cover: playlistCover(p, 'hero-img', 'full'), title: p.name, meta: `${plural(tracks.length, 'song')}${tracks.length ? ` · ${fmtLong(totalDuration(tracks))}` : ''}` })}
          ${edit ? `<div class="edit-hint">Drag ${icon('grip-vertical', 'inline')} to reorder, or tap ${icon('circle-minus', 'inline')} to remove.</div>` : actions(ctx, { left: `<button class="icon-btn" type="button" data-act="add-to-this" aria-label="Add songs">${icon('circle-plus')}</button>`, canPlay: tracks.length > 0 })}
          <div class="rows${edit ? ' editing' : ''}" data-playlist="${esc(p.id)}">${trackRows(tracks, { playlist: p })}</div>
          ${tracks.length ? '' : `<div class="empty small"><h2>Let’s find something for your playlist</h2><button class="pill-btn primary" type="button" data-act="add-to-this">${icon('plus')}<span>Add songs</span></button></div>`}</div>`,
        list: tracks.map((t) => t.id),
        ctx,
        playlist: p,
      }
    },
  }

  function notFound(message) {
    return { html: `${topbar('')}<div class="empty"><h2>${esc(message)}</h2><a class="pill-btn" href="#/library">Go to Your Library</a></div>`, list: [] }
  }

  // Search
  let searchQuery = ''
  function searchAll(q) {
    const f = fold(q).trim()
    if (!f) return null
    const score = (s) => {
      const x = fold(s)
      if (!x) return 0
      if (x === f) return 4
      if (x.startsWith(f)) return 3
      if (x.includes(` ${f}`)) return 2
      return x.includes(f) ? 1 : 0
    }
    const songs = []
    for (const t of lib.tracks.values()) {
      const s = Math.max(score(t.title) * 3, score(t.artist) * 2, score(t.album))
      if (s) songs.push([s, t])
    }
    songs.sort((a, b) => b[0] - a[0] || collator.compare(a[1].title, b[1].title))
    const d = derived()
    const rank = (list, key) =>
      list
        .map((x) => [score(key(x)), x])
        .filter((x) => x[0])
        .sort((a, b) => b[0] - a[0] || collator.compare(key(a[1]), key(b[1])))
        .map((x) => x[1])
    return {
      songs: songs.map((x) => x[1]),
      artists: rank([...d.artists.values()], (a) => a.name),
      albums: rank([...d.albums.values()], (a) => `${a.title}`),
      playlists: rank(lib.playlists, (p) => p.name),
    }
  }

  function renderSearchResults() {
    const box = $('#search-results')
    if (!box) return
    const r = searchAll(searchQuery)
    if (!r) {
      const tile = (href, label, cls, ic) => `<a class="browse ${cls}" href="${href}"><span>${label}</span>${icon(ic)}</a>`
      box.innerHTML = lib.tracks.size
        ? `<h2 class="section-title">Browse your music</h2><div class="browse-grid">${tile('#/songs', 'All songs', 'b1', 'music')}${tile('#/albums', 'Albums', 'b2', 'disc-3')}${tile('#/artists', 'Artists', 'b3', 'user')}${tile('#/liked', 'Liked Songs', 'b4', 'heart')}</div>`
        : emptyLibrary()
      route.list = []
      return
    }
    const total = r.songs.length + r.artists.length + r.albums.length + r.playlists.length
    if (!total) {
      box.innerHTML = `<div class="empty small"><h2>Couldn’t find “${esc(searchQuery)}”</h2><p>Check the spelling, or try fewer words.</p></div>`
      route.list = []
      return
    }
    const songs = r.songs.slice(0, 60)
    let html = ''
    if (songs.length) html += `<h2 class="section-title">Songs</h2><div class="rows">${trackRows(songs)}</div>`
    if (r.artists.length) html += `<h2 class="section-title">Artists</h2><div class="lrows">${r.artists.slice(0, 10).map((a) => listRow({ href: artistHref(a.key), cover: coverHtml(a.coverId, 'lrow-cover round'), title: a.name, sub: 'Artist' })).join('')}</div>`
    if (r.albums.length) html += `<h2 class="section-title">Albums</h2><div class="lrows">${r.albums.slice(0, 10).map((a) => listRow({ href: albumHref(a.key), cover: coverHtml(a.coverId, 'lrow-cover'), title: a.title, sub: `Album · ${txt(a.artist)}` })).join('')}</div>`
    if (r.playlists.length) html += `<h2 class="section-title">Playlists</h2><div class="lrows">${r.playlists.slice(0, 10).map((p) => listRow({ href: playlistHref(p.id), cover: playlistCover(p, 'lrow-cover'), title: p.name, sub: `Playlist · ${plural(p.trackIds.length, 'song')}` })).join('')}</div>`
    box.innerHTML = html
    hydrate(box)
    route.list = songs.map((t) => t.id)
    route.ctx = { kind: 'search', title: `“${searchQuery}”`, href: '#/search' }
  }

  // ---------------------------------------------------------------- main render
  let editing = null // playlist id being edited
  function renderMain(keepScroll = false) {
    const main = $('#main')
    const scroll = main.scrollTop
    const r = parseRoute()
    if (!lib.ready) return
    const v = views[r.name](r.id)
    route = Object.assign(r, { list: v.list || [], ctx: v.ctx || null, playlist: v.playlist || null })
    main.dataset.view = r.name
    main.innerHTML = v.html
    hydrate(main)
    if (v.after) v.after()
    for (const tab of $$('#tabs .tab')) {
      const on = tab.dataset.tab === route.tab
      tab.classList.toggle('on', on)
      if (on) tab.setAttribute('aria-current', 'page')
      else tab.removeAttribute('aria-current')
    }
    if (keepScroll) main.scrollTop = scroll
    onMainScroll()
  }

  let renderQueued = 0
  function scheduleRender() {
    if (renderQueued) return
    renderQueued = setTimeout(() => {
      renderQueued = 0
      if (route.name === 'search' && document.activeElement && document.activeElement.id === 'search-input') renderSearchResults()
      else renderMain(true)
    }, 400)
  }

  function onMainScroll() {
    const bar = $('#topbar')
    if (!bar) return
    const heroTitle = $('#main .hero-title')
    const y = $('#main').scrollTop
    const limit = heroTitle ? heroTitle.offsetTop + heroTitle.offsetHeight - bar.offsetHeight : 40
    bar.classList.toggle('solid', y > Math.max(20, limit))
  }

  // ---------------------------------------------------------------- dock layout
  function layoutDock() {
    const h = $('#dock').offsetHeight
    document.documentElement.style.setProperty('--dock-h', `${h}px`)
  }
  new ResizeObserver(layoutDock).observe($('#dock'))

  // ---------------------------------------------------------------- layers: sheets and dialogs
  const layers = []
  function openLayer(el, { onClose } = {}) {
    $('#layer').append(el)
    const entry = { el, onClose }
    layers.push(entry)
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open')))
    return () => closeLayer(entry)
  }
  function closeLayer(entry) {
    const i = layers.indexOf(entry)
    if (i < 0) return
    layers.splice(i, 1)
    entry.el.classList.remove('open')
    setTimeout(() => entry.el.remove(), 260)
    entry.onClose?.()
  }
  function closeTopLayer() {
    const top = layers[layers.length - 1]
    if (!top) return false
    closeLayer(top)
    return true
  }
  const closeAllLayers = () => {
    while (layers.length) closeLayer(layers[layers.length - 1])
  }

  /** Swipe down on a sheet's handle to close it. */
  function sheetDrag(el, close) {
    const sheet = el.querySelector('.sheet')
    let startY = null
    let dy = 0
    sheet.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.sheet-grab') || e.button > 0) return
      startY = e.clientY
      dy = 0
      sheet.setPointerCapture(e.pointerId)
      sheet.style.transition = 'none'
    })
    sheet.addEventListener('pointermove', (e) => {
      if (startY == null) return
      dy = Math.max(0, e.clientY - startY)
      sheet.style.transform = `translateY(${dy}px)`
    })
    const end = () => {
      if (startY == null) return
      startY = null
      sheet.style.transition = ''
      sheet.style.transform = ''
      if (dy > 90) close()
    }
    sheet.addEventListener('pointerup', end)
    sheet.addEventListener('pointercancel', end)
  }

  /**
   * A bottom sheet of actions.
   * items: [{ icon, label, run, danger, note }] (null entries are skipped; note is shown on the right)
   */
  function actionSheet({ head = '', items, label = 'Options' }) {
    const el = htmlToNode(`<div class="sheet-wrap" role="dialog" aria-modal="true" aria-label="${esc(label)}">
      <div class="backdrop"></div>
      <div class="sheet">
        <div class="sheet-grab"><div class="grip"></div>${head}</div>
        <div class="sheet-items">${items
          .filter(Boolean)
          .map((it, i) => `<button type="button" class="sheet-item${it.danger ? ' danger' : ''}" data-i="${i}">${icon(it.icon)}<span>${esc(it.label)}</span>${it.note ? `<span class="sheet-item-note">${esc(it.note)}</span>` : ''}</button>`)
          .join('')}</div>
      </div>
    </div>`)
    const list = items.filter(Boolean)
    const close = openLayer(el)
    el.querySelector('.backdrop').addEventListener('click', close)
    el.querySelector('.sheet-items').addEventListener('click', (e) => {
      const b = e.target.closest('.sheet-item')
      if (!b) return
      close()
      list[Number(b.dataset.i)].run()
    })
    sheetDrag(el, close)
    hydrate(el)
    return close
  }

  const sheetHead = (cover, title, sub) => `<div class="sheet-head">${cover}<div class="sheet-head-text"><div class="sheet-title">${txt(title)}</div><div class="sheet-sub">${sub}</div></div></div>`

  function trackMenu(id, { playlist = route.playlist } = {}) {
    const t = lib.tracks.get(id)
    if (!t) return
    const liked = lib.liked.has(id)
    const artists = splitArtists(t.artist).filter((n) => n !== 'Unknown artist')
    actionSheet({
      label: t.title,
      head: sheetHead(coverHtml(t.coverId, 'sheet-cover'), t.title, txt(t.artist || 'Unknown artist')),
      items: [
        { icon: 'heart', label: liked ? 'Remove from Liked Songs' : 'Add to Liked Songs', run: () => toggleLike([id]) },
        { icon: 'list-plus', label: 'Add to playlist', run: () => playlistPicker([id]) },
        playlist && playlist.trackIds.includes(id) ? { icon: 'circle-minus', label: `Remove from this playlist`, run: () => removeFromPlaylist(playlist, [id]) } : null,
        { icon: 'list-end', label: 'Play next', run: () => addToQueue([id], true) },
        { icon: 'list-music', label: 'Add to queue', run: () => addToQueue([id]) },
        t.album ? { icon: 'disc-3', label: 'Go to album', run: () => goTo(albumHref(albumKey(t))) } : null,
        ...artists.slice(0, 3).map((n) => ({ icon: 'user', label: artists.length > 1 ? `Go to ${n}` : 'Go to artist', run: () => goTo(artistHref(artistKey(n))) })),
        { icon: 'pencil', label: 'Rename', run: () => renameSong(id) },
        { icon: 'square-pen', label: 'Edit song info', run: () => editInfo(id) },
        { icon: 'info', label: 'Song details', run: () => songDetails(id) },
        { icon: 'trash', label: 'Delete from Oto', danger: true, run: () => confirmDelete([id]) },
      ],
    })
  }

  function goTo(href) {
    closeAllLayers()
    if (npOpen) closeNP()
    navigate(href)
  }

  function collectionMenu() {
    const r = route
    const ids = r.list || []
    const p = r.playlist
    const d = derived()
    let head = ''
    if (r.name === 'album') {
      const a = d.albums.get(r.id)
      head = sheetHead(coverHtml(a.coverId, 'sheet-cover'), a.title, txt(a.artist))
    } else if (r.name === 'artist') {
      const a = d.artists.get(r.id)
      head = sheetHead(coverHtml(a.coverId, 'sheet-cover round'), a.name, 'Artist')
    } else if (p) head = sheetHead(playlistCover(p, 'sheet-cover'), p.name, `Playlist · ${plural(p.trackIds.length, 'song')}`)
    else if (r.name === 'liked') head = sheetHead(likedCover('sheet-cover'), 'Liked Songs', plural(ids.length, 'song'))
    else head = sheetHead(songsCover('sheet-cover'), 'All songs', plural(ids.length, 'song'))
    const a = r.name === 'album' ? d.albums.get(r.id) : null
    actionSheet({
      head,
      items: [
        ids.length ? { icon: 'list-music', label: 'Add to queue', run: () => addToQueue(ids) } : null,
        ids.length && r.name !== 'playlist' ? { icon: 'list-plus', label: 'Add to playlist', run: () => playlistPicker(ids) } : null,
        p ? { icon: 'circle-plus', label: 'Add songs', run: () => addSongsSheet(p) } : null,
        p && ids.length > 0 ? { icon: 'square-pen', label: 'Edit playlist', run: () => startEditing(p) } : null,
        p ? { icon: 'pencil', label: 'Rename', run: () => promptRename(p) } : null,
        a ? { icon: 'user', label: 'Go to artist', run: () => goTo(artistHref(artistKey(a.artist))) } : null,
        p ? { icon: 'trash', label: 'Delete playlist', danger: true, run: () => confirmDeletePlaylist(p) } : null,
        a ? { icon: 'trash', label: 'Delete album from Oto', danger: true, run: () => confirmDelete(ids) } : null,
      ],
    })
  }

  function playlistPicker(ids) {
    const el = htmlToNode(`<div class="sheet-wrap" role="dialog" aria-modal="true" aria-label="Add to playlist">
      <div class="backdrop"></div>
      <div class="sheet tall">
        <div class="sheet-grab"><div class="grip"></div><div class="sheet-heading">Add to playlist</div></div>
        <div class="sheet-items">
          <button type="button" class="sheet-item" data-new>${icon('plus')}<span>New playlist</span></button>
          ${lib.playlists.map((p) => `<button type="button" class="sheet-item pl" data-id="${esc(p.id)}">${playlistCover(p, 'pick-cover')}<span class="pl-text"><span>${txt(p.name)}</span><span class="sheet-sub">${plural(p.trackIds.length, 'song')}</span></span></button>`).join('')}
        </div>
      </div>
    </div>`)
    const close = openLayer(el)
    el.querySelector('.backdrop').addEventListener('click', close)
    el.querySelector('.sheet-items').addEventListener('click', (e) => {
      const b = e.target.closest('.sheet-item')
      if (!b) return
      close()
      if (b.hasAttribute('data-new')) promptNewPlaylist(ids)
      else {
        const p = lib.playlists.find((x) => x.id === b.dataset.id)
        if (p) addToPlaylist(p, ids)
        if (route.name === 'library' || route.name === 'home') renderMain(true)
      }
    })
    sheetDrag(el, close)
    hydrate(el)
  }

  function addMenu() {
    actionSheet({
      label: 'Add',
      items: [
        { icon: 'list-plus', label: 'New playlist', run: () => promptNewPlaylist() },
        { icon: 'music', label: 'Add songs from your phone', run: () => addMusic(false) },
        { icon: 'folder-open', label: 'Add a folder', run: () => addMusic(true) },
      ],
    })
  }

  function settingsSheet() {
    const bytes = [...lib.tracks.values()].reduce((s, t) => s + (t.size || 0), 0)
    actionSheet({
      label: 'Settings',
      head: `<div class="sheet-heading">Oto</div><div class="sheet-note">${icon('hard-drive', 'inline')} ${plural(lib.tracks.size, 'song')} · ${fmtBytes(bytes)} on this phone</div>`,
      items: [
        { icon: 'music', label: 'Add songs', run: () => addMusic(false) },
        { icon: 'folder-open', label: 'Add a folder', run: () => addMusic(true) },
        { icon: 'audio-lines', label: 'Even out volume', note: lev.settings.on ? 'On' : 'Off', run: () => levelerSheet() },
        { icon: 'info', label: 'About Oto', run: () => about() },
      ],
    })
  }

  // ---------------------------------------------------------------- even out volume
  // Brings the quiet and loud parts of songs closer together (leveler.js, shared
  // with the desktop app; on Android the same maths runs natively in Leveler.java).
  const LV = window.OtoLeveler
  const lev = { settings: LV.sanitize(load('oto:leveler', LV.DEFAULTS)), advancedOpen: !!load('oto:levelerAdvanced', false), stats: null, timer: 0 }
  function sendLeveler() {
    return engine.setLeveler(lev.settings).catch((err) => console.warn('Even out volume', err))
  }
  function setLeveler(changes) {
    lev.settings = LV.sanitize({ ...lev.settings, ...changes })
    store('oto:leveler', lev.settings)
    sendLeveler()
    updateLeveler()
    measureSongs()
  }

  // Between songs: each song's overall loudness is measured once, in the background,
  // and kept with the song. The engine looks it up as each song starts.
  const meas = { running: false }
  const wantMeasuring = () => lib.ready && lev.settings.on && lev.settings.match > 0
  /** Measures the songs that haven't been, one at a time: the playing song and the queue first. */
  function measureSongs() {
    if (meas.running || !wantMeasuring()) return
    meas.running = true
    ;(async () => {
      try {
        for (let t; wantMeasuring() && (t = nextToMeasure()); ) {
          let lufs = null
          try {
            lufs = (await engine.measureLoudness({ path: t.path || t.id })).lufs
          } catch (err) {
            console.warn('Couldn’t measure', t.title, err)
          }
          if (lib.tracks.get(t.id) !== t) continue // deleted meanwhile
          t.lufs = typeof lufs === 'number' ? Math.round(lufs * 100) / 100 : null
          await DB.putTrack(t).catch(() => {})
          updateLevelerSongs()
        }
      } finally {
        meas.running = false
        updateLevelerSongs()
      }
    })()
  }
  function nextToMeasure() {
    for (let i = Math.max(player.index, 0); i < player.entries.length; i++) {
      const t = lib.tracks.get(player.entries[i].id)
      if (t && t.lufs === undefined) return t
    }
    for (const t of lib.tracks.values()) if (t.lufs === undefined) return t
    return null
  }
  function updateLevelerSongs() {
    const el = $('#lev-songs')
    if (!el) return
    let measured = 0
    for (const t of lib.tracks.values()) if (t.lufs !== undefined) measured++
    const info = { measured, total: lib.tracks.size }
    const t = player.track
    if (t) info.song = t.lufs
    const text = LV.describeSongs(lev.settings, info)
    if (el.textContent !== text) el.textContent = text
    el.hidden = !text
  }

  const levPct = (key, v) => {
    const r = LV.RANGES[key]
    return `${(((v - r.min) / (r.max - r.min)) * 100).toFixed(2)}%`
  }

  function levelerSheet() {
    const s = lev.settings
    const seg = (group, label, presets, cur) =>
      `<div class="seg" role="radiogroup" aria-label="${label}">${Object.entries(presets)
        .map(([k, p]) => `<button type="button" class="seg-btn${k === cur ? ' on' : ''}" role="radio" aria-checked="${k === cur}" data-lev-${group}="${k}">${p.label}</button>`)
        .join('')}</div>`
    const st = LV.strengthOf(s)
    const rs = LV.responseOf(s)
    const bt = LV.betweenOf(s)
    const el = htmlToNode(`<div class="sheet-wrap" role="dialog" aria-modal="true" aria-label="Even out volume">
      <div class="backdrop"></div>
      <div class="sheet full lev-sheet">
        <div class="sheet-grab"><div class="grip"></div><div class="sheet-heading">Even out volume</div></div>
        <div class="lev-scroll${s.on ? '' : ' off'}" id="leveler">
          <p class="lev-intro">Brings the quiet and loud parts of a song closer together, and quiet and loud songs too. You’ll still hear the difference, just less of it.</p>
          <button type="button" class="master-row${s.on ? ' on' : ''}" role="switch" aria-checked="${s.on}" data-lev-toggle>
            <span class="master-label">Use Even out volume</span><span class="switch${s.on ? ' on' : ''}"><span class="switch-knob"></span></span>
          </button>
          <div class="set-body">
            <div class="set-field"><div class="set-label">Strength</div>${seg('strength', 'Strength', LV.STRENGTHS, st)}<p class="set-hint" data-hint="strength">${LV.HINTS.strength[st]}</p></div>
            <div class="set-field"><div class="set-label">Response</div>${seg('response', 'Response', LV.RESPONSES, rs)}<p class="set-hint" data-hint="response">${LV.HINTS.response[rs]}</p></div>
            <div class="set-field"><div class="set-label">Between songs</div>${seg('between', 'Between songs', LV.BETWEEN, bt)}<p class="set-hint" data-hint="between">${LV.HINTS.between[bt]}</p><p class="set-hint set-status" id="lev-songs" aria-live="polite" hidden></p></div>
            <div class="set-field"><div class="set-label">Right now</div>
              <div class="lev-meter" aria-hidden="true"><div class="lev-meter-down" id="lev-down"></div><div class="lev-meter-mid"></div><div class="lev-meter-up" id="lev-up"></div></div>
              <div class="lev-meter-scale" aria-hidden="true"><span>Turned down</span><span>Turned up</span></div>
              <p class="set-hint" id="lev-now" aria-live="off"></p>
            </div>
            <details class="set-advanced" id="lev-advanced"${lev.advancedOpen ? ' open' : ''}>
              <summary>${icon('sliders-horizontal')}<span>Advanced</span>${icon('chevron-down', 'summary-arrow')}</summary>
              ${LV.FIELDS.map((f) => {
                const r = LV.RANGES[f.key]
                return `<label class="range-field"><span class="range-top"><span class="set-label">${f.label}</span><output data-out="${f.key}">${esc(f.fmt(s[f.key]))}</output></span>
                  <input type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${s[f.key]}" data-lev-field="${f.key}" style="--pct: ${levPct(f.key, s[f.key])}"><span class="set-hint">${esc(f.hint)}</span></label>`
              }).join('')}
              <button type="button" class="pill-btn reset-btn" data-lev-reset>${icon('rotate-ccw')}<span>Back to the default settings</span></button>
            </details>
          </div>
        </div>
      </div>
    </div>`)
    const close = openLayer(el, {
      onClose: () => {
        clearInterval(lev.timer)
        lev.timer = 0
      },
    })
    el.querySelector('.backdrop').addEventListener('click', close)
    const body = el.querySelector('#leveler')
    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-lev-toggle],[data-lev-strength],[data-lev-response],[data-lev-between],[data-lev-reset]')
      if (!b) return
      if (b.matches('[data-lev-toggle]')) setLeveler({ on: !lev.settings.on })
      else if (b.dataset.levStrength) setLeveler(LV.STRENGTHS[b.dataset.levStrength])
      else if (b.dataset.levResponse) setLeveler(LV.RESPONSES[b.dataset.levResponse])
      else if (b.dataset.levBetween) {
        const match = LV.BETWEEN[b.dataset.levBetween].match
        setLeveler(match ? { match, target: LV.DEFAULTS.target } : { match })
      }
      else setLeveler({ ...LV.DEFAULTS, on: lev.settings.on })
    })
    body.addEventListener('input', (e) => {
      const key = e.target.dataset.levField
      if (key) setLeveler({ [key]: Number(e.target.value) })
    })
    el.querySelector('#lev-advanced').addEventListener('toggle', (e) => {
      lev.advancedOpen = e.target.open
      store('oto:levelerAdvanced', lev.advancedOpen)
    })
    sheetDrag(el, close)
    hydrate(el)
    lev.stats = null
    updateLevelerMeter()
    updateLevelerSongs()
    const poll = async () => {
      try {
        const r = await engine.getLeveler()
        // The native side reports how long ago it last worked on sound: old numbers mean nothing is playing.
        lev.stats = player.playing && r.stats && r.stats.age >= 0 && r.stats.age < 1500 ? r.stats : null
      } catch {
        lev.stats = null
      }
      updateLevelerMeter()
      updateLevelerSongs()
    }
    lev.timer = setInterval(poll, 250)
    poll()
  }

  /** Brings the sheet (if it's open) up to date without redrawing it, so sliders keep working mid-drag. */
  function updateLeveler() {
    const body = $('#leveler')
    if (!body) return
    const s = lev.settings
    body.classList.toggle('off', !s.on)
    const sw = body.querySelector('[data-lev-toggle]')
    sw.classList.toggle('on', s.on)
    sw.querySelector('.switch').classList.toggle('on', s.on)
    sw.setAttribute('aria-checked', String(s.on))
    const st = LV.strengthOf(s)
    const rs = LV.responseOf(s)
    const bt = LV.betweenOf(s)
    const groups = { strength: st, response: rs, between: bt }
    for (const [group, cur] of Object.entries(groups))
      for (const b of body.querySelectorAll(`[data-lev-${group}]`)) {
        const on = b.getAttribute(`data-lev-${group}`) === cur
        b.classList.toggle('on', on)
        b.setAttribute('aria-checked', String(on))
      }
    for (const [group, cur] of Object.entries(groups)) body.querySelector(`[data-hint="${group}"]`).textContent = LV.HINTS[group][cur]
    for (const f of LV.FIELDS) {
      const input = body.querySelector(`[data-lev-field="${f.key}"]`)
      if (Number(input.value) !== s[f.key]) input.value = s[f.key]
      input.style.setProperty('--pct', levPct(f.key, s[f.key]))
      body.querySelector(`[data-out="${f.key}"]`).textContent = f.fmt(s[f.key])
    }
    updateLevelerMeter()
    updateLevelerSongs()
  }

  function updateLevelerMeter() {
    const now = $('#lev-now')
    if (!now) return
    const d = LV.describe(lev.settings, lev.stats)
    const pct = (db) => `${Math.min(50, (Math.abs(db) / 12) * 50)}%`
    $('#lev-up').style.width = d.gain > 0 ? pct(d.gain) : '0%'
    $('#lev-down').style.width = d.gain < 0 ? pct(d.gain) : '0%'
    if (now.textContent !== d.text) now.textContent = d.text
  }

  function about() {
    dialog({
      title: 'Oto',
      body: `<p class="dialog-text">Version 1.3.0. A music player for your own files. Songs you add are copied into Oto and never leave your phone.</p><p class="dialog-text dim">Icons from Lucide (ISC license).</p>`,
      ok: 'Close',
      cancel: false,
      onOk: () => true,
    })
  }

  function songDetails(id) {
    const t = lib.tracks.get(id)
    if (!t) return
    const row = (k, v) => (v ? `<div class="detail-row"><span>${k}</span><span>${txt(String(v))}</span></div>` : '')
    dialog({
      title: 'Song details',
      body: `<div class="details">${row('Title', t.title)}${row('Artist', t.artist)}${row('Album', t.album)}${row('Album artist', t.albumArtist)}${row('Track', t.track)}${row('Disc', t.disc)}${row('Year', t.year)}${row('Length', fmtTime(Math.round(t.duration)))}${row('File', t.fileName)}${row('Size', fmtBytes(t.size || 0))}${row('Added', new Date(t.addedAt).toLocaleDateString())}</div>`,
      ok: 'Close',
      cancel: false,
      onOk: () => true,
    })
  }

  // Dialogs
  function dialog({ title, body, ok = 'Save', cancel = 'Cancel', danger = false, onOpen, onOk }) {
    const el = htmlToNode(`<div class="dialog-wrap" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="backdrop"></div>
      <form class="dialog" novalidate>
        <h2>${esc(title)}</h2>
        <div class="dialog-body">${body}</div>
        <div class="dialog-buttons">${cancel ? `<button type="button" class="pill-btn" data-cancel>${esc(cancel)}</button>` : ''}<button type="submit" class="pill-btn ${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div>
      </form>
    </div>`)
    const close = openLayer(el)
    el.querySelector('.backdrop').addEventListener('click', close)
    el.querySelector('[data-cancel]')?.addEventListener('click', close)
    el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault()
      const result = await onOk(el)
      if (result !== false) close()
    })
    onOpen?.(el)
    return close
  }

  function promptNewPlaylist(ids = []) {
    dialog({
      title: 'Name your playlist',
      body: `<input class="text-input" name="name" maxlength="100" value="My playlist #${lib.playlists.length + 1}" aria-label="Playlist name" autocomplete="off">`,
      ok: 'Create',
      onOpen: (el) => {
        const i = el.querySelector('input')
        setTimeout(() => {
          i.focus()
          i.select()
        }, 80)
      },
      onOk: (el) => {
        const p = createPlaylist(el.querySelector('input').value, ids)
        toast(ids.length ? `Added to ${p.name}` : `Created ${p.name}`)
        setTimeout(() => goTo(playlistHref(p.id)), 0)
      },
    })
  }

  function promptRename(p) {
    dialog({
      title: 'Rename playlist',
      body: `<input class="text-input" name="name" maxlength="100" value="${esc(p.name)}" aria-label="Playlist name" autocomplete="off">`,
      onOpen: (el) => setTimeout(() => el.querySelector('input').select(), 80),
      onOk: (el) => {
        const name = el.querySelector('input').value.trim()
        if (!name) return false
        p.name = name
        p.updatedAt = Date.now()
        savePlaylists()
        if (player.ctx && player.ctx.kind === 'playlist' && player.ctx.id === p.id) player.ctx.title = name
        renderMain(true)
      },
    })
  }

  function confirmDeletePlaylist(p) {
    dialog({
      title: 'Delete playlist?',
      body: `<p class="dialog-text">This deletes <b>${txt(p.name)}</b>. The songs stay in your library.</p>`,
      ok: 'Delete',
      danger: true,
      onOk: () => {
        lib.playlists = lib.playlists.filter((x) => x !== p)
        savePlaylists()
        delete recents[`playlist:${p.id}`]
        store('oto:recents', recents)
        toast(`Deleted ${p.name}`)
        if (route.name === 'playlist' && route.id === p.id) {
          if (history.length > 1) history.back()
          else navigate('#/library', { replace: true, tab: 'library' })
        } else renderMain(true)
      },
    })
  }

  function confirmDelete(ids) {
    const one = ids.length === 1 ? lib.tracks.get(ids[0]) : null
    dialog({
      title: one ? 'Delete song?' : `Delete ${plural(ids.length, 'song')}?`,
      body: `<p class="dialog-text">${one ? `<b>${txt(one.title)}</b> will be removed from Oto` : 'These songs will be removed from Oto'} and from your playlists. The original files on your phone aren’t touched.</p>`,
      ok: 'Delete',
      danger: true,
      onOk: () => {
        const leaving = route.name === 'album' && ids.length === (route.list || []).length
        deleteSongs(ids)
        if (leaving) history.back()
      },
    })
  }

  function editInfo(id) {
    const t = lib.tracks.get(id)
    if (!t) return
    const field = (name, label, value, extra = '') => `<label class="field"><span>${label}</span><input class="text-input" name="${name}" value="${esc(value || '')}" autocomplete="off" ${extra}></label>`
    dialog({
      title: 'Edit song info',
      body: `<div class="fields">
        ${field('title', 'Title', t.title, 'maxlength="300"')}
        ${field('artist', 'Artist', t.artist, 'maxlength="300"')}
        ${field('album', 'Album', t.album, 'maxlength="300"')}
        ${field('albumArtist', 'Album artist', t.albumArtist, 'maxlength="300"')}
        <div class="field-row">${field('track', 'Track', t.track || '', 'inputmode="numeric" maxlength="4"')}${field('disc', 'Disc', t.disc || '', 'inputmode="numeric" maxlength="3"')}${field('year', 'Year', t.year || '', 'inputmode="numeric" maxlength="4"')}</div>
      </div>`,
      onOk: async (el) => {
        const v = (n) => el.querySelector(`[name="${n}"]`).value.trim()
        const num = (n) => {
          const x = parseInt(v(n), 10)
          return Number.isFinite(x) && x > 0 ? x : 0
        }
        const title = v('title')
        if (!title) {
          el.querySelector('[name="title"]').focus()
          return false
        }
        Object.assign(t, { title, artist: v('artist'), album: v('album'), albumArtist: v('albumArtist'), track: num('track'), disc: num('disc'), year: num('year') })
        try {
          await DB.putTrack(t)
        } catch (err) {
          storageError(err)
          return false
        }
        trackEdited(t)
        toast('Saved')
      },
    })
  }

  function renameSong(id) {
    const t = lib.tracks.get(id)
    if (!t) return
    dialog({
      title: 'Rename song',
      body: `<input class="text-input" name="title" maxlength="300" value="${esc(t.title)}" aria-label="Song name" autocomplete="off">
        <p class="dialog-note">This changes the name in Oto. Your original file isn’t changed.</p>`,
      onOpen: (el) => {
        const i = el.querySelector('input')
        setTimeout(() => {
          i.focus()
          i.select()
        }, 80)
      },
      onOk: async (el) => {
        const input = el.querySelector('input')
        const title = input.value.trim()
        if (!title) {
          input.focus()
          return false
        }
        if (title === t.title) return
        const before = t.title
        t.title = title
        try {
          await DB.putTrack(t)
        } catch (err) {
          t.title = before
          storageError(err)
          return false
        }
        trackEdited(t)
        toast(`Renamed to “${title}”`)
      },
    })
  }

  /** Redraw everything that shows a song after its info changed. */
  function trackEdited(t) {
    changed()
    refreshQueueInfo([t.id])
    delete $('#mini').dataset.id
    updatePlayer()
    renderMain(true)
  }

  /** Full-screen picker for adding songs to a playlist. */
  function addSongsSheet(p) {
    let q = ''
    const el = htmlToNode(`<div class="sheet-wrap" role="dialog" aria-modal="true" aria-label="Add to ${esc(p.name)}">
      <div class="backdrop"></div>
      <div class="sheet full">
        <div class="sheet-grab"><div class="grip"></div><div class="sheet-heading">Add to ${txt(p.name)}</div></div>
        <div class="search-wrap in-sheet"><label class="search-box">${icon('search')}<input type="search" placeholder="Search your songs" autocomplete="off" spellcheck="false" aria-label="Search your songs"></label></div>
        <div class="sheet-list rows"></div>
        <div class="sheet-foot"><button type="button" class="pill-btn primary" data-done>Done</button></div>
      </div>
    </div>`)
    const list = el.querySelector('.sheet-list')
    const draw = () => {
      const have = new Set(p.trackIds)
      const r = searchAll(q)
      const tracks = (r ? r.songs : allSongsByAdded()).slice(0, 300)
      list.innerHTML = tracks
        .map(
          (t) => `<div class="row pick" data-id="${esc(t.id)}">${coverHtml(t.coverId, 'row-cover')}<div class="row-text"><div class="row-title">${txt(t.title)}</div><div class="row-sub">${txt(t.artist || 'Unknown artist')}</div></div>
          <button type="button" class="icon-btn add-one${have.has(t.id) ? ' on' : ''}" aria-label="${have.has(t.id) ? 'Added' : `Add ${esc(t.title)}`}" ${have.has(t.id) ? 'disabled' : ''}>${icon(have.has(t.id) ? 'check' : 'circle-plus')}</button></div>`,
        )
        .join('') || `<div class="empty small"><p>No songs found.</p></div>`
      hydrate(list)
    }
    let added = 0
    const close = openLayer(el, {
      onClose: () => {
        if (route.name === 'playlist') renderMain(true)
        if (added) toast(`Added ${plural(added, 'song')} to ${p.name}`)
      },
    })
    el.querySelector('.backdrop').addEventListener('click', close)
    el.querySelector('[data-done]').addEventListener('click', close)
    el.querySelector('input').addEventListener('input', (e) => {
      q = e.target.value
      draw()
    })
    list.addEventListener('click', (e) => {
      const row = e.target.closest('.row')
      if (!row) return
      const b = row.querySelector('.add-one')
      if (b.disabled) return
      added += addToPlaylist(p, [row.dataset.id], { quiet: true })
      b.disabled = true
      b.classList.add('on')
      b.innerHTML = icon('check')
      b.setAttribute('aria-label', 'Added')
    })
    sheetDrag(el, close)
    draw()
  }

  // Playlist editing: reorder by dragging, remove with the minus buttons.
  function startEditing(p) {
    editing = p.id
    renderMain(true)
  }
  function setupReorder() {
    const main = $('#main')
    let drag = null
    main.addEventListener('pointerdown', (e) => {
      const grip = e.target.closest('[data-grip]')
      if (!grip || !editing) return
      const row = grip.closest('.row')
      const rows = $$('.rows.editing .row', main)
      e.preventDefault()
      const rect = row.getBoundingClientRect()
      drag = { row, rows, startY: e.clientY, from: rows.indexOf(row), to: rows.indexOf(row), h: rect.height, id: e.pointerId }
      row.classList.add('dragging')
      grip.setPointerCapture(e.pointerId)
    })
    main.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return
      const dy = e.clientY - drag.startY
      drag.row.style.transform = `translateY(${dy}px)`
      const to = clamp(drag.from + Math.round(dy / drag.h), 0, drag.rows.length - 1)
      if (to !== drag.to) {
        drag.to = to
        drag.rows.forEach((r, i) => {
          if (r === drag.row) return
          let shift = 0
          if (drag.from < to && i > drag.from && i <= to) shift = -drag.h
          if (drag.from > to && i < drag.from && i >= to) shift = drag.h
          r.style.transform = shift ? `translateY(${shift}px)` : ''
        })
      }
      // Scroll when dragging near the edges.
      const mb = main.getBoundingClientRect()
      if (e.clientY < mb.top + 90) main.scrollTop -= 8
      else if (e.clientY > mb.bottom - 140) main.scrollTop += 8
    })
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return
      const { from, to } = drag
      drag = null
      const p = lib.playlists.find((x) => x.id === editing)
      if (p && from !== to) {
        const [id] = p.trackIds.splice(from, 1)
        p.trackIds.splice(to, 0, id)
        p.updatedAt = Date.now()
        savePlaylists()
      }
      renderMain(true)
    }
    main.addEventListener('pointerup', end)
    main.addEventListener('pointercancel', end)
  }

  // Queue
  let queueClose = null
  function openQueue() {
    if (queueClose) return
    const el = htmlToNode(`<div class="sheet-wrap queue-wrap" role="dialog" aria-modal="true" aria-label="Queue">
      <div class="backdrop"></div>
      <div class="sheet full">
        <div class="sheet-grab"><div class="grip"></div><div class="sheet-heading">Queue</div></div>
        <div class="sheet-list queue-list" id="queue-list"></div>
      </div>
    </div>`)
    queueClose = openLayer(el, { onClose: () => (queueClose = null) })
    el.querySelector('.backdrop').addEventListener('click', () => queueClose && queueClose())
    sheetDrag(el, () => queueClose && queueClose())
    el.querySelector('#queue-list').addEventListener('click', (e) => {
      const rm = e.target.closest('[data-remove]')
      if (rm) {
        const i = Number(rm.dataset.remove)
        removeEntries(i, i + 1)
        return
      }
      if (e.target.closest('[data-clear]')) {
        const qc = upcomingQueued().length
        removeEntries(player.index + 1, player.index + 1 + qc)
        return
      }
      const row = e.target.closest('.row[data-qi]')
      if (row) jumpTo(Number(row.dataset.qi))
    })
    renderQueueSheet()
  }

  function renderQueueSheet() {
    const box = $('#queue-list')
    if (!box) return
    const e = player.entry
    if (!e) {
      box.innerHTML = `<div class="empty small"><p>Nothing’s playing.</p></div>`
      return
    }
    const row = (entry, i, extra = '') => {
      const t = lib.tracks.get(entry.id)
      if (!t) return ''
      return `<div class="row${i === player.index ? ' playing' : ''}" data-qi="${i}" data-id="${esc(t.id)}">${coverHtml(t.coverId, 'row-cover')}<div class="row-text"><div class="row-title">${txt(t.title)}</div><div class="row-sub">${txt(t.artist || 'Unknown artist')}</div></div>${extra}</div>`
    }
    const queued = upcomingQueued()
    const qStart = player.index + 1
    const restStart = qStart + queued.length
    let rest = []
    for (let i = restStart; i < player.entries.length; i++) rest.push(i)
    const more = rest.length > 150 ? rest.length - 150 : 0
    rest = rest.slice(0, 150)
    let html = `<h3 class="queue-head">Now playing</h3>${row(e, player.index)}`
    if (queued.length) {
      html += `<div class="queue-head-row"><h3 class="queue-head">Next in queue</h3><button type="button" class="text-btn" data-clear>Clear queue</button></div>`
      html += queued.map((q, k) => row(q, qStart + k, `<button type="button" class="icon-btn" data-remove="${qStart + k}" aria-label="Remove from queue">${icon('x')}</button>`)).join('')
    }
    if (rest.length) {
      html += `<h3 class="queue-head">Next from: ${player.ctx ? txt(player.ctx.title) : 'your queue'}</h3>`
      html += rest.map((i) => row(player.entries[i], i)).join('')
      if (more) html += `<p class="queue-more">and ${plural(more, 'more song')}</p>`
    }
    if (!queued.length && !rest.length) html += `<p class="queue-more">That’s the last song.${player.repeat === 'all' ? '' : ' Add songs with “Add to queue”.'}</p>`
    box.innerHTML = html
    hydrate(box)
  }

  // ---------------------------------------------------------------- events: main area
  const main = $('#main')
  main.addEventListener('scroll', onMainScroll, { passive: true })

  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#/"]')
    if (a && !e.defaultPrevented) {
      e.preventDefault()
      const href = a.getAttribute('href')
      if (a.classList.contains('tab')) return switchTab(a.dataset.tab)
      if (a.closest('.sheet-wrap, .dialog-wrap')) closeAllLayers()
      navigate(href)
    }
  })

  function switchTab(tab) {
    closeAllLayers()
    if (route.name === tab) {
      main.scrollTo({ top: 0, behavior: 'smooth' })
      if (tab === 'search') $('#search-input')?.focus()
      return
    }
    navigate(`#/${tab}`, { replace: true, tab })
  }

  main.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')
    if (act) {
      e.preventDefault()
      runAction(act.dataset.act, act)
      return
    }
    const row = e.target.closest('.row[data-i]')
    if (row && !editing) {
      if (route.name === 'search') playList([row.dataset.id], 0, route.ctx)
      else playList(route.list, Number(row.dataset.i), route.ctx)
    }
  })

  main.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.row[data-id]')
    if (!row || editing) return
    e.preventDefault()
    vibrate()
    trackMenu(row.dataset.id)
  })

  main.addEventListener('input', (e) => {
    if (e.target.id !== 'search-input') return
    searchQuery = e.target.value
    $('#main .search-clear').hidden = !searchQuery
    clearTimeout(searchTimer)
    searchTimer = setTimeout(renderSearchResults, 120)
  })
  let searchTimer = 0
  main.addEventListener('keydown', (e) => {
    if (e.target.id === 'search-input' && e.key === 'Enter') e.target.blur()
  })

  function runAction(name, el) {
    switch (name) {
      case 'back':
        return goBack()
      case 'add-songs':
        return addMusic(false)
      case 'add-folder':
        return addMusic(true)
      case 'add-menu':
        return addMenu()
      case 'settings':
        return settingsSheet()
      case 'play-all':
        return playOrToggle(route.list, route.ctx)
      case 'shuffle':
        return setShuffle(!player.shuffle)
      case 'collection-menu':
        return collectionMenu()
      case 'track-menu':
        return trackMenu(el.closest('.row').dataset.id)
      case 'like-all':
        return toggleLike(route.list)
      case 'add-to-this':
        return route.playlist && addSongsSheet(route.playlist)
      case 'remove-from-playlist':
        return route.playlist && removeFromPlaylist(route.playlist, [el.closest('.row').dataset.id])
      case 'done-editing':
        editing = null
        return renderMain(true)
      case 'clear-search': {
        searchQuery = ''
        const i = $('#search-input')
        i.value = ''
        el.hidden = true
        i.focus()
        return renderSearchResults()
      }
      case 'lib-filter':
        store('oto:libFilter', el.dataset.filter)
        return renderMain(false)
      case 'lib-sort':
        store('oto:libSort', load('oto:libSort', 'recent') === 'alpha' ? 'recent' : 'alpha')
        return renderMain(true)
      case 'songs-sort':
        store('oto:songsSort', el.dataset.sort)
        return renderMain(true)
    }
  }

  // ---------------------------------------------------------------- events: player
  $('#mini-open').addEventListener('click', openNP)
  $('#mini-play').addEventListener('click', togglePlay)
  $('#mini-like').addEventListener('click', () => player.track && toggleLike([player.track.id]))
  $('#np-close').addEventListener('click', closeNP)
  $('#np-play').addEventListener('click', togglePlay)
  $('#np-next').addEventListener('click', next)
  $('#np-prev').addEventListener('click', previous)
  $('#np-shuffle').addEventListener('click', () => setShuffle(!player.shuffle))
  $('#np-repeat').addEventListener('click', cycleRepeat)
  $('#np-like').addEventListener('click', () => player.track && toggleLike([player.track.id]))
  $('#np-queue').addEventListener('click', openQueue)
  $('#np-more').addEventListener('click', () => player.track && trackMenu(player.track.id, { playlist: null }))
  $('#np-artist').addEventListener('click', () => {
    const t = player.track
    if (t) goTo(artistHref(artistKey(splitArtists(t.artist)[0])))
  })
  $('#np-context').addEventListener('click', () => {
    if (player.ctx && player.ctx.href && player.ctx.kind !== 'search') goTo(player.ctx.href)
  })
  const slider = $('#np-slider')
  slider.addEventListener('input', () => {
    seeking = true
    const frac = Number(slider.value) / 1000
    slider.style.setProperty('--pct', `${(frac * 100).toFixed(2)}%`)
    $('#np-time').textContent = fmtTime(frac * (player.duration || 0))
  })
  slider.addEventListener('change', () => {
    seeking = false
    seek((Number(slider.value) / 1000) * (player.duration || 0))
  })

  // Swipe the mini player sideways to change song; swipe the full player down to close it.
  function swipe(el, { onLeft, onRight, onDown, axis = 'both', follow }) {
    let sx = 0, sy = 0, id = null, dir = null
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('input, .np-controls, .np-seek')) return
      sx = e.clientX
      sy = e.clientY
      id = e.pointerId
      dir = null
    })
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return
      const dx = e.clientX - sx
      const dy = e.clientY - sy
      if (!dir && Math.hypot(dx, dy) > 12) dir = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      if (dir && follow) follow(dir, dx, dy)
    })
    const end = (e) => {
      if (e.pointerId !== id) return
      id = null
      const dx = e.clientX - sx
      const dy = e.clientY - sy
      if (follow) follow(null, 0, 0)
      if (dir === 'x' && axis !== 'y') {
        if (dx < -60) onLeft?.()
        else if (dx > 60) onRight?.()
      } else if (dir === 'y' && dy > 110) onDown?.()
      if (dir) {
        // A swipe isn't a tap.
        const stop = (ev) => {
          ev.stopPropagation()
          ev.preventDefault()
        }
        el.addEventListener('click', stop, { capture: true, once: true })
        setTimeout(() => el.removeEventListener('click', stop, { capture: true }), 50)
      }
    }
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', (e) => {
      if (e.pointerId === id) {
        id = null
        if (follow) follow(null, 0, 0)
      }
    })
  }
  swipe($('#mini'), { onLeft: next, onRight: previous, axis: 'x' })
  const npEl = $('#np')
  swipe(npEl, {
    onDown: closeNP,
    onLeft: next,
    onRight: previous,
    follow: (dir, dx, dy) => {
      if (dir === 'y' && dy > 0) {
        npEl.style.transition = 'none'
        npEl.style.transform = `translateY(${dy}px)`
      } else {
        npEl.style.transition = ''
        npEl.style.transform = ''
      }
    },
  })

  // Hardware keyboard / browser testing conveniences.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') goBack()
  })

  // ---------------------------------------------------------------- start
  async function start() {
    for (const el of $$('[data-icon]')) setIcon(el, el.dataset.icon)
    setupReorder()
    layoutDock()
    try {
      const [tracks, liked, playlists, coverIds] = await Promise.all([DB.allTracks(), DB.get('liked'), DB.get('playlists'), DB.coverIds()])
      for (const t of tracks) {
        lib.tracks.set(t.id, t)
        imp.keys.add(t.key)
      }
      lib.liked = new Map(Array.isArray(liked) ? liked.filter(([id]) => lib.tracks.has(id)) : [])
      lib.playlists = Array.isArray(playlists) ? playlists : []
      lib.coverIds = new Set(coverIds)
    } catch (err) {
      console.error(err)
      toast('Couldn’t open your library. Restart Oto and try again.', { ms: 10000 })
    }
    if (lev.settings.on) sendLeveler()
    lib.ready = true
    measureSongs()
    changed()
    if (!ROOTS.includes(parseRoute().name) || !history.state) history.replaceState({ tab: 'home', scroll: 0 }, '', '#/home')
    renderMain()
    await restorePlayback()
    document.body.classList.add('ready')
    setTimeout(cleanStrays, 3000)
  }

  // For the automated tests.
  window.__oto = {
    lib,
    player,
    imp,
    engine,
    route: () => route,
    back: goBack,
    addFiles,
    curPos,
    leveler: lev,
    setLeveler,
  }

  if (!window.OTO_TOO_OLD) start()
})()
